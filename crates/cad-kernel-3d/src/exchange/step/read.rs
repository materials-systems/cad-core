//! Reconstruct `cad-kernel-3d` B-Rep from parsed STEP entities.

use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::TAU;

use crate::api::KernelError;
use crate::exchange::step::parse::{parse_step, Entity, SimpleEntity, Value};
use crate::exchange::step::{StepImport, StepImportOptions, StepIssue};
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{Frame, Point3, Vec3, MODEL_TOL_MM};
use crate::ops::builder::{ensure_positive_volume, ModelBuilder};
use crate::provenance::{FeatureRole, Provenance};
use crate::topo::{
    Body, BodyKind, EdgeId, FaceId, LoopKind, Shell, ShellId, Sheet, Solid, VertexId,
};

const NURBS_TYPES: &[&str] = &[
    "B_SPLINE_CURVE",
    "B_SPLINE_CURVE_WITH_KNOTS",
    "RATIONAL_B_SPLINE_CURVE",
    "BEZIER_CURVE",
    "UNIFORM_CURVE",
    "QUASIUNIFORM_CURVE",
    "B_SPLINE_SURFACE",
    "B_SPLINE_SURFACE_WITH_KNOTS",
    "RATIONAL_B_SPLINE_SURFACE",
    "BEZIER_SURFACE",
    "UNIFORM_SURFACE",
    "QUASIUNIFORM_SURFACE",
    "B_SPLINE_SURFACE_WITH_KNOTS_AND_RATIONAL",
];

const ASSEMBLY_TYPES: &[&str] = &[
    "NEXT_ASSEMBLY_USAGE_OCCURRENCE",
    "ASSEMBLY_COMPONENT_USAGE",
    "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION",
];

const COLOUR_TYPES: &[&str] = &[
    "COLOUR_RGB",
    "COLOUR_SPECIFICATION",
    "FILL_AREA_STYLE",
    "FILL_AREA_STYLE_COLOUR",
    "STYLED_ITEM",
    "PRESENTATION_STYLE_ASSIGNMENT",
    "SURFACE_STYLE_USAGE",
    "SURFACE_STYLE_FILL_AREA",
    "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION",
    "OVER_RIDING_STYLED_ITEM",
];

const PMI_TYPES: &[&str] = &[
    "DATUM",
    "DATUM_FEATURE",
    "DATUM_REFERENCE",
    "GEOMETRIC_TOLERANCE",
    "DIMENSIONAL_SIZE",
    "DIMENSIONAL_LOCATION",
    "DRAUGHTING_CALLOUT",
    "TOLERANCE_VALUE",
    "PLUS_MINUS_TOLERANCE",
    "APPLIED_NAME_ASSIGNMENT",
];

pub fn import_step_file(text: &str, opts: &StepImportOptions) -> Result<StepImport, KernelError> {
    if text.trim().is_empty() {
        return Err(KernelError::invalid_input("STEP import: empty file"));
    }
    let ents = parse_step(text)?;
    if ents.is_empty() {
        return Err(KernelError::invalid_input("STEP import: DATA section is empty"));
    }
    let mut warnings = scan_warnings(&ents);
    let scale = length_scale_mm(&ents, &mut warnings);
    let named = named_breps(&ents);
    let mut used = BTreeSet::new();
    let mut jobs: Vec<(String, Vec<i64>, Vec<i64>)> = Vec::new(); // name, solids, shells
    for (name, ids) in named {
        let mut solids = Vec::new();
        let mut shells = Vec::new();
        for id in ids {
            used.insert(id);
            if let Some(e) = ents.get(&id) {
                if e.has_type("MANIFOLD_SOLID_BREP") || e.has_type("BREP_WITH_VOIDS") {
                    solids.push(id);
                } else if e.has_type("SHELL_BASED_SURFACE_MODEL") {
                    shells.push(id);
                }
            }
        }
        if !solids.is_empty() || !shells.is_empty() {
            jobs.push((name, solids, shells));
        }
    }
    for (id, e) in &ents {
        if used.contains(id) {
            continue;
        }
        if e.has_type("MANIFOLD_SOLID_BREP") || e.has_type("BREP_WITH_VOIDS") {
            jobs.push(("Solid".into(), vec![*id], Vec::new()));
        } else if e.has_type("SHELL_BASED_SURFACE_MODEL") {
            jobs.push(("Sheet".into(), Vec::new(), vec![*id]));
        }
    }
    if jobs.is_empty() {
        return Err(KernelError::unsupported(
            "STEP import: no MANIFOLD_SOLID_BREP, BREP_WITH_VOIDS, or SHELL_BASED_SURFACE_MODEL",
        ));
    }

    let mut ctx = Ctx {
        ents: &ents,
        scale,
        warnings,
        vertices: BTreeMap::new(),
        edges: BTreeMap::new(),
        surfaces: BTreeMap::new(),
        builder: ModelBuilder::new(),
        vseq: 0,
        eseq: 0,
        fseq: 0,
    };

    let mut bodies = Vec::new();
    for (name, solids, shells) in jobs {
        let mut solid_ids = Vec::new();
        let mut sheet_ids = Vec::new();
        for sid in solids {
            let so = ctx.import_solid(sid)?;
            solid_ids.push(so);
        }
        for sh in shells {
            let sheet = ctx.import_sheet(sh)?;
            sheet_ids.push(sheet);
        }
        let kind = if solid_ids.len() > 1 || (!solid_ids.is_empty() && !sheet_ids.is_empty())
        {
            BodyKind::Compound
        } else if !solid_ids.is_empty() {
            BodyKind::Solid
        } else {
            BodyKind::Sheet
        };
        bodies.push(Body {
            kind,
            solids: solid_ids,
            sheets: sheet_ids,
            name,
        });
    }

    let mut model = ctx.builder.finish_topology()?;
    model.bodies = bodies;
    for solid in &model.solids {
        let _ = solid;
    }
    if !model.solids.is_empty() {
        ensure_positive_volume(&mut model)?;
    }
    crate::topo::clamp_model_tolerances(&mut model);
    crate::ops::raise_entity_tolerances(&mut model);
    if opts.heal {
        let (body_id, report) =
            crate::ops::heal_body(&mut model, crate::ops::HealOptions::default())?;
        let _ = body_id;
        if !report.is_empty() {
            ctx.warnings.push(StepIssue {
                code: "healed".into(),
                message: format!(
                    "heal_body: {} vertices merged, {} edges sewn, {} faces flipped, {} slivers removed, {} degenerate edges removed, {} open boundaries remain",
                    report.vertices_merged.len(),
                    report.edges_sewn.len(),
                    report.orientations_flipped.len(),
                    report.small_faces_removed.len(),
                    report.degenerate_edges_removed.len(),
                    report.remaining_open_boundaries.len()
                ),
                entities: Vec::new(),
            });
        }
    }
    let report = crate::validate::validate(&model);
    if !report.ok {
        return Err(KernelError::non_manifold(format!(
            "STEP import: reconstructed topology is invalid: {}",
            report
                .errors
                .iter()
                .map(|e| e.message.as_str())
                .collect::<Vec<_>>()
                .join("; ")
        )));
    }
    Ok(StepImport {
        model,
        warnings: ctx.warnings,
    })
}

struct Ctx<'a> {
    ents: &'a BTreeMap<i64, Entity>,
    scale: f64,
    warnings: Vec<StepIssue>,
    vertices: BTreeMap<i64, VertexId>,
    edges: BTreeMap<i64, EdgeId>,
    surfaces: BTreeMap<i64, crate::topo::SurfaceId>,
    builder: ModelBuilder,
    vseq: u32,
    eseq: u32,
    fseq: u32,
}

impl<'a> Ctx<'a> {
    fn ent(&self, id: i64) -> Result<&'a Entity, KernelError> {
        self.ents.get(&id).ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: missing entity #{id}"))
        })
    }

    fn import_solid(&mut self, id: i64) -> Result<crate::topo::SolidId, KernelError> {
        let e = self.ent(id)?;
        if e.has_type("BREP_WITH_VOIDS") {
            let p = e.part("BREP_WITH_VOIDS").ok_or_else(|| {
                KernelError::invalid_input("STEP import: BREP_WITH_VOIDS part missing")
            })?;
            let outer = arg_ref(&p.args, 1)?;
            let outer_sh = self.import_shell(outer, true)?;
            let mut voids = Vec::new();
            if let Some(list) = p.args.get(2).and_then(|v| v.as_list()) {
                for v in list {
                    let oid = v.as_ref_id().ok_or_else(|| {
                        KernelError::invalid_input("STEP import: void is not a reference")
                    })?;
                    let ve = self.ent(oid)?;
                    let shell_id = if let Some(oc) = ve.part("ORIENTED_CLOSED_SHELL") {
                        arg_ref(&oc.args, 3)?
                    } else {
                        oid
                    };
                    voids.push(self.import_shell(shell_id, true)?);
                }
            }
            Ok(self.builder.push_solid(Solid {
                outer: outer_sh,
                voids,
            }))
        } else {
            let p = e
                .part("MANIFOLD_SOLID_BREP")
                .ok_or_else(|| KernelError::invalid_input("STEP import: not a solid B-Rep"))?;
            let outer = arg_ref(&p.args, 1)?;
            let outer_sh = self.import_shell(outer, true)?;
            Ok(self.builder.push_solid(Solid {
                outer: outer_sh,
                voids: Vec::new(),
            }))
        }
    }

    fn import_sheet(&mut self, id: i64) -> Result<crate::topo::SheetId, KernelError> {
        let e = self.ent(id)?;
        let p = e.part("SHELL_BASED_SURFACE_MODEL").ok_or_else(|| {
            KernelError::invalid_input("STEP import: not a shell-based surface model")
        })?;
        let shells = p.args.get(1).and_then(|v| v.as_list()).ok_or_else(|| {
            KernelError::invalid_input("STEP import: SHELL_BASED_SURFACE_MODEL has no shells")
        })?;
        let first = shells
            .first()
            .and_then(|v| v.as_ref_id())
            .ok_or_else(|| KernelError::invalid_input("STEP import: empty surface model"))?;
        let se = self.ent(first)?;
        let closed = se.has_type("CLOSED_SHELL");
        let sh = self.import_shell(first, closed)?;
        Ok(self.builder.push_sheet(Sheet { shell: sh }))
    }

    fn import_shell(&mut self, id: i64, closed: bool) -> Result<ShellId, KernelError> {
        let e = self.ent(id)?;
        let part = e
            .part("CLOSED_SHELL")
            .or_else(|| e.part("OPEN_SHELL"))
            .or_else(|| e.part("ORIENTED_CLOSED_SHELL"))
            .ok_or_else(|| {
                KernelError::unsupported(format!(
                    "STEP import: unsupported shell type {} (#{id})",
                    e.types().join("+")
                ))
                .with_entities(vec![format!("#{id}")])
            })?;
        let face_list_idx = if e.has_type("ORIENTED_CLOSED_SHELL") {
            3
        } else {
            1
        };
        // ORIENTED_CLOSED_SHELL('', *, *, #shell, sense) — follow the shell.
        if e.has_type("ORIENTED_CLOSED_SHELL") && part.args.get(3).and_then(|v| v.as_ref_id()).is_some()
        {
            let inner = arg_ref(&part.args, 3)?;
            return self.import_shell(inner, closed);
        }
        let faces_v = part.args.get(face_list_idx).and_then(|v| v.as_list()).ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: shell #{id} has no faces"))
        })?;
        let mut faces = Vec::new();
        for f in faces_v {
            let fid = f
                .as_ref_id()
                .ok_or_else(|| KernelError::invalid_input("STEP import: face is not a reference"))?;
            faces.push(self.import_face(fid)?);
        }
        Ok(self.builder.push_shell(Shell { faces, closed }))
    }

    fn import_face(&mut self, id: i64) -> Result<FaceId, KernelError> {
        let e = self.ent(id)?;
        let part = e
            .part("ADVANCED_FACE")
            .or_else(|| e.part("FACE_SURFACE"))
            .or_else(|| e.part("FACE"))
            .ok_or_else(|| {
                KernelError::unsupported(format!(
                    "STEP import: unsupported face {} (#{id})",
                    e.types().join("+")
                ))
                .with_entities(vec![format!("#{id}")])
            })?;
        let bounds = part
            .args
            .get(1)
            .and_then(|v| v.as_list())
            .ok_or_else(|| KernelError::invalid_input(format!("STEP import: face #{id} has no bounds")))?;
        let surf_id = arg_ref(&part.args, 2)?;
        let mut rec = self.surface(surf_id)?;
        let same = part
            .args
            .get(3)
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        // Bounds are oriented for the *face*. `same_sense = .F.` means the
        // stored surface normal is opposite the face. For planes, flip the
        // frame so UV / flux / tessellation match the loops. Setting
        // `Face.reversed` instead would double-apply against already
        // face-oriented loops (OCCT boolean cuts: inner walls with pn ≠ 0).
        let mut reversed = !same;
        if reversed && rec.is_planar() {
            let mut f = rec.frame();
            f.y_dir = -f.y_dir;
            f.z_dir = -f.z_dir;
            rec = SurfaceRec::from_frame(f);
            reversed = false;
        }
        let fseq = self.fseq;
        self.fseq += 1;
        let face = self
            .builder
            .begin_face_surface(rec, feat_face(fseq));
        if reversed {
            self.builder.set_face_reversed(face, true);
        }
        for (i, b) in bounds.iter().enumerate() {
            let bid = b.as_ref_id().ok_or_else(|| {
                KernelError::invalid_input("STEP import: bound is not a reference")
            })?;
            let (kind, steps) = self.bound(bid, i == 0)?;
            self.builder.add_loop(face, kind, &steps)?;
        }
        Ok(face)
    }

    fn bound(
        &mut self,
        id: i64,
        first: bool,
    ) -> Result<(LoopKind, Vec<(EdgeId, bool)>), KernelError> {
        let e = self.ent(id)?;
        let part = e
            .part("FACE_OUTER_BOUND")
            .or_else(|| e.part("FACE_BOUND"))
            .ok_or_else(|| {
                KernelError::unsupported(format!(
                    "STEP import: unsupported bound {} (#{id})",
                    e.types().join("+")
                ))
                .with_entities(vec![format!("#{id}")])
            })?;
        let kind = if e.has_type("FACE_OUTER_BOUND") || first {
            LoopKind::Outer
        } else {
            LoopKind::Inner
        };
        let loop_id = arg_ref(&part.args, 1)?;
        let sense = part.args.get(2).and_then(|v| v.as_bool()).unwrap_or(true);
        let mut steps = self.edge_loop(loop_id)?;
        if !sense {
            steps.reverse();
            for s in &mut steps {
                s.1 = !s.1;
            }
        }
        Ok((kind, steps))
    }

    fn edge_loop(&mut self, id: i64) -> Result<Vec<(EdgeId, bool)>, KernelError> {
        let e = self.ent(id)?;
        let part = e.part("EDGE_LOOP").ok_or_else(|| {
            KernelError::unsupported(format!(
                "STEP import: expected EDGE_LOOP, got {} (#{id})",
                e.types().join("+")
            ))
            .with_entities(vec![format!("#{id}")])
        })?;
        let oes = part
            .args
            .get(1)
            .and_then(|v| v.as_list())
            .ok_or_else(|| KernelError::invalid_input("STEP import: EDGE_LOOP has no edges"))?;
        let mut steps = Vec::new();
        for oe in oes {
            let oid = oe
                .as_ref_id()
                .ok_or_else(|| KernelError::invalid_input("STEP import: oriented edge is not a ref"))?;
            steps.push(self.oriented_edge(oid)?);
        }
        Ok(steps)
    }

    fn oriented_edge(&mut self, id: i64) -> Result<(EdgeId, bool), KernelError> {
        let e = self.ent(id)?;
        let part = e.part("ORIENTED_EDGE").ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: expected ORIENTED_EDGE #{id}"))
        })?;
        let eid = arg_ref(&part.args, 3)?;
        let sense = part.args.get(4).and_then(|v| v.as_bool()).unwrap_or(true);
        let edge = self.edge(eid)?;
        Ok((edge, !sense))
    }

    fn edge(&mut self, id: i64) -> Result<EdgeId, KernelError> {
        if let Some(&eid) = self.edges.get(&id) {
            return Ok(eid);
        }
        let e = self.ent(id)?;
        let part = e.part("EDGE_CURVE").ok_or_else(|| {
            KernelError::unsupported(format!(
                "STEP import: expected EDGE_CURVE, got {} (#{id})",
                e.types().join("+")
            ))
            .with_entities(vec![format!("#{id}")])
        })?;
        let start = self.vertex(arg_ref(&part.args, 1)?)?;
        let end = self.vertex(arg_ref(&part.args, 2)?)?;
        let curve_id = arg_ref(&part.args, 3)?;
        let same = part.args.get(4).and_then(|v| v.as_bool()).unwrap_or(true);
        let (curve, t0, t1) = self.curve_for_edge(curve_id, start, end, same)?;
        let eseq = self.eseq;
        self.eseq += 1;
        let eid = self.builder.add_edge_unshared(
            start,
            end,
            Some(curve),
            t0,
            t1,
            feat_edge(eseq),
        )?;
        self.edges.insert(id, eid);
        Ok(eid)
    }

    fn vertex(&mut self, id: i64) -> Result<VertexId, KernelError> {
        if let Some(&vid) = self.vertices.get(&id) {
            return Ok(vid);
        }
        let e = self.ent(id)?;
        let part = e.part("VERTEX_POINT").ok_or_else(|| {
            KernelError::unsupported(format!(
                "STEP import: expected VERTEX_POINT, got {} (#{id})",
                e.types().join("+")
            ))
            .with_entities(vec![format!("#{id}")])
        })?;
        let pid = arg_ref(&part.args, 1)?;
        let p = self.point(pid)?;
        let vseq = self.vseq;
        self.vseq += 1;
        let vid = self.builder.add_vertex(p, feat_vertex(vseq));
        self.vertices.insert(id, vid);
        Ok(vid)
    }

    fn point(&self, id: i64) -> Result<Point3, KernelError> {
        let e = self.ent(id)?;
        let part = e.part("CARTESIAN_POINT").ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: expected CARTESIAN_POINT #{id}"))
        })?;
        let coords = part
            .args
            .get(1)
            .and_then(|v| v.as_list())
            .ok_or_else(|| KernelError::invalid_input("STEP import: CARTESIAN_POINT has no coords"))?;
        let x = coords.first().and_then(|v| v.as_f64()).unwrap_or(0.0) * self.scale;
        let y = coords.get(1).and_then(|v| v.as_f64()).unwrap_or(0.0) * self.scale;
        let z = coords.get(2).and_then(|v| v.as_f64()).unwrap_or(0.0) * self.scale;
        Ok(Point3::new(x, y, z))
    }

    fn direction(&self, id: i64) -> Result<Vec3, KernelError> {
        let e = self.ent(id)?;
        let part = e.part("DIRECTION").ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: expected DIRECTION #{id}"))
        })?;
        let coords = part
            .args
            .get(1)
            .and_then(|v| v.as_list())
            .ok_or_else(|| KernelError::invalid_input("STEP import: DIRECTION has no coords"))?;
        let x = coords.first().and_then(|v| v.as_f64()).unwrap_or(0.0);
        let y = coords.get(1).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let z = coords.get(2).and_then(|v| v.as_f64()).unwrap_or(0.0);
        Vec3::new(x, y, z)
            .normalized()
            .map_err(|err| KernelError::degenerate(err.to_string()))
    }

    fn placement(&self, id: i64) -> Result<Frame, KernelError> {
        let e = self.ent(id)?;
        let part = e.part("AXIS2_PLACEMENT_3D").ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: expected AXIS2_PLACEMENT_3D #{id}"))
        })?;
        let origin = self.point(arg_ref(&part.args, 1)?)?;
        let axis = match part.args.get(2) {
            Some(Value::Unset) | None => Vec3::Z,
            Some(Value::Ref(d)) => self.direction(*d)?,
            _ => Vec3::Z,
        };
        let xref = match part.args.get(3) {
            Some(Value::Unset) | None => Vec3::X,
            Some(Value::Ref(d)) => self.direction(*d)?,
            _ => Vec3::X,
        };
        frame_from_axis(origin, axis, xref)
    }

    fn unwrap_geom(&self, id: i64) -> Result<i64, KernelError> {
        let e = self.ent(id)?;
        if let Some(p) = e
            .part("TRIMMED_CURVE")
            .or_else(|| e.part("BOUNDED_CURVE"))
        {
            return self.unwrap_geom(arg_ref(&p.args, 1)?);
        }
        if let Some(p) = e
            .part("SURFACE_CURVE")
            .or_else(|| e.part("SEAM_CURVE"))
            .or_else(|| e.part("INTERSECTION_CURVE"))
        {
            return self.unwrap_geom(arg_ref(&p.args, 1)?);
        }
        if let Some(p) = e.part("PCURVE") {
            // PCURVE(name, surface, definitional_rep) — not a 3D curve.
            let _ = p;
            return Err(KernelError::unsupported(format!(
                "STEP import: PCURVE #{id} has no 3D curve"
            ))
            .with_entities(vec![format!("#{id}")]));
        }
        if let Some(p) = e.part("RECTANGULAR_TRIMMED_SURFACE") {
            return self.unwrap_geom(arg_ref(&p.args, 1)?);
        }
        Ok(id)
    }

    fn reject_nurbs(&self, id: i64, kind: &str) -> Result<(), KernelError> {
        let id = self.unwrap_geom(id).unwrap_or(id);
        let e = self.ent(id)?;
        for t in NURBS_TYPES {
            if e.has_type(t) {
                return Err(KernelError::unsupported(format!(
                    "STEP import: {kind} #{id} is {t} (NURBS/B-spline is Phase 6)"
                ))
                .with_entities(vec![format!("#{id}"), (*t).to_string()]));
            }
        }
        Ok(())
    }

    fn curve_for_edge(
        &self,
        id: i64,
        start: VertexId,
        end: VertexId,
        same_sense: bool,
    ) -> Result<(CurveRec, f64, f64), KernelError> {
        let id = self.unwrap_geom(id)?;
        let e = self.ent(id)?;
        let pa = self
            .builder
            .model_ref()
            .vertex_point(start)
            .ok_or_else(|| KernelError::invalid_input("STEP import: missing start vertex"))?;
        let pb = self
            .builder
            .model_ref()
            .vertex_point(end)
            .ok_or_else(|| KernelError::invalid_input("STEP import: missing end vertex"))?;
        if let Some(p) = e.part("LINE") {
            let origin = self.point(arg_ref(&p.args, 1)?)?;
            let vec_id = arg_ref(&p.args, 2)?;
            let dir = self.vector_dir(vec_id)?;
            let rec = CurveRec::Line {
                origin: [origin.x, origin.y, origin.z],
                direction: [dir.x, dir.y, dir.z],
            };
            let t0 = (pa - origin).dot(dir);
            let t1 = (pb - origin).dot(dir);
            return Ok((rec, t0, t1));
        }
        if let Some(p) = e.part("CIRCLE") {
            let frame = self.placement(arg_ref(&p.args, 1)?)?;
            let radius = arg_f64(&p.args, 2)? * self.scale;
            let rec = CurveRec::circle(frame, radius);
            let a0 = circle_param(frame, pa);
            let closed = start == end || (pa - pb).length() <= MODEL_TOL_MM;
            if closed {
                return Ok((rec, a0, a0 + TAU));
            }
            let mut a1 = circle_param(frame, pb);
            if same_sense {
                while a1 <= a0 + 1e-15 {
                    a1 += TAU;
                }
            } else {
                while a1 >= a0 - 1e-15 {
                    a1 -= TAU;
                }
            }
            return Ok((rec, a0, a1));
        }
        if let Some(p) = e.part("ELLIPSE") {
            let frame = self.placement(arg_ref(&p.args, 1)?)?;
            let rx = arg_f64(&p.args, 2)? * self.scale;
            let ry = arg_f64(&p.args, 3)? * self.scale;
            let rec = CurveRec::ellipse(frame, rx, ry);
            let a0 = circle_param(frame, pa);
            let closed = start == end || (pa - pb).length() <= MODEL_TOL_MM;
            if closed {
                return Ok((rec, a0, a0 + TAU));
            }
            let mut a1 = circle_param(frame, pb);
            if same_sense {
                while a1 <= a0 + 1e-15 {
                    a1 += TAU;
                }
            } else {
                while a1 >= a0 - 1e-15 {
                    a1 -= TAU;
                }
            }
            return Ok((rec, a0, a1));
        }
        if let Some(n) = self.nurbs_curve(id)? {
            let rec = CurveRec::nurbs(&n);
            let (t0, t1) = n.param_range();
            let closed = start == end || (pa - pb).length() <= MODEL_TOL_MM || n.is_closed();
            if closed {
                return Ok((rec, t0, t1));
            }
            return Ok((rec, t0, t1));
        }
        Err(KernelError::unsupported(format!(
            "STEP import: unsupported curve {} (#{id})",
            e.types().join("+")
        ))
        .with_entities(vec![format!("#{id}")]))
    }

    fn vector_dir(&self, id: i64) -> Result<Vec3, KernelError> {
        let e = self.ent(id)?;
        let part = e.part("VECTOR").ok_or_else(|| {
            KernelError::invalid_input(format!("STEP import: expected VECTOR #{id}"))
        })?;
        self.direction(arg_ref(&part.args, 1)?)
    }

    fn surface(&mut self, id: i64) -> Result<SurfaceRec, KernelError> {
        let id = self.unwrap_geom(id)?;
        if let Some(&sid) = self.surfaces.get(&id) {
            return Ok(self.builder.model_ref().surfaces[sid.0 as usize].clone());
        }
        let e = self.ent(id)?;
        let rec = if let Some(p) = e.part("PLANE") {
            SurfaceRec::from_frame(self.placement(arg_ref(&p.args, 1)?)?)
        } else if let Some(p) = e.part("CYLINDRICAL_SURFACE") {
            let f = self.placement(arg_ref(&p.args, 1)?)?;
            SurfaceRec::cylinder(f, arg_f64(&p.args, 2)? * self.scale)
        } else if let Some(p) = e.part("CONICAL_SURFACE") {
            let f = self.placement(arg_ref(&p.args, 1)?)?;
            SurfaceRec::cone(f, arg_f64(&p.args, 2)? * self.scale, arg_f64(&p.args, 3)?)
        } else if let Some(p) = e.part("SPHERICAL_SURFACE") {
            let f = self.placement(arg_ref(&p.args, 1)?)?;
            SurfaceRec::sphere(f.origin, arg_f64(&p.args, 2)? * self.scale, f)
        } else if let Some(p) = e.part("TOROIDAL_SURFACE") {
            let f = self.placement(arg_ref(&p.args, 1)?)?;
            SurfaceRec::torus(
                f,
                arg_f64(&p.args, 2)? * self.scale,
                arg_f64(&p.args, 3)? * self.scale,
            )
        } else if let Some(p) = e.part("SURFACE_OF_LINEAR_EXTRUSION") {
            self.surface_of_extrusion(p)?
        } else if let Some(ns) = self.nurbs_surface(id)? {
            SurfaceRec::nurbs(ns)
        } else {
            return Err(KernelError::unsupported(format!(
                "STEP import: unsupported surface {} (#{id})",
                e.types().join("+")
            ))
            .with_entities(vec![format!("#{id}")]));
        };
        Ok(rec)
    }

    fn surface_of_extrusion(&self, p: &SimpleEntity) -> Result<SurfaceRec, KernelError> {
        let curve_id = self.unwrap_geom(arg_ref(&p.args, 1)?)?;
        self.reject_nurbs(curve_id, "surface generator")?;
        let vec_id = arg_ref(&p.args, 2)?;
        let dir = self.vector_dir(vec_id)?;
        let ce = self.ent(curve_id)?;
        if let Some(c) = ce.part("LINE") {
            let origin = self.point(arg_ref(&c.args, 1)?)?;
            let along = self.vector_dir(arg_ref(&c.args, 2)?)?;
            let frame = Frame::from_origin_xy(origin, along, dir)
                .map_err(|e| KernelError::degenerate(e.to_string()))?;
            return Ok(SurfaceRec::from_frame(frame));
        }
        if let Some(c) = ce.part("CIRCLE") {
            let mut f = self.placement(arg_ref(&c.args, 1)?)?;
            let radius = arg_f64(&c.args, 2)? * self.scale;
            if dir.dot(f.z_dir) < 0.0 {
                f.z_dir = -f.z_dir;
                f.y_dir = -f.y_dir;
            }
            return Ok(SurfaceRec::cylinder(f, radius));
        }
        Err(KernelError::unsupported(format!(
            "STEP import: SURFACE_OF_LINEAR_EXTRUSION of {} is not analytic",
            ce.types().join("+")
        ))
        .with_entities(vec![format!("#{curve_id}")]))
    }

    fn nurbs_curve(&self, id: i64) -> Result<Option<cad_geom_curves::NurbsCurve3>, KernelError> {
        let e = self.ent(id)?;
        if !e.has_type("B_SPLINE_CURVE_WITH_KNOTS")
            && !e.has_type("B_SPLINE_CURVE")
            && !e.has_type("RATIONAL_B_SPLINE_CURVE")
        {
            return Ok(None);
        }
        let (degree, pts_v, mults_v, knots_v, weights_v) = if let Some(p) = e.part("B_SPLINE_CURVE_WITH_KNOTS")
        {
            if p.args.len() >= 9 {
                // Standalone entity with inherited B_SPLINE_CURVE fields.
                (
                    arg_f64(&p.args, 1)? as usize,
                    p.args.get(2).cloned(),
                    p.args.get(6).cloned(),
                    p.args.get(7).cloned(),
                    e.part("RATIONAL_B_SPLINE_CURVE")
                        .and_then(|r| r.args.first().cloned()),
                )
            } else if let Some(bs) = e.part("B_SPLINE_CURVE") {
                (
                    arg_f64(&bs.args, 0)? as usize,
                    bs.args.get(1).cloned(),
                    p.args.first().cloned(),
                    p.args.get(1).cloned(),
                    e.part("RATIONAL_B_SPLINE_CURVE")
                        .and_then(|r| r.args.first().cloned()),
                )
            } else {
                return Err(KernelError::unsupported(format!(
                    "STEP import: B_SPLINE_CURVE_WITH_KNOTS #{id} is missing inherited fields"
                ))
                .with_entities(vec![format!("#{id}"), "B_SPLINE_CURVE_WITH_KNOTS".into()]));
            }
        } else {
            return Err(KernelError::unsupported(format!(
                "STEP import: curve #{id} is B-spline without knot vector (NURBS)"
            ))
            .with_entities(vec![format!("#{id}"), e.types().join("+")]));
        };
        let Some(pts_v) = pts_v else {
            return Err(KernelError::invalid_input(format!(
                "STEP import: B-spline curve #{id} has no control points"
            )));
        };
        let pts = self.point_list(&pts_v)?;
        let mults = int_list(mults_v.as_ref())?;
        let knots_u = real_list(knots_v.as_ref())?;
        let knots = expand_knots(&mults, &knots_u);
        let weights = match &weights_v {
            Some(w) => Some(real_list_value(w)?),
            None => None,
        };
        let curve = cad_geom_curves::NurbsCurve3::new(degree, knots, pts, weights).map_err(|err| {
            KernelError::unsupported(format!(
                "STEP import: B_SPLINE_CURVE #{id} is not a valid NURBS ({err})"
            ))
            .with_entities(vec![format!("#{id}"), "B_SPLINE_CURVE".into()])
        })?;
        Ok(Some(curve))
    }

    fn nurbs_surface(&self, id: i64) -> Result<Option<cad_geom_curves::NurbsSurface>, KernelError> {
        let e = self.ent(id)?;
        if !e.has_type("B_SPLINE_SURFACE_WITH_KNOTS")
            && !e.has_type("B_SPLINE_SURFACE")
            && !e.has_type("RATIONAL_B_SPLINE_SURFACE")
        {
            return Ok(None);
        }
        let (du, dv, net_v, um_v, vm_v, uk_v, vk_v, w_v) = if let Some(p) =
            e.part("B_SPLINE_SURFACE_WITH_KNOTS")
        {
            if p.args.len() >= 13 {
                (
                    arg_f64(&p.args, 1)? as usize,
                    arg_f64(&p.args, 2)? as usize,
                    p.args.get(3).cloned(),
                    p.args.get(8).cloned(),
                    p.args.get(9).cloned(),
                    p.args.get(10).cloned(),
                    p.args.get(11).cloned(),
                    e.part("RATIONAL_B_SPLINE_SURFACE")
                        .and_then(|r| r.args.first().cloned()),
                )
            } else if let Some(bs) = e.part("B_SPLINE_SURFACE") {
                (
                    arg_f64(&bs.args, 0)? as usize,
                    arg_f64(&bs.args, 1)? as usize,
                    bs.args.get(2).cloned(),
                    p.args.first().cloned(),
                    p.args.get(1).cloned(),
                    p.args.get(2).cloned(),
                    p.args.get(3).cloned(),
                    e.part("RATIONAL_B_SPLINE_SURFACE")
                        .and_then(|r| r.args.first().cloned()),
                )
            } else {
                return Err(KernelError::unsupported(format!(
                    "STEP import: B_SPLINE_SURFACE #{id} is missing knot data"
                ))
                .with_entities(vec![format!("#{id}"), "B_SPLINE_SURFACE".into()]));
            }
        } else {
            return Err(KernelError::unsupported(format!(
                "STEP import: surface #{id} is B-spline without knots (NURBS)"
            ))
            .with_entities(vec![format!("#{id}"), e.types().join("+")]));
        };
        let Some(net_v) = net_v else {
            return Err(KernelError::invalid_input(format!(
                "STEP import: B-spline surface #{id} has no control net"
            )));
        };
        let net = self.point_grid(&net_v)?;
        let um = int_list(um_v.as_ref())?;
        let vm = int_list(vm_v.as_ref())?;
        let uk = real_list(uk_v.as_ref())?;
        let vk = real_list(vk_v.as_ref())?;
        let knots_u = expand_knots(&um, &uk);
        let knots_v = expand_knots(&vm, &vk);
        let weights = match w_v {
            Some(w) => Some(real_grid(&w)?),
            None => None,
        };
        let s = cad_geom_curves::NurbsSurface::new(du, dv, knots_u, knots_v, net, weights).map_err(
            |err| {
                KernelError::unsupported(format!(
                    "STEP import: B_SPLINE_SURFACE #{id} is not a valid NURBS ({err})"
                ))
                .with_entities(vec![format!("#{id}"), "B_SPLINE_SURFACE".into()])
            },
        )?;
        Ok(Some(s))
    }

    fn point_list(&self, v: &Value) -> Result<Vec<Point3>, KernelError> {
        let list = v.as_list().ok_or_else(|| {
            KernelError::invalid_input("STEP import: expected list of CARTESIAN_POINT")
        })?;
        let mut out = Vec::with_capacity(list.len());
        for item in list {
            let id = item.as_ref_id().ok_or_else(|| {
                KernelError::invalid_input("STEP import: control point is not a reference")
            })?;
            out.push(self.point(id)?);
        }
        Ok(out)
    }

    fn point_grid(&self, v: &Value) -> Result<Vec<Vec<Point3>>, KernelError> {
        let rows = v.as_list().ok_or_else(|| {
            KernelError::invalid_input("STEP import: expected list of control-point rows")
        })?;
        let mut net = Vec::with_capacity(rows.len());
        for row in rows {
            net.push(self.point_list(row)?);
        }
        Ok(net)
    }
}

fn feat_vertex(i: u32) -> Provenance {
    Provenance::Feature {
        feature_id: "step".into(),
        source: Some(format!("v{i}")),
        role: FeatureRole::ProfileVertex {
            profile_vertex_id: format!("{i}"),
        },
    }
}

fn feat_edge(i: u32) -> Provenance {
    Provenance::Feature {
        feature_id: "step".into(),
        source: Some(format!("e{i}")),
        role: FeatureRole::ProfileEdge {
            profile_edge_id: format!("{i}"),
        },
    }
}

fn feat_face(i: u32) -> Provenance {
    Provenance::Feature {
        feature_id: "step".into(),
        source: Some(format!("f{i}")),
        role: FeatureRole::Side {
            profile_edge_id: format!("{i}"),
            segment: None,
        },
    }
}

fn arg_ref(args: &[Value], i: usize) -> Result<i64, KernelError> {
    args.get(i)
        .and_then(|v| v.as_ref_id())
        .ok_or_else(|| KernelError::invalid_input(format!("STEP import: expected #{i} reference")))
}

fn arg_f64(args: &[Value], i: usize) -> Result<f64, KernelError> {
    args.get(i)
        .and_then(|v| v.as_f64())
        .ok_or_else(|| KernelError::invalid_input(format!("STEP import: expected number at {i}")))
}

fn expand_knots(mults: &[i32], knots: &[f64]) -> Vec<f64> {
    let mut out = Vec::new();
    for (&m, &k) in mults.iter().zip(knots.iter()) {
        for _ in 0..m.max(0) {
            out.push(k);
        }
    }
    out
}

fn int_list(v: Option<&Value>) -> Result<Vec<i32>, KernelError> {
    let list = v
        .and_then(|x| x.as_list())
        .ok_or_else(|| KernelError::invalid_input("STEP import: expected integer list"))?;
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        let n = item
            .as_f64()
            .ok_or_else(|| KernelError::invalid_input("STEP import: expected integer in list"))?;
        out.push(n.round() as i32);
    }
    Ok(out)
}

fn real_list(v: Option<&Value>) -> Result<Vec<f64>, KernelError> {
    let list = v
        .and_then(|x| x.as_list())
        .ok_or_else(|| KernelError::invalid_input("STEP import: expected real list"))?;
    real_list_value(&Value::List(list.to_vec()))
}

fn real_list_value(v: &Value) -> Result<Vec<f64>, KernelError> {
    let list = v
        .as_list()
        .ok_or_else(|| KernelError::invalid_input("STEP import: expected real list"))?;
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        out.push(
            item.as_f64()
                .ok_or_else(|| KernelError::invalid_input("STEP import: expected real in list"))?,
        );
    }
    Ok(out)
}

fn real_grid(v: &Value) -> Result<Vec<Vec<f64>>, KernelError> {
    let rows = v
        .as_list()
        .ok_or_else(|| KernelError::invalid_input("STEP import: expected weight grid"))?;
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(real_list_value(row)?);
    }
    Ok(out)
}

fn circle_param(frame: Frame, p: Point3) -> f64 {
    let d = p - frame.origin;
    let x = d.dot(frame.x_dir);
    let y = d.dot(frame.y_dir);
    y.atan2(x)
}

fn frame_from_axis(origin: Point3, axis: Vec3, xref: Vec3) -> Result<Frame, KernelError> {
    let z = axis
        .normalized()
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let x = {
        let proj = xref - z * xref.dot(z);
        if proj.length() > 1e-12 {
            proj.normalized()
                .map_err(|e| KernelError::degenerate(e.to_string()))?
        } else {
            let hint = if z.cross(Vec3::X).length() > 0.1 {
                Vec3::X
            } else {
                Vec3::Y
            };
            z.cross(hint)
                .normalized()
                .map_err(|e| KernelError::degenerate(e.to_string()))?
        }
    };
    let y = z.cross(x);
    Ok(Frame {
        origin,
        x_dir: x,
        y_dir: y,
        z_dir: z,
    })
}

fn scan_warnings(ents: &BTreeMap<i64, Entity>) -> Vec<StepIssue> {
    let mut assembly = Vec::new();
    let mut colour = Vec::new();
    let mut pmi = Vec::new();
    let mut nurbs = Vec::new();
    for (id, e) in ents {
        for t in e.types() {
            let tag = format!("#{id}");
            if ASSEMBLY_TYPES.iter().any(|x| *x == t) {
                assembly.push(tag.clone());
            } else if COLOUR_TYPES.iter().any(|x| *x == t) {
                colour.push(tag.clone());
            } else if PMI_TYPES.iter().any(|x| *x == t) {
                pmi.push(tag.clone());
            } else if NURBS_TYPES.iter().any(|x| *x == t) {
                nurbs.push(tag);
            }
        }
    }
    let mut out = Vec::new();
    if !assembly.is_empty() {
        out.push(StepIssue {
            code: "assembly".into(),
            message: "STEP product-structure assemblies are warnings; use kernel Assembly/Instance (Phase 7) after import".into(),
            entities: assembly,
        });
    }
    if !colour.is_empty() {
        out.push(StepIssue {
            code: "colour".into(),
            message: "STEP colours and presentation styles are ignored".into(),
            entities: colour,
        });
    }
    if !pmi.is_empty() {
        out.push(StepIssue {
            code: "pmi".into(),
            message: "STEP PMI / GD&T entities are ignored".into(),
            entities: pmi,
        });
    }
    if !nurbs.is_empty() {
        out.push(StepIssue {
            code: "nurbs".into(),
            message: "NURBS/B-spline entities are present and imported when used as face or edge geometry".into(),
            entities: nurbs,
        });
    }
    out
}

fn length_scale_mm(ents: &BTreeMap<i64, Entity>, warnings: &mut Vec<StepIssue>) -> f64 {
    for e in ents.values() {
        if let Some(p) = e.part("GLOBAL_UNIT_ASSIGNED_CONTEXT") {
            if let Some(list) = p.args.first().and_then(|v| v.as_list()) {
                if let Some(id) = list.first().and_then(|v| v.as_ref_id()) {
                    if let Some(u) = ents.get(&id) {
                        if let Some(s) = si_metre_to_mm(u) {
                            return s;
                        }
                        if let Some(s) = conversion_to_mm(u, ents) {
                            return s;
                        }
                    }
                }
            }
        }
        if e.has_type("GLOBAL_UNIT_ASSIGNED_CONTEXT") {
            // Complex instance: the part may store the list as its first arg.
        }
        if e.has_type("SI_UNIT") && e.has_type("LENGTH_UNIT") {
            if let Some(s) = si_metre_to_mm(e) {
                return s;
            }
        }
    }
    warnings.push(StepIssue {
        code: "unit".into(),
        message: "no length unit found; assuming millimetres".into(),
        entities: Vec::new(),
    });
    1.0
}

fn si_metre_to_mm(e: &Entity) -> Option<f64> {
    let si = e.part("SI_UNIT")?;
    if si.args.len() < 2 {
        return None;
    }
    let prefix = match si.args[0] {
        Value::Unset => 1.0,
        Value::Enum(ref s) => si_prefix(s)?,
        _ => return None,
    };
    let unit = si.args[1].as_enum()?;
    if !unit.eq_ignore_ascii_case("METRE") && !unit.eq_ignore_ascii_case("METER") {
        return None;
    }
    Some(prefix * 1000.0)
}

fn si_prefix(s: &str) -> Option<f64> {
    Some(match s.to_ascii_uppercase().as_str() {
        "EXA" => 1e18,
        "PETA" => 1e15,
        "TERA" => 1e12,
        "GIGA" => 1e9,
        "MEGA" => 1e6,
        "KILO" => 1e3,
        "HECTO" => 1e2,
        "DECA" => 1e1,
        "DECI" => 1e-1,
        "CENTI" => 1e-2,
        "MILLI" => 1e-3,
        "MICRO" => 1e-6,
        "NANO" => 1e-9,
        "PICO" => 1e-12,
        "FEMTO" => 1e-15,
        "ATTO" => 1e-18,
        _ => return None,
    })
}

fn conversion_to_mm(e: &Entity, ents: &BTreeMap<i64, Entity>) -> Option<f64> {
    let p = e.part("CONVERSION_BASED_UNIT")?;
    let measure = p.args.get(1)?;
    match measure {
        Value::Ref(id) => {
            let m = ents.get(id)?;
            if let Some(part) = m.first() {
                if let Some(x) = part.args.first().and_then(|v| v.as_f64()) {
                    return Some(x); // already millimetres if conversion names inches as 25.4
                }
                if let Some(inner) = part.args.first() {
                    if let Some(x) = inner.as_f64() {
                        return Some(x);
                    }
                }
            }
            None
        }
        Value::Typed(_, args) => args.first().and_then(|v| v.as_f64()),
        Value::Number(x) => Some(*x),
        _ => None,
    }
}

fn named_breps(ents: &BTreeMap<i64, Entity>) -> Vec<(String, Vec<i64>)> {
    let mut out = Vec::new();
    for e in ents.values() {
        let Some(sdr) = e.part("SHAPE_DEFINITION_REPRESENTATION") else {
            continue;
        };
        let Ok(pds_id) = arg_ref(&sdr.args, 0) else {
            continue;
        };
        let Ok(repr_id) = arg_ref(&sdr.args, 1) else {
            continue;
        };
        let name = product_name(ents, pds_id).unwrap_or_else(|| "Solid".into());
        let Some(repr) = ents.get(&repr_id) else {
            continue;
        };
        let items = repr
            .first()
            .and_then(|p| p.args.get(1))
            .and_then(|v| v.as_list())
            .unwrap_or(&[])
            .to_vec();
        let mut ids = Vec::new();
        for it in items {
            if let Some(id) = it.as_ref_id() {
                ids.push(id);
            }
        }
        out.push((name, ids));
    }
    out
}

fn product_name(ents: &BTreeMap<i64, Entity>, pds_id: i64) -> Option<String> {
    let pds = ents.get(&pds_id)?.part("PRODUCT_DEFINITION_SHAPE")?;
    // PRODUCT_DEFINITION_SHAPE(name, desc, product_definition)
    let pd_id = arg_ref(&pds.args, 2).ok()?;
    let pd = ents.get(&pd_id)?.part("PRODUCT_DEFINITION")?;
    let pdf_id = arg_ref(&pd.args, 2).ok()?;
    let pdf = ents.get(&pdf_id)?.part("PRODUCT_DEFINITION_FORMATION")?;
    let prod_id = arg_ref(&pdf.args, 2).ok()?;
    let prod = ents.get(&prod_id)?.part("PRODUCT")?;
    let id = prod.args.first().and_then(|v| v.as_str()).unwrap_or("");
    let name = prod.args.get(1).and_then(|v| v.as_str()).unwrap_or("");
    let n = if !name.is_empty() { name } else { id };
    if n.is_empty() {
        None
    } else {
        Some(n.to_string())
    }
}
