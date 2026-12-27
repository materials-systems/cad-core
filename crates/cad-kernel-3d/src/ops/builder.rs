//! Indexed-arena B-rep construction helpers.

use std::collections::BTreeMap;

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{Frame, MODEL_TOL_MM};
use crate::provenance::Provenance;
use crate::topo::{
    default_tolerance, Body, BodyKind, Coedge, CoedgeId, Edge, EdgeId, Face, FaceId, Loop, LoopId,
    LoopKind, Model, Sheet, Shell, ShellId, Solid, SolidId, Vertex, VertexId,
};

pub struct ModelBuilder {
    model: Model,
    edge_by_verts: BTreeMap<(u32, u32), EdgeId>,
}

impl Default for ModelBuilder {
    fn default() -> Self {
        Self::new()
    }
}

impl ModelBuilder {
    pub fn new() -> Self {
        Self {
            model: Model::new(),
            edge_by_verts: BTreeMap::new(),
        }
    }

    pub fn model_mut(&mut self) -> &mut Model {
        &mut self.model
    }

    pub(crate) fn model_ref(&self) -> &Model {
        &self.model
    }

    /// Always create a new edge (no vertex-pair intern). Used by STEP import.
    pub(crate) fn add_edge_unshared(
        &mut self,
        start: VertexId,
        end: VertexId,
        curve: Option<CurveRec>,
        t_start: f64,
        t_end: f64,
        prov: Provenance,
    ) -> Result<EdgeId, KernelError> {
        let closed = start == end;
        if closed && curve.as_ref().map(|c| c.is_closed()).unwrap_or(false) == false {
            return Err(KernelError::degenerate(
                "closed edge requires a closed curve",
            ));
        }
        let pa = self
            .model
            .vertex_point(start)
            .ok_or_else(|| KernelError::invalid_input("missing start vertex"))?;
        let pb = self
            .model
            .vertex_point(end)
            .ok_or_else(|| KernelError::invalid_input("missing end vertex"))?;
        let (stored, ts, te) = if let Some(c) = curve {
            (Some(c), t_start, t_end)
        } else {
            let rec = CurveRec::line(pa, pb);
            let len = pa.distance(pb);
            (rec, 0.0, len)
        };
        let cid = stored.map(|c| {
            let id = crate::topo::CurveId(self.model.curves.len() as u32);
            self.model.curves.push(c);
            id
        });
        let id = EdgeId(self.model.edges.len() as u32);
        let stable_id = prov.edge_id();
        self.model.edges.push(Edge {
            curve: cid,
            start,
            end,
            t_start: ts,
            t_end: te,
            tolerance: crate::topo::clamp_tolerance(default_tolerance()),
            provenance: prov,
            stable_id,
        });
        Ok(id)
    }

    pub(crate) fn push_shell(&mut self, shell: Shell) -> ShellId {
        let id = ShellId(self.model.shells.len() as u32);
        self.model.shells.push(shell);
        id
    }

    pub(crate) fn push_solid(&mut self, solid: Solid) -> crate::topo::SolidId {
        let id = crate::topo::SolidId(self.model.solids.len() as u32);
        self.model.solids.push(solid);
        id
    }

    pub(crate) fn push_sheet(&mut self, sheet: Sheet) -> crate::topo::SheetId {
        let id = crate::topo::SheetId(self.model.sheets.len() as u32);
        self.model.sheets.push(sheet);
        id
    }

    /// Link coedge mates and return the topology without wrapping a new solid.
    pub(crate) fn finish_topology(mut self) -> Result<Model, KernelError> {
        self.link_mates()?;
        Ok(self.model)
    }

    pub fn add_vertex(&mut self, p: Point3, prov: Provenance) -> VertexId {
        self.add_vertex_tol(p, prov, default_tolerance())
    }

    pub fn add_vertex_tol(&mut self, p: Point3, prov: Provenance, tolerance: f64) -> VertexId {
        let id = VertexId(self.model.vertices.len() as u32);
        let stable_id = prov.vertex_id();
        self.model.vertices.push(Vertex {
            point: [p.x, p.y, p.z],
            tolerance: crate::topo::clamp_tolerance(tolerance),
            provenance: prov,
            stable_id,
        });
        id
    }

    pub fn add_surface(&mut self, frame: Frame) -> crate::topo::SurfaceId {
        self.add_surface_rec(SurfaceRec::from_frame(frame))
    }

    pub fn add_surface_rec(&mut self, rec: SurfaceRec) -> crate::topo::SurfaceId {
        let id = crate::topo::SurfaceId(self.model.surfaces.len() as u32);
        self.model.surfaces.push(rec);
        id
    }

    pub fn add_edge(
        &mut self,
        start: VertexId,
        end: VertexId,
        prov: Provenance,
    ) -> Result<(EdgeId, bool), KernelError> {
        if start == end {
            return Err(KernelError::degenerate(
                "closed edge requires an explicit curve",
            ));
        }
        self.add_edge_curve(start, end, None, 0.0, 0.0, prov)
    }

    /// Add an edge. `curve` `None` stores a line from `start` to `end`. Closed
    /// circular edges have `start == end` and must pass a circle/ellipse curve.
    pub fn add_edge_curve(
        &mut self,
        start: VertexId,
        end: VertexId,
        curve: Option<CurveRec>,
        t_start: f64,
        t_end: f64,
        prov: Provenance,
    ) -> Result<(EdgeId, bool), KernelError> {
        let closed = start == end;
        if closed && curve.as_ref().map(|c| c.is_closed()).unwrap_or(false) == false {
            return Err(KernelError::degenerate(
                "closed edge requires a closed curve",
            ));
        }
        let a = start.0.min(end.0);
        let b = start.0.max(end.0);
        if let Some(&id) = self.edge_by_verts.get(&(a, b)) {
            let e = &self.model.edges[id.0 as usize];
            // Closed circular edges always start==end; the caller sets coedge
            // orientation. Open edges reverse when the stored start differs.
            let reversed = e.start != e.end && e.start != start;
            return Ok((id, reversed));
        }
        let pa = self
            .model
            .vertex_point(start)
            .ok_or_else(|| KernelError::invalid_input("missing start vertex"))?;
        let pb = self
            .model
            .vertex_point(end)
            .ok_or_else(|| KernelError::invalid_input("missing end vertex"))?;
        let (stored, ts, te) = if let Some(c) = curve {
            (Some(c), t_start, t_end)
        } else {
            let rec = CurveRec::line(pa, pb);
            let len = pa.distance(pb);
            (rec, 0.0, len)
        };
        let cid = stored.map(|c| {
            let id = crate::topo::CurveId(self.model.curves.len() as u32);
            self.model.curves.push(c);
            id
        });
        let id = EdgeId(self.model.edges.len() as u32);
        let stable_id = prov.edge_id();
        self.model.edges.push(Edge {
            curve: cid,
            start,
            end,
            t_start: ts,
            t_end: te,
            tolerance: crate::topo::clamp_tolerance(default_tolerance()),
            provenance: prov,
            stable_id,
        });
        self.edge_by_verts.insert((a, b), id);
        Ok((id, false))
    }

    pub fn begin_face(&mut self, frame: Frame, prov: Provenance) -> FaceId {
        self.begin_face_surface(SurfaceRec::from_frame(frame), prov)
    }

    pub fn begin_face_surface(&mut self, surface: SurfaceRec, prov: Provenance) -> FaceId {
        let sid = self.add_surface_rec(surface);
        let id = FaceId(self.model.faces.len() as u32);
        let stable_id = prov.face_id();
        self.model.faces.push(Face {
            surface: Some(sid),
            reversed: false,
            loops: Vec::new(),
            tolerance: crate::topo::clamp_tolerance(default_tolerance()),
            provenance: prov,
            stable_id,
        });
        id
    }

    pub fn set_face_reversed(&mut self, face: FaceId, reversed: bool) {
        if let Some(f) = self.model.faces.get_mut(face.0 as usize) {
            f.reversed = reversed;
        }
    }

    pub fn add_loop(
        &mut self,
        face: FaceId,
        kind: LoopKind,
        steps: &[(EdgeId, bool)],
    ) -> Result<LoopId, KernelError> {
        if steps.is_empty() {
            return Err(KernelError::degenerate("loop needs at least 1 edge"));
        }
        let n = steps.len();
        let base = self.model.coedges.len() as u32;
        let loop_id = LoopId(self.model.loops.len() as u32);
        for i in 0..n {
            let (edge, reversed) = steps[i];
            let next = CoedgeId(base + ((i + 1) % n) as u32);
            let prev = CoedgeId(base + ((i + n - 1) % n) as u32);
            self.model.coedges.push(Coedge {
                edge,
                reversed,
                loop_id,
                next,
                prev,
                mate: None,
            });
        }
        self.model.loops.push(Loop {
            face,
            first: CoedgeId(base),
            kind,
        });
        self.model.faces[face.0 as usize].loops.push(loop_id);
        Ok(loop_id)
    }

    /// Polygon face (no holes). Vertices in CCW order when viewed along `frame.z_dir`.
    pub fn add_polygon_face(
        &mut self,
        verts: &[VertexId],
        frame: Frame,
        face_prov: Provenance,
        mut edge_prov: impl FnMut(usize) -> Provenance,
    ) -> Result<FaceId, KernelError> {
        if verts.len() < 3 {
            return Err(KernelError::degenerate("face needs at least 3 vertices"));
        }
        let face = self.begin_face(frame, face_prov);
        let mut steps = Vec::with_capacity(verts.len());
        let n = verts.len();
        for i in 0..n {
            let (eid, rev) = self.add_edge(verts[i], verts[(i + 1) % n], edge_prov(i))?;
            steps.push((eid, rev));
        }
        self.add_loop(face, LoopKind::Outer, &steps)?;
        Ok(face)
    }

    pub fn link_mates(&mut self) -> Result<(), KernelError> {
        let mut uses: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
        for (i, c) in self.model.coedges.iter().enumerate() {
            uses.entry(c.edge.0).or_default().push(i as u32);
        }
        for (eid, ids) in uses {
            if ids.len() == 2 {
                let a = ids[0];
                let b = ids[1];
                self.model.coedges[a as usize].mate = Some(CoedgeId(b));
                self.model.coedges[b as usize].mate = Some(CoedgeId(a));
            } else if ids.len() > 2 {
                return Err(KernelError::non_manifold(format!(
                    "edge {eid} used by {} coedges",
                    ids.len()
                )));
            }
        }
        Ok(())
    }

    pub fn finish_solid(mut self) -> Result<Model, KernelError> {
        self.link_mates()?;
        let faces: Vec<FaceId> = (0..self.model.faces.len() as u32).map(FaceId).collect();
        let shell = Shell {
            faces,
            closed: true,
        };
        let shid = ShellId(self.model.shells.len() as u32);
        self.model.shells.push(shell);
        let soid = SolidId(self.model.solids.len() as u32);
        self.model.solids.push(Solid {
            outer: shid,
            voids: Vec::new(),
        });
        self.model.bodies.push(Body {
            kind: BodyKind::Solid,
            solids: vec![soid],
            sheets: Vec::new(),
            name: String::new(),
        });
        ensure_positive_volume(&mut self.model)?;
        Ok(self.model)
    }

    /// Consume after `link_mates` without creating shells (boolean rebuild).
    pub fn take_model(self) -> Model {
        self.model
    }

    pub fn finish_sheet(mut self) -> Result<Model, KernelError> {
        self.link_mates()?;
        let faces: Vec<FaceId> = (0..self.model.faces.len() as u32).map(FaceId).collect();
        let closed = self.model.coedges.iter().all(|c| c.mate.is_some());
        let shid = ShellId(self.model.shells.len() as u32);
        self.model.shells.push(Shell { faces, closed });
        let sid = crate::topo::SheetId(self.model.sheets.len() as u32);
        self.model.sheets.push(Sheet { shell: shid });
        self.model.bodies.push(Body {
            kind: BodyKind::Sheet,
            solids: Vec::new(),
            sheets: vec![sid],
            name: String::new(),
        });
        Ok(self.model)
    }
}

/// If volume is negative, reverse loops. Planar frames are flipped so
/// tessellation (CCW in the stored frame) stays outward; analytic faces
/// use `Face.reversed` for flux and triangle winding.
pub(crate) fn ensure_positive_volume(model: &mut Model) -> Result<(), KernelError> {
    let vol = crate::ops::mass::mass_properties(model)?.volume;
    if vol >= 0.0 {
        return Ok(());
    }
    for (i, s) in model.surfaces.iter_mut().enumerate() {
        if matches!(s, SurfaceRec::Plane { .. }) {
            let mut f = s.frame();
            f.y_dir = -f.y_dir;
            f.z_dir = -f.z_dir;
            *s = SurfaceRec::from_frame(f);
        } else if let Some(face) = model
            .faces
            .iter_mut()
            .find(|f| f.surface.map(|sid| sid.0 as usize == i).unwrap_or(false))
        {
            face.reversed = !face.reversed;
        }
    }
    for c in &mut model.coedges {
        std::mem::swap(&mut c.next, &mut c.prev);
        c.reversed = !c.reversed;
    }
    Ok(())
}

pub fn plane_frame_from_poly(origin: Point3, z: Vec3, hint_x: Vec3) -> Result<Frame, KernelError> {
    let z_dir = z
        .normalized()
        .map_err(|_| KernelError::degenerate("zero face normal"))?;
    let x = if hint_x.cross(z_dir).length() > MODEL_TOL_MM {
        hint_x
    } else if z_dir.cross(Vec3::X).length() > 0.1 {
        Vec3::X
    } else {
        Vec3::Y
    };
    Frame::from_origin_xy(origin, x, z_dir.cross(x))
        .map_err(|e| KernelError::degenerate(e.to_string()))
}

/// Merge `b` into `a`, offsetting all ids. Returns the new body as a compound if
/// both already have solids.
pub fn append_model(a: &Model, b: &Model) -> Result<Model, KernelError> {
    let mut out = a.clone();
    let dv = out.vertices.len() as u32;
    let de = out.edges.len() as u32;
    let dc = out.coedges.len() as u32;
    let dl = out.loops.len() as u32;
    let df = out.faces.len() as u32;
    let dsh = out.shells.len() as u32;
    let dso = out.solids.len() as u32;
    let dsheet = out.sheets.len() as u32;
    let dcu = out.curves.len() as u32;
    let dsu = out.surfaces.len() as u32;

    for v in &b.vertices {
        out.vertices.push(v.clone());
    }
    for e in &b.edges {
        let mut e = e.clone();
        e.start = VertexId(e.start.0 + dv);
        e.end = VertexId(e.end.0 + dv);
        if let Some(c) = e.curve {
            e.curve = Some(crate::topo::CurveId(c.0 + dcu));
        }
        out.edges.push(e);
    }
    for c in &b.coedges {
        let mut c = c.clone();
        c.edge = EdgeId(c.edge.0 + de);
        c.loop_id = LoopId(c.loop_id.0 + dl);
        c.next = CoedgeId(c.next.0 + dc);
        c.prev = CoedgeId(c.prev.0 + dc);
        if let Some(m) = c.mate {
            c.mate = Some(CoedgeId(m.0 + dc));
        }
        out.coedges.push(c);
    }
    for l in &b.loops {
        let mut l = l.clone();
        l.face = FaceId(l.face.0 + df);
        l.first = CoedgeId(l.first.0 + dc);
        out.loops.push(l);
    }
    for f in &b.faces {
        let mut f = f.clone();
        if let Some(s) = f.surface {
            f.surface = Some(crate::topo::SurfaceId(s.0 + dsu));
        }
        f.loops = f.loops.iter().map(|id| LoopId(id.0 + dl)).collect();
        out.faces.push(f);
    }
    for s in &b.shells {
        let mut s = s.clone();
        s.faces = s.faces.iter().map(|id| FaceId(id.0 + df)).collect();
        out.shells.push(s);
    }
    for s in &b.solids {
        let mut s = s.clone();
        s.outer = ShellId(s.outer.0 + dsh);
        s.voids = s.voids.iter().map(|id| ShellId(id.0 + dsh)).collect();
        out.solids.push(s);
    }
    for s in &b.sheets {
        let mut s = s.clone();
        s.shell = ShellId(s.shell.0 + dsh);
        out.sheets.push(s);
    }
    for c in &b.curves {
        out.curves.push(c.clone());
    }
    for s in &b.surfaces {
        out.surfaces.push(s.clone());
    }
    for p in &b.curve_profiles {
        out.curve_profiles.push(p.clone());
    }
    for r in &b.revolve_records {
        out.revolve_records.push(r.clone());
    }

    let _ = (dso, dsheet);
    let solids: Vec<SolidId> = (0..out.solids.len() as u32).map(SolidId).collect();
    let sheets: Vec<crate::topo::SheetId> = (0..out.sheets.len() as u32)
        .map(crate::topo::SheetId)
        .collect();
    let kind = if solids.len() > 1 || (!solids.is_empty() && !sheets.is_empty()) {
        BodyKind::Compound
    } else if !solids.is_empty() {
        BodyKind::Solid
    } else {
        BodyKind::Sheet
    };
    out.bodies = vec![Body {
        kind,
        solids,
        sheets,
        name: String::new(),
    }];
    Ok(out)
}
