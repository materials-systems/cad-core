//! Explicit shape healing. Never invoked as a silent side effect of modelling.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::math::{MODEL_TOL_MM, SEW_TOL_MM, SLIVER_AREA_MM2};
use crate::ops::boolean::{assemble_pieces_snap, FacePiece};
use crate::ops::builder::ensure_positive_volume;
use crate::ops::pieces::model_to_pieces;
use crate::topo::{
    clamp_model_tolerances, clamp_tolerance, raise_tolerance, Body, BodyId, BodyKind, Model, Solid,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct HealOptions {
    /// Merge vertices / unmatched boundary edges closer than this (mm).
    pub sew_tolerance: f64,
    /// Drop faces whose area is below this (mm²).
    pub min_face_area: f64,
    /// Drop non-closed edges shorter than this (mm).
    pub min_edge_length: f64,
    /// Flip shells so solids have outward normals and positive volume.
    pub fix_orientation: bool,
}

impl Default for HealOptions {
    fn default() -> Self {
        Self {
            sew_tolerance: SEW_TOL_MM,
            min_face_area: SLIVER_AREA_MM2,
            min_edge_length: MODEL_TOL_MM,
            fix_orientation: true,
        }
    }
}

impl HealOptions {
    fn clamped(&self) -> Self {
        Self {
            sew_tolerance: clamp_tolerance(self.sew_tolerance),
            min_face_area: if self.min_face_area.is_finite() && self.min_face_area >= 0.0 {
                self.min_face_area
            } else {
                SLIVER_AREA_MM2
            },
            min_edge_length: clamp_tolerance(self.min_edge_length),
            fix_orientation: self.fix_orientation,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct VertexMerge {
    pub kept: String,
    pub absorbed: String,
    pub distance: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct EdgeSew {
    pub kept: String,
    pub absorbed: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct HealReport {
    pub vertices_merged: Vec<VertexMerge>,
    pub edges_sewn: Vec<EdgeSew>,
    pub orientations_flipped: Vec<String>,
    pub small_faces_removed: Vec<String>,
    pub degenerate_edges_removed: Vec<String>,
    pub remaining_open_boundaries: Vec<String>,
}

impl HealReport {
    pub fn is_empty(&self) -> bool {
        self.vertices_merged.is_empty()
            && self.edges_sewn.is_empty()
            && self.orientations_flipped.is_empty()
            && self.small_faces_removed.is_empty()
            && self.degenerate_edges_removed.is_empty()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HealResult {
    pub model: Model,
    pub body_id: BodyId,
    pub report: HealReport,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HealBodyInput {
    pub model: Model,
    #[serde(default)]
    pub options: Option<HealOptions>,
}

/// Explicit heal. Replaces `model` with the repaired body and returns its
/// [`BodyId`] plus a structured [`HealReport`]. Never called from extrude /
/// boolean / transform.
pub fn heal_body(
    model: &mut Model,
    options: HealOptions,
) -> Result<(BodyId, HealReport), KernelError> {
    let result = heal_model(model, options)?;
    let body_id = result.body_id;
    let report = result.report;
    *model = result.model;
    Ok((body_id, report))
}

pub fn heal_from_input(input: &HealBodyInput) -> Result<HealResult, KernelError> {
    heal_model(&input.model, input.options.clone().unwrap_or_default())
}

pub fn heal_model(model: &Model, options: HealOptions) -> Result<HealResult, KernelError> {
    let opts = options.clamped();
    let mut report = HealReport::default();

    if model.faces.is_empty() {
        let mut out = model.clone();
        clamp_model_tolerances(&mut out);
        raise_entity_tolerances(&mut out);
        let body_id = BodyId(0);
        return Ok(HealResult {
            model: out,
            body_id,
            report,
        });
    }

    record_vertex_merges(model, opts.sew_tolerance, &mut report);
    record_edge_sews(model, opts.sew_tolerance, &mut report);
    record_degenerate_edges(model, opts.min_edge_length, &mut report);

    let mut pieces = model_to_pieces(model)?;
    snap_pieces(&mut pieces, opts.sew_tolerance);

    for piece in &mut pieces {
        drop_degenerate_edges(&mut piece.outer, opts.min_edge_length);
        for hole in &mut piece.holes {
            drop_degenerate_edges(hole, opts.min_edge_length);
        }
        piece.holes.retain(|h| h.len() >= 3);
    }

    let mut kept = Vec::new();
    for piece in pieces {
        let area = loop_area(&piece.outer);
        if piece.outer.len() < 3 || area < opts.min_face_area {
            report.small_faces_removed.push(piece.source_id.clone());
            continue;
        }
        kept.push(piece);
    }
    report.small_faces_removed.sort();

    if kept.is_empty() {
        return Err(KernelError::degenerate(
            "heal_body removed every face (sliver / degenerate)",
        ));
    }

    // Assemble as a sheet so remaining gaps stay valid; promote if closed.
    let mut out = assemble_pieces_snap(&kept, true, opts.sew_tolerance)?;
    // Preserve assemblies/instances from the source (heal is B-Rep only).
    out.assemblies = model.assemblies.clone();
    out.instances = model.instances.clone();
    out.curve_profiles = model.curve_profiles.clone();
    out.revolve_records = model.revolve_records.clone();
    if let Some(src) = model.bodies.first() {
        if let Some(dst) = out.bodies.first_mut() {
            dst.name = src.name.clone();
        }
    }

    apply_cluster_tolerances(model, &mut out, opts.sew_tolerance);

    if opts.fix_orientation {
        let flipped = fix_orientation(&mut out)?;
        report.orientations_flipped = flipped;
    }

    promote_if_closed(&mut out)?;
    clamp_model_tolerances(&mut out);
    raise_entity_tolerances(&mut out);

    report.remaining_open_boundaries = open_boundary_ids(&out);
    report.remaining_open_boundaries.sort();

    let chk = crate::validate::validate(&out);
    if !chk.ok {
        return Err(KernelError::non_manifold(format!(
            "heal_body produced invalid topology: {}",
            chk.errors
                .iter()
                .map(|e| e.message.as_str())
                .collect::<Vec<_>>()
                .join("; ")
        )));
    }

    let body_id = BodyId(0);
    Ok(HealResult {
        model: out,
        body_id,
        report,
    })
}

/// Raise vertex/edge/face tolerances so they cover vertex–curve gaps.
pub fn raise_entity_tolerances(model: &mut Model) {
    for i in 0..model.edges.len() {
        let (start, end, curve, ts, te, edge_tol) = {
            let e = &model.edges[i];
            (e.start, e.end, e.curve, e.t_start, e.t_end, e.tolerance)
        };
        let Some(pa) = model.vertex_point(start) else {
            continue;
        };
        let Some(pb) = model.vertex_point(end) else {
            continue;
        };
        let mut gap = 0.0_f64;
        if let Some(cid) = curve {
            if let Some(c) = model.curves.get(cid.0 as usize) {
                gap = gap.max(pa.distance(c.eval(ts)));
                gap = gap.max(pb.distance(c.eval(te)));
            }
        }
        let raised = clamp_tolerance(edge_tol.max(gap));
        model.edges[i].tolerance = raised;
        if (start.0 as usize) < model.vertices.len() {
            raise_tolerance(&mut model.vertices[start.0 as usize].tolerance, raised);
        }
        if (end.0 as usize) < model.vertices.len() {
            raise_tolerance(&mut model.vertices[end.0 as usize].tolerance, raised);
        }
    }
    for i in 0..model.faces.len() {
        let mut t = model.faces[i].tolerance;
        let loops = model.faces[i].loops.clone();
        for lid in loops {
            if let Some(loop_) = model.loops.get(lid.0 as usize) {
                let mut cur = loop_.first;
                let start = cur;
                let mut steps = 0;
                loop {
                    if let Some(c) = model.coedges.get(cur.0 as usize) {
                        if let Some(e) = model.edges.get(c.edge.0 as usize) {
                            t = t.max(e.tolerance);
                        }
                        cur = c.next;
                    } else {
                        break;
                    }
                    steps += 1;
                    if cur == start || steps > model.coedges.len() {
                        break;
                    }
                }
            }
        }
        model.faces[i].tolerance = clamp_tolerance(t);
    }
}

fn record_vertex_merges(model: &Model, sew: f64, report: &mut HealReport) {
    let n = model.vertices.len();
    let mut uf = UnionFind::new(n);
    for i in 0..n {
        let Some(pi) = model.vertex_point(crate::topo::VertexId(i as u32)) else {
            continue;
        };
        for j in (i + 1)..n {
            let Some(pj) = model.vertex_point(crate::topo::VertexId(j as u32)) else {
                continue;
            };
            if pi.distance(pj) <= sew {
                uf.union(i, j);
            }
        }
    }
    for i in 0..n {
        let r = uf.find(i);
        if r == i {
            continue;
        }
        let Some(pa) = model.vertex_point(crate::topo::VertexId(r as u32)) else {
            continue;
        };
        let Some(pb) = model.vertex_point(crate::topo::VertexId(i as u32)) else {
            continue;
        };
        report.vertices_merged.push(VertexMerge {
            kept: model.vertices[r].stable_id.0.clone(),
            absorbed: model.vertices[i].stable_id.0.clone(),
            distance: pa.distance(pb),
        });
    }
}

fn record_edge_sews(model: &Model, sew: f64, report: &mut HealReport) {
    let mut uses = vec![0u32; model.edges.len()];
    for c in &model.coedges {
        if (c.edge.0 as usize) < uses.len() {
            uses[c.edge.0 as usize] += 1;
        }
    }
    let mut open: Vec<usize> = uses
        .iter()
        .enumerate()
        .filter(|(_, n)| **n != 2)
        .map(|(i, _)| i)
        .collect();
    open.sort_unstable();
    let mut used = vec![false; open.len()];
    for a in 0..open.len() {
        if used[a] {
            continue;
        }
        let ia = open[a];
        let ea = &model.edges[ia];
        let Some(sa) = model.vertex_point(ea.start) else {
            continue;
        };
        let Some(ea_end) = model.vertex_point(ea.end) else {
            continue;
        };
        for b in (a + 1)..open.len() {
            if used[b] {
                continue;
            }
            let ib = open[b];
            let eb = &model.edges[ib];
            let Some(sb) = model.vertex_point(eb.start) else {
                continue;
            };
            let Some(eb_end) = model.vertex_point(eb.end) else {
                continue;
            };
            let same = sa.distance(sb) <= sew && ea_end.distance(eb_end) <= sew;
            let opp = sa.distance(eb_end) <= sew && ea_end.distance(sb) <= sew;
            if same || opp {
                used[a] = true;
                used[b] = true;
                report.edges_sewn.push(EdgeSew {
                    kept: ea.stable_id.0.clone(),
                    absorbed: eb.stable_id.0.clone(),
                });
                break;
            }
        }
    }
}

fn record_degenerate_edges(model: &Model, min_len: f64, report: &mut HealReport) {
    for e in &model.edges {
        if e.start == e.end {
            if e.curve
                .and_then(|id| model.curves.get(id.0 as usize))
                .map(|c| c.is_closed())
                .unwrap_or(false)
            {
                continue;
            }
            report.degenerate_edges_removed.push(e.stable_id.0.clone());
            continue;
        }
        let Some(a) = model.vertex_point(e.start) else {
            continue;
        };
        let Some(b) = model.vertex_point(e.end) else {
            continue;
        };
        if a.distance(b) < min_len {
            report.degenerate_edges_removed.push(e.stable_id.0.clone());
        }
    }
    report.degenerate_edges_removed.sort();
}

fn snap_pieces(pieces: &mut [FacePiece], sew: f64) {
    let mut pts: Vec<Point3> = Vec::new();
    for p in pieces.iter() {
        for e in p.outer.iter().chain(p.holes.iter().flatten()) {
            push_unique(e.start, sew, &mut pts);
            push_unique(e.end, sew, &mut pts);
        }
    }
    for p in pieces.iter_mut() {
        snap_loop(&mut p.outer, &pts, sew);
        for h in &mut p.holes {
            snap_loop(h, &pts, sew);
        }
    }
}

fn push_unique(p: Point3, sew: f64, pts: &mut Vec<Point3>) {
    if pts.iter().any(|q| q.distance(p) <= sew) {
        return;
    }
    pts.push(p);
}

fn snap_loop(edges: &mut [crate::ops::boolean::EdgeSpec], pts: &[Point3], sew: f64) {
    for e in edges.iter_mut() {
        e.start = nearest(e.start, pts, sew);
        e.end = nearest(e.end, pts, sew);
    }
}

fn nearest(p: Point3, pts: &[Point3], sew: f64) -> Point3 {
    let mut best = p;
    let mut best_d = sew;
    for &q in pts {
        let d = q.distance(p);
        if d <= best_d {
            best_d = d;
            best = q;
        }
    }
    best
}

fn drop_degenerate_edges(edges: &mut Vec<crate::ops::boolean::EdgeSpec>, min_len: f64) {
    edges.retain(|e| {
        let closed = e.curve.as_ref().map(|c| c.is_closed()).unwrap_or(false);
        closed || e.start.distance(e.end) >= min_len
    });
}

fn loop_area(edges: &[crate::ops::boolean::EdgeSpec]) -> f64 {
    if edges.len() < 3 {
        return 0.0;
    }
    let mut n = Vec3::new(0.0, 0.0, 0.0);
    for e in edges {
        let a = e.start.to_vec();
        let b = e.end.to_vec();
        n = n + a.cross(b);
    }
    n.length() * 0.5
}

fn apply_cluster_tolerances(src: &Model, dst: &mut Model, sew: f64) {
    for v in &mut dst.vertices {
        let p = Point3::new(v.point[0], v.point[1], v.point[2]);
        let mut t = v.tolerance;
        for u in &src.vertices {
            let q = Point3::new(u.point[0], u.point[1], u.point[2]);
            let d = p.distance(q);
            if d <= sew {
                t = t.max(u.tolerance).max(d);
            }
        }
        v.tolerance = clamp_tolerance(t);
    }
    let vert_tol: Vec<f64> = dst.vertices.iter().map(|v| v.tolerance).collect();
    for e in &mut dst.edges {
        let mut t = e.tolerance;
        if let Some(a) = vert_tol.get(e.start.0 as usize) {
            t = t.max(*a);
        }
        if let Some(b) = vert_tol.get(e.end.0 as usize) {
            t = t.max(*b);
        }
        e.tolerance = clamp_tolerance(t);
    }
}

fn fix_orientation(model: &mut Model) -> Result<Vec<String>, KernelError> {
    if model.faces.is_empty() {
        return Ok(Vec::new());
    }
    let vol = crate::ops::mass::mass_properties(model)?.volume;
    if vol >= 0.0 {
        return Ok(Vec::new());
    }
    let ids: Vec<String> = model.faces.iter().map(|f| f.stable_id.0.clone()).collect();
    ensure_positive_volume(model)?;
    Ok(ids)
}

fn promote_if_closed(model: &mut Model) -> Result<(), KernelError> {
    if model.coedges.is_empty() {
        return Ok(());
    }
    let closed = model.coedges.iter().all(|c| c.mate.is_some());
    if !closed {
        return Ok(());
    }
    for s in &mut model.shells {
        s.closed = true;
    }
    if model.solids.is_empty() && !model.shells.is_empty() {
        let outer = model.shells.len() as u32 - 1;
        // Prefer a single outer shell of all faces.
        if model.shells.len() == 1 {
            let soid = crate::topo::SolidId(model.solids.len() as u32);
            model.solids.push(Solid {
                outer: crate::topo::ShellId(outer),
                voids: Vec::new(),
            });
            model.sheets.clear();
            model.bodies = vec![Body {
                kind: BodyKind::Solid,
                solids: vec![soid],
                sheets: Vec::new(),
                name: model
                    .bodies
                    .first()
                    .map(|b| b.name.clone())
                    .unwrap_or_default(),
            }];
        }
    }
    if !model.solids.is_empty() {
        ensure_positive_volume(model)?;
    }
    Ok(())
}

fn open_boundary_ids(model: &Model) -> Vec<String> {
    let mut uses = vec![0u32; model.edges.len()];
    for c in &model.coedges {
        if (c.edge.0 as usize) < uses.len() {
            uses[c.edge.0 as usize] += 1;
        }
    }
    let mut out = Vec::new();
    for (i, n) in uses.iter().enumerate() {
        if *n != 2 {
            out.push(model.edges[i].stable_id.0.clone());
        }
    }
    out
}

struct UnionFind {
    parent: Vec<usize>,
}

impl UnionFind {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n).collect(),
        }
    }

    fn find(&mut self, i: usize) -> usize {
        let mut i = i;
        while self.parent[i] != i {
            let p = self.parent[i];
            self.parent[i] = self.parent[p];
            i = p;
        }
        i
    }

    fn union(&mut self, a: usize, b: usize) {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra == rb {
            return;
        }
        if ra < rb {
            self.parent[rb] = ra;
        } else {
            self.parent[ra] = rb;
        }
    }
}
