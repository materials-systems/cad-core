//! Phase 5 finishing: chamfer, fillet, shell, and thicken.

use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

use cad_geom_curves::{Frame, Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{parallel, points_equal, MODEL_TOL_MM};
use crate::ops::boolean::FacePiece;
use crate::ops::builder::plane_frame_from_poly;
use crate::ops::edit::{EditResult, IdMap};
use crate::ops::extrude::{extrude, ExtrudeExtent};
use crate::ops::pieces::{
    all_planar, build_id_map, edge_dir, edge_faces, face_outward, face_to_piece, intersect_planes,
    is_straight_edge, line_spec, loop_starts, model_to_pieces, plane_of_face, rebuild_solid,
    replace_consecutive, replace_vertex_with_pair, snap_tol, specs_from_points,
};
use crate::ops::profile::{PolyLoop, PolyProfile};
use crate::provenance::{FeatureRole, Provenance};
use crate::topo::{EdgeId, FaceId, Model, VertexId};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChamferInput {
    pub model: Model,
    pub edge_ids: Vec<String>,
    pub distance: f64,
    #[serde(default)]
    pub distance2: Option<f64>,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FilletInput {
    pub model: Model,
    pub edge_ids: Vec<String>,
    pub radius: f64,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ShellInput {
    pub model: Model,
    pub thickness: f64,
    #[serde(default)]
    pub direction: Option<String>,
    #[serde(default)]
    pub open_face_ids: Vec<String>,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ThickenInput {
    pub model: Model,
    pub distance: f64,
    pub feature_id: String,
}

#[derive(Clone)]
pub(crate) struct Blend {
    pub edge_id: String,
    pub vs: Point3,
    pub ve: Point3,
    pub face_a: String,
    pub face_b: String,
    pub face_s: String,
    pub face_e: String,
    pub a_s: Point3,
    pub a_e: Point3,
    pub b_s: Point3,
    pub b_e: Point3,
    pub cyl: Option<CylBlend>,
}

#[derive(Clone)]
pub(crate) struct CylBlend {
    pub surface: SurfaceRec,
    pub arc_s: (Point3, Point3, CurveRec, f64, f64),
    pub arc_e: (Point3, Point3, CurveRec, f64, f64),
}

pub fn chamfer(
    model: &Model,
    edge_ids: &[String],
    d1: f64,
    d2: Option<f64>,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !(d1.is_finite() && d1 > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "chamfer distance must be positive and finite",
        ));
    }
    let d2 = d2.unwrap_or(d1);
    if !(d2.is_finite() && d2 > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "chamfer second distance must be positive and finite",
        ));
    }
    blend_edges(model, edge_ids, d1, d2, None, feature_id, false)
}

pub fn fillet(
    model: &Model,
    edge_ids: &[String],
    radius: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !(radius.is_finite() && radius > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "fillet radius must be positive and finite",
        ));
    }
    blend_edges(
        model,
        edge_ids,
        radius,
        radius,
        Some(radius),
        feature_id,
        true,
    )
}

fn blend_edges(
    model: &Model,
    edge_ids: &[String],
    d1: f64,
    d2: f64,
    radius: Option<f64>,
    feature_id: &str,
    is_fillet: bool,
) -> Result<EditResult, KernelError> {
    blend_edges_radii(model, edge_ids, d1, d2, radius, None, feature_id, is_fillet)
}

fn blend_edges_radii(
    model: &Model,
    edge_ids: &[String],
    d1: f64,
    d2: f64,
    radius: Option<f64>,
    r_end: Option<f64>,
    feature_id: &str,
    is_fillet: bool,
) -> Result<EditResult, KernelError> {
    if edge_ids.is_empty() {
        return Err(KernelError::invalid_input("at least one edge is required"));
    }
    let mut eids = Vec::new();
    for id in edge_ids {
        let eid = model.find_edge(id).ok_or_else(|| {
            KernelError::invalid_input(format!("unknown edge {id}")).with_entities(vec![id.clone()])
        })?;
        eids.push((id.clone(), eid));
    }
    if is_fillet {
        if let Some(triple) = crate::ops::blend::detect_triple_corner(model, &eids)? {
            let r = radius.unwrap_or(d1);
            if r_end.map(|e| (e - r).abs() > MODEL_TOL_MM).unwrap_or(false) {
                return Err(KernelError::unsupported(
                    "variable-radius 3-edge corner blends are not implemented",
                )
                .with_entities(eids.iter().map(|(id, _)| id.clone()).collect()));
            }
            return crate::ops::blend::fillet_three_edge_corner(model, &triple, r, feature_id);
        }
    }
    reject_corner_blends(model, &eids)?;
    let mut blends = Vec::new();
    for (id, eid) in &eids {
        blends.push(prepare_blend(
            model, *eid, id, d1, d2, radius, r_end, is_fillet,
        )?);
    }
    let mut pieces = model_to_pieces(model)?;
    let mut extra = Vec::new();
    for b in &blends {
        apply_blend_to_pieces(&mut pieces, b)?;
        extra.push(blend_face_piece(b, feature_id, is_fillet)?);
    }
    pieces.extend(extra);
    let out = rebuild_solid(&pieces)?;
    let mut map = build_id_map(model, &out);
    for b in &blends {
        if let Some(f) = out.faces.iter().find(|f| match &f.provenance {
            Provenance::Feature {
                role: FeatureRole::Fillet { source_edge_id } | FeatureRole::Chamfer { source_edge_id },
                ..
            } => source_edge_id == &b.edge_id,
            _ => false,
        }) {
            map.faces.push((b.edge_id.clone(), f.stable_id.0.clone()));
            map.edges.push((b.edge_id.clone(), f.stable_id.0.clone()));
        }
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn edge_endpoints(model: &Model, eid: EdgeId) -> Result<(Point3, Point3), KernelError> {
    let e = model
        .edges
        .get(eid.0 as usize)
        .ok_or_else(|| KernelError::invalid_input(format!("missing edge {}", eid.0)))?;
    let pa = model
        .vertex_point(e.start)
        .ok_or_else(|| KernelError::invalid_input("missing edge start vertex"))?;
    let pb = model
        .vertex_point(e.end)
        .ok_or_else(|| KernelError::invalid_input("missing edge end vertex"))?;
    Ok((pa, pb))
}

fn reject_corner_blends(model: &Model, eids: &[(String, EdgeId)]) -> Result<(), KernelError> {
    let tol = snap_tol();
    for (i, (id_a, a)) in eids.iter().enumerate() {
        let (pa, pb) = edge_endpoints(model, *a)?;
        for (id_b, b) in eids.iter().skip(i + 1) {
            let (qa, qb) = edge_endpoints(model, *b)?;
            let share = points_equal(pa, qa, tol)
                || points_equal(pa, qb, tol)
                || points_equal(pb, qa, tol)
                || points_equal(pb, qb, tol);
            if share {
                return Err(KernelError::unsupported(
                    "multi-edge corner blends are not implemented in this kernel version",
                )
                .with_entities(vec![id_a.clone(), id_b.clone()]));
            }
        }
    }
    Ok(())
}

pub(crate) fn prepare_blend(
    model: &Model,
    eid: EdgeId,
    edge_id: &str,
    d1: f64,
    d2: f64,
    radius: Option<f64>,
    r_end: Option<f64>,
    is_fillet: bool,
) -> Result<Blend, KernelError> {
    if !is_straight_edge(model, eid) {
        return Err(KernelError::unsupported(
            "only straight edges are supported for fillet/chamfer in this phase",
        )
        .with_entities(vec![edge_id.into()]));
    }
    let faces = edge_faces(model, eid);
    if faces.len() != 2 {
        return Err(
            KernelError::unsupported("edge must be shared by exactly two faces")
                .with_entities(vec![edge_id.into()]),
        );
    }
    let fa = faces[0];
    let fb = faces[1];
    let rec_a = model.surface_rec(fa);
    let rec_b = model.surface_rec(fb);
    let planar_a = rec_a.map(|s| s.is_planar()).unwrap_or(false);
    let planar_b = rec_b.map(|s| s.is_planar()).unwrap_or(false);
    if !planar_a || !planar_b {
        // Basic cylinder/plane generator: both must still be treatable as
        // offset planes at the edge (cylinder tangent plane).
        if !plane_cylinder_ok(model, fa, fb, eid) {
            return Err(KernelError::unsupported(
                "fillet/chamfer on this curved edge is not implemented; variable-radius and corner blends wait for Phase 6",
            )
            .with_entities(vec![
                edge_id.into(),
                model.faces[fa.0 as usize].stable_id.0.clone(),
                model.faces[fb.0 as usize].stable_id.0.clone(),
            ]));
        }
    }
    let (vs, ve) = edge_endpoints(model, eid)?;
    let t = edge_dir(model, eid)?;
    let n_a = tangent_normal(model, fa, vs.midpoint(ve))?;
    let n_b = tangent_normal(model, fb, vs.midpoint(ve))?;
    let perp_a = inset_dir(n_a, t, model, fa, vs)?;
    let perp_b = inset_dir(n_b, t, model, fb, vs)?;
    let (d1s, d1e, d2s, d2e, rs, re) = if is_fillet {
        let r0 = radius.unwrap_or(d1);
        let r1 = r_end.unwrap_or(r0);
        (r0, r1, r0, r1, r0, r1)
    } else {
        (d1, d1, d2, d2, d1, d1)
    };
    let a_s = vs + perp_a * d1s;
    let a_e = ve + perp_a * d1e;
    let b_s = vs + perp_b * d2s;
    let b_e = ve + perp_b * d2e;
    if a_s.distance(vs) <= MODEL_TOL_MM || b_s.distance(vs) <= MODEL_TOL_MM {
        return Err(KernelError::degenerate("blend distance collapsed the edge"));
    }
    let face_s = end_face(model, vs, fa, fb, edge_id)?;
    let face_e = end_face(model, ve, fa, fb, edge_id)?;
    let cyl = if is_fillet {
        if (rs - re).abs() > MODEL_TOL_MM * 10.0 {
            Some(crate::ops::blend::nurbs_variable_blend(
                vs, ve, t, n_a, n_b, a_s, a_e, b_s, b_e, rs, re,
            )?)
        } else {
            Some(cylinder_blend(vs, ve, t, n_a, n_b, a_s, a_e, b_s, b_e, rs)?)
        }
    } else {
        None
    };
    Ok(Blend {
        edge_id: edge_id.into(),
        vs,
        ve,
        face_a: model.faces[fa.0 as usize].stable_id.0.clone(),
        face_b: model.faces[fb.0 as usize].stable_id.0.clone(),
        face_s: model.faces[face_s.0 as usize].stable_id.0.clone(),
        face_e: model.faces[face_e.0 as usize].stable_id.0.clone(),
        a_s,
        a_e,
        b_s,
        b_e,
        cyl,
    })
}

fn plane_cylinder_ok(model: &Model, fa: FaceId, fb: FaceId, eid: EdgeId) -> bool {
    let rec_a = model.surface_rec(fa);
    let rec_b = model.surface_rec(fb);
    let (cyl, plane) = match (rec_a, rec_b) {
        (Some(SurfaceRec::Cylinder { .. }), Some(s)) if s.is_planar() => (rec_a.unwrap(), s),
        (Some(s), Some(SurfaceRec::Cylinder { .. })) if s.is_planar() => (rec_b.unwrap(), s),
        _ => return false,
    };
    let SurfaceRec::Cylinder { z_dir, .. } = cyl else {
        return false;
    };
    let axis = Vec3::new(z_dir[0], z_dir[1], z_dir[2]);
    edge_dir(model, eid)
        .map(|t| parallel(t, axis) && plane.is_planar())
        .unwrap_or(false)
}

pub(crate) fn tangent_normal(model: &Model, face: FaceId, at: Point3) -> Result<Vec3, KernelError> {
    face_outward(model, face).or_else(|_| crate::ops::boolean::face_outward_normal(model, face, at))
}

pub(crate) fn inset_dir(
    n: Vec3,
    t: Vec3,
    model: &Model,
    face: FaceId,
    vs: Point3,
) -> Result<Vec3, KernelError> {
    let mut perp = n.cross(t);
    let plen = perp.length();
    if plen <= MODEL_TOL_MM {
        return Err(KernelError::unsupported(
            "could not form an in-face inset direction",
        ));
    }
    perp = perp / plen;
    let sample = crate::ops::boolean::face_sample_point(model, face).unwrap_or(vs);
    if (sample - vs).dot(perp) < 0.0 {
        perp = perp * -1.0;
    }
    Ok(perp)
}

pub(crate) fn end_face(
    model: &Model,
    vertex: Point3,
    fa: FaceId,
    fb: FaceId,
    edge_id: &str,
) -> Result<FaceId, KernelError> {
    let tol = snap_tol();
    let mut extra = Vec::new();
    for (i, v) in model.vertices.iter().enumerate() {
        let p = Point3::new(v.point[0], v.point[1], v.point[2]);
        if !points_equal(p, vertex, tol) {
            continue;
        }
        let vid = VertexId(i as u32);
        for (ei, e) in model.edges.iter().enumerate() {
            if e.start != vid && e.end != vid {
                continue;
            }
            for f in edge_faces(model, EdgeId(ei as u32)) {
                if f != fa && f != fb && !extra.contains(&f) {
                    extra.push(f);
                }
            }
        }
    }
    if extra.len() != 1 {
        return Err(
            KernelError::unsupported("edge vertex is not a simple three-face corner")
                .with_entities(vec![edge_id.into()]),
        );
    }
    Ok(extra[0])
}

pub(crate) fn cylinder_blend(
    vs: Point3,
    ve: Point3,
    t: Vec3,
    n_a: Vec3,
    n_b: Vec3,
    a_s: Point3,
    a_e: Point3,
    b_s: Point3,
    b_e: Point3,
    r: f64,
) -> Result<CylBlend, KernelError> {
    let den = 1.0 + n_a.dot(n_b);
    if den.abs() <= 1e-12 {
        return Err(KernelError::unsupported(
            "fillet of anti-parallel faces is not supported",
        ));
    }
    let axis_off = (n_a + n_b) * (-r / den);
    let origin_s = vs + axis_off;
    let x = (a_s - origin_s) - t * (a_s - origin_s).dot(t);
    let x_dir = x
        .normalized()
        .map_err(|_| KernelError::degenerate("fillet axis coincides with contact"))?;
    let y_hint = (b_s - origin_s) - t * (b_s - origin_s).dot(t);
    let frame = Frame::from_origin_xy(origin_s, x_dir, y_hint)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let surface = SurfaceRec::cylinder(frame, r);
    // Angles in the cylinder/arc frame.
    let u0 = 0.0;
    let u1 = angle_in_frame(&frame, b_s);
    let sweep = wrap_pi(u1 - u0);
    if sweep.abs() < 1e-6 || sweep.abs() > PI + 1e-6 {
        return Err(KernelError::unsupported(
            "fillet sweep is not a simple constant-radius patch",
        ));
    }
    let arc_s = CurveRec::arc(frame, r, 0.0, sweep);
    let mut frame_e = frame;
    frame_e.origin = ve + axis_off;
    let arc_e = CurveRec::arc(frame_e, r, 0.0, sweep);
    let _ = (a_e, b_e);
    Ok(CylBlend {
        surface,
        arc_s: (a_s, b_s, arc_s, 0.0, sweep),
        arc_e: (a_e, b_e, arc_e, 0.0, sweep),
    })
}

pub(crate) fn angle_in_frame(frame: &Frame, p: Point3) -> f64 {
    let d = p - frame.origin;
    let x = d.dot(frame.x_dir);
    let y = d.dot(frame.y_dir);
    y.atan2(x)
}

pub(crate) fn wrap_pi(a: f64) -> f64 {
    let mut s = a;
    while s <= -PI {
        s += 2.0 * PI;
    }
    while s > PI {
        s -= 2.0 * PI;
    }
    s
}

pub(crate) fn apply_blend_to_pieces(
    pieces: &mut [FacePiece],
    b: &Blend,
) -> Result<(), KernelError> {
    let arcs_s = b
        .cyl
        .as_ref()
        .map(|c| vec![c.arc_s.clone()])
        .unwrap_or_default();
    let arcs_e = b
        .cyl
        .as_ref()
        .map(|c| vec![c.arc_e.clone()])
        .unwrap_or_default();
    for p in pieces.iter_mut() {
        if p.source_id == b.face_a {
            let mut pts = loop_starts(&p.outer);
            if !replace_consecutive(&mut pts, b.vs, b.ve, b.a_s, b.a_e) {
                return Err(KernelError::unsupported(
                    "could not locate the edge on the first adjacent face",
                )
                .with_entities(vec![b.edge_id.clone(), b.face_a.clone()]));
            }
            p.outer = specs_from_points(&pts, &[]);
        } else if p.source_id == b.face_b {
            let mut pts = loop_starts(&p.outer);
            if !replace_consecutive(&mut pts, b.vs, b.ve, b.b_s, b.b_e) {
                return Err(KernelError::unsupported(
                    "could not locate the edge on the second adjacent face",
                )
                .with_entities(vec![b.edge_id.clone(), b.face_b.clone()]));
            }
            p.outer = specs_from_points(&pts, &[]);
        } else if p.source_id == b.face_s {
            rewrite_end_face(p, b.vs, b.a_s, b.b_s, &b.face_a, &arcs_s)?;
        } else if p.source_id == b.face_e {
            rewrite_end_face(p, b.ve, b.a_e, b.b_e, &b.face_a, &arcs_e)?;
        }
    }
    Ok(())
}

pub(crate) fn rewrite_end_face(
    piece: &mut FacePiece,
    old: Point3,
    a_pt: Point3,
    b_pt: Point3,
    face_a_id: &str,
    arcs: &[(Point3, Point3, CurveRec, f64, f64)],
) -> Result<(), KernelError> {
    let tol = snap_tol();
    let pts = loop_starts(&piece.outer);
    let n = pts.len();
    let Some(i) = pts.iter().position(|p| points_equal(*p, old, tol)) else {
        return Err(KernelError::unsupported(
            "could not locate the corner on the end face",
        ));
    };
    let prev = pts[(i + n - 1) % n];
    // If the incoming edge lies on face A, walk A then B; otherwise B then A.
    let prev_on_a = piece_edge_on_source(&piece.outer, prev, old, face_a_id)
        || prev.distance(a_pt) + 1e-9 < prev.distance(b_pt);
    // Heuristic: the predecessor that is closer to a_pt (after inset) is on A
    // if distance from prev to a_pt is much smaller than to b_pt once we know
    // prev is on the A-side edge. Compare distances from prev to a vs b.
    let (first, second) = if prev.distance(a_pt) <= prev.distance(b_pt) {
        (a_pt, b_pt)
    } else {
        (b_pt, a_pt)
    };
    let _ = (prev_on_a, face_a_id);
    let mut next = pts;
    if !replace_vertex_with_pair(&mut next, old, first, second) {
        return Err(KernelError::unsupported(
            "failed to cut the end-face corner",
        ));
    }
    piece.outer = specs_from_points(&next, arcs);
    Ok(())
}

fn piece_edge_on_source(
    _outer: &[crate::ops::boolean::EdgeSpec],
    _a: Point3,
    _b: Point3,
    _id: &str,
) -> bool {
    false
}

pub(crate) fn blend_face_piece(
    b: &Blend,
    feature_id: &str,
    is_fillet: bool,
) -> Result<FacePiece, KernelError> {
    let role = if is_fillet {
        FeatureRole::Fillet {
            source_edge_id: b.edge_id.clone(),
        }
    } else {
        FeatureRole::Chamfer {
            source_edge_id: b.edge_id.clone(),
        }
    };
    let provenance = Provenance::Feature {
        feature_id: feature_id.into(),
        source: Some(b.edge_id.clone()),
        role,
    };
    let mut pts = vec![b.a_s, b.a_e, b.b_e, b.b_s];
    let mid_edge = b.vs.midpoint(b.ve);
    let mid_face = Point3::new(
        0.25 * (b.a_s.x + b.a_e.x + b.b_e.x + b.b_s.x),
        0.25 * (b.a_s.y + b.a_e.y + b.b_e.y + b.b_s.y),
        0.25 * (b.a_s.z + b.a_e.z + b.b_e.z + b.b_s.z),
    );
    let toward = mid_edge - mid_face;
    let n = (b.a_e - b.a_s).cross(b.b_s - b.a_s);
    if n.dot(toward) < 0.0 {
        pts.reverse();
        let last = pts.remove(0);
        pts.push(last);
        // Keep pts[0] as start after reverse_closed-style: already reversed.
    }
    if let Some(cyl) = &b.cyl {
        let arcs = vec![cyl.arc_e.clone(), cyl.arc_s.clone()];
        // Cylinder loop: generator A, arc at ve, generator B reversed, arc at vs reversed.
        let loop_pts = vec![b.a_s, b.a_e, b.b_e, b.b_s];
        let source_id = provenance.face_id().0;
        Ok(FacePiece {
            surface: cyl.surface.clone(),
            reversed: false,
            outer: specs_from_points(&loop_pts, &arcs),
            holes: Vec::new(),
            provenance,
            source_id,
            side: crate::ops::boolean::BodySide::A,
        })
    } else {
        let hint = pts[1] - pts[0];
        let nn = (pts[1] - pts[0]).cross(pts[2] - pts[0]);
        let n = if nn.dot(toward) < 0.0 { nn * -1.0 } else { nn };
        let mut loop_pts = pts.clone();
        if nn.dot(toward) < 0.0 {
            loop_pts.reverse();
            if !loop_pts.is_empty() {
                let last = loop_pts.remove(0);
                loop_pts.push(last);
            }
        }
        let frame = plane_frame_from_poly(loop_pts[0], n, hint)?;
        let source_id = provenance.face_id().0;
        Ok(FacePiece {
            surface: SurfaceRec::from_frame(frame),
            reversed: false,
            outer: specs_from_points(&loop_pts, &[]),
            holes: Vec::new(),
            provenance,
            source_id,
            side: crate::ops::boolean::BodySide::A,
        })
    }
}

pub fn shell(
    model: &Model,
    thickness: f64,
    direction: &str,
    open_face_ids: &[String],
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !(thickness.is_finite() && thickness > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "shell thickness must be positive and finite",
        ));
    }
    if model.solids.is_empty() {
        return Err(KernelError::invalid_input("shell requires a solid"));
    }
    if !all_planar(model) {
        return Err(KernelError::unsupported(
            "shell of analytic curved faces is not implemented in this phase",
        ));
    }
    let inward = match direction {
        "" | "inward" | "inside" => true,
        "outward" | "outside" => false,
        other => {
            return Err(KernelError::invalid_input(format!(
                "shell direction {other:?} must be inward or outward"
            )))
        }
    };
    // Positive `signed` moves faces along the inward normal (shrink).
    let signed = if inward { thickness } else { -thickness };
    let mut open = Vec::new();
    for id in open_face_ids {
        let fid = model.find_face(id).ok_or_else(|| {
            KernelError::invalid_input(format!("unknown open face {id}"))
                .with_entities(vec![id.clone()])
        })?;
        open.push(fid);
    }
    let offset = offset_planar_solid(model, signed, &open, feature_id)?;
    // Inward: original is outer, offset (shrunk) is the void.
    // Outward: offset (grown) is outer, original is the void.
    let mut outer_pieces = if inward {
        model_to_pieces(model)?
    } else {
        model_to_pieces(&offset)?
    };
    let mut inner_pieces = if inward {
        model_to_pieces(&offset)?
    } else {
        model_to_pieces(model)?
    };
    for p in &mut inner_pieces {
        p.reversed = !p.reversed;
        let src = p.source_id.clone();
        p.provenance = Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(src.clone()),
            role: FeatureRole::ShellInner {
                source_face_id: src,
            },
        };
        p.source_id = p.provenance.face_id().0;
    }
    if open.is_empty() {
        let mut pieces = outer_pieces;
        pieces.extend(inner_pieces);
        let out = rebuild_solid(&pieces)?;
        let id_map = build_id_map(model, &out);
        return Ok(EditResult { model: out, id_map });
    }
    let open_ids: Vec<String> = open
        .iter()
        .map(|f| model.faces[f.0 as usize].stable_id.0.clone())
        .collect();
    outer_pieces.retain(|p| !open_ids.contains(&p.source_id));
    inner_pieces.retain(|p| {
        !matches!(
            &p.provenance,
            Provenance::Feature {
                role: FeatureRole::ShellInner { source_face_id },
                ..
            } if open_ids.contains(source_face_id)
        )
    });
    let (rim_outer, rim_inner) = if inward {
        (model, &offset)
    } else {
        (&offset, model)
    };
    let mut rims = Vec::new();
    for fid in &open {
        rims.push(rim_pieces(rim_outer, rim_inner, *fid, feature_id)?);
    }
    let mut pieces = outer_pieces;
    pieces.extend(inner_pieces);
    pieces.extend(rims.into_iter().flatten());
    let out = rebuild_solid(&pieces)?;
    let id_map = build_id_map(model, &out);
    Ok(EditResult { model: out, id_map })
}

fn offset_planar_solid(
    model: &Model,
    signed_thickness: f64,
    open: &[FaceId],
    _feature_id: &str,
) -> Result<Model, KernelError> {
    let mut planes: Vec<(Point3, Vec3)> = Vec::new();
    for i in 0..model.faces.len() {
        let fid = FaceId(i as u32);
        let (o, n) = plane_of_face(model, fid)?;
        let skip = open.contains(&fid);
        let origin = if skip { o } else { o + n * (-signed_thickness) };
        planes.push((origin, n));
    }
    let mut out = model.clone();
    for (vi, v) in model.vertices.iter().enumerate() {
        let p = Point3::new(v.point[0], v.point[1], v.point[2]);
        let mut vplanes = Vec::new();
        let vid = VertexId(vi as u32);
        let mut seen = Vec::new();
        for (ei, e) in model.edges.iter().enumerate() {
            if e.start != vid && e.end != vid {
                continue;
            }
            for f in edge_faces(model, EdgeId(ei as u32)) {
                if seen.contains(&f) {
                    continue;
                }
                seen.push(f);
                vplanes.push(planes[f.0 as usize]);
            }
        }
        if vplanes.len() < 3 {
            // Slide along the available planes.
            let mut q = p;
            for (o, n) in &vplanes {
                q = q + *n * (-(q - *o).dot(*n));
            }
            out.vertices[vi].point = [q.x, q.y, q.z];
            continue;
        }
        let q = intersect_planes(&vplanes)?;
        if !q.is_finite() {
            return Err(KernelError::degenerate("offset vertex is not finite"));
        }
        out.vertices[vi].point = [q.x, q.y, q.z];
    }
    for i in 0..out.faces.len() {
        let fid = FaceId(i as u32);
        if open.contains(&fid) {
            continue;
        }
        if let Some(sid) = out.faces[i].surface {
            if out.surfaces[sid.0 as usize].is_planar() {
                let mut f = out.surfaces[sid.0 as usize].frame();
                f.origin = planes[i].0;
                out.surfaces[sid.0 as usize] = SurfaceRec::from_frame(f);
            }
        }
    }
    let vol = crate::ops::mass::mass_properties(&out)?.volume.abs();
    if vol <= MODEL_TOL_MM {
        return Err(KernelError::degenerate(
            "shell thickness collapses the inner body",
        ));
    }
    Ok(out)
}

fn rim_pieces(
    outer: &Model,
    inner: &Model,
    face: FaceId,
    feature_id: &str,
) -> Result<Vec<FacePiece>, KernelError> {
    let piece_o = face_to_piece(outer, face)?;
    let piece_i = face_to_piece(inner, face)?;
    let n = piece_o.outer.len();
    if n != piece_i.outer.len() || n < 3 {
        return Err(KernelError::unsupported(
            "open-face shell requires matching inner/outer loops",
        ));
    }
    let mut rims = Vec::new();
    for i in 0..n {
        let oa = piece_o.outer[i].start;
        let ob = piece_o.outer[i].end;
        let ia = piece_i.outer[i].start;
        let ib = piece_i.outer[i].end;
        let pts = [oa, ob, ib, ia];
        let nn = (ob - oa).cross(ia - oa);
        let frame = plane_frame_from_poly(oa, nn, ob - oa)?;
        let prov = Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(outer.faces[face.0 as usize].stable_id.0.clone()),
            role: FeatureRole::ShellRim {
                source_face_id: outer.faces[face.0 as usize].stable_id.0.clone(),
            },
        };
        rims.push(FacePiece {
            surface: SurfaceRec::from_frame(frame),
            reversed: false,
            outer: vec![
                line_spec(pts[0], pts[1]),
                line_spec(pts[1], pts[2]),
                line_spec(pts[2], pts[3]),
                line_spec(pts[3], pts[0]),
            ],
            holes: Vec::new(),
            provenance: prov.clone(),
            source_id: format!("{}/{}", prov.face_id().0, i),
            side: crate::ops::boolean::BodySide::A,
        });
    }
    Ok(rims)
}

pub fn thicken(model: &Model, distance: f64, feature_id: &str) -> Result<EditResult, KernelError> {
    if !(distance.is_finite() && distance.abs() > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "thicken distance must be finite and non-zero",
        ));
    }
    if model.faces.is_empty() {
        return Err(KernelError::invalid_input("thicken requires a sheet face"));
    }
    // Prefer a sheet body; a lone planar face of a solid is also accepted.
    let mut planar: Vec<FaceId> = Vec::new();
    for i in 0..model.faces.len() {
        let fid = FaceId(i as u32);
        if model
            .surface_rec(fid)
            .map(|s| s.is_planar())
            .unwrap_or(false)
        {
            planar.push(fid);
        }
    }
    if planar.is_empty() {
        return Err(KernelError::unsupported(
            "thicken requires a planar sheet face",
        ));
    }
    let coplanar = planar
        .iter()
        .all(|&f| same_plane_faces(model, planar[0], f));
    if !coplanar {
        return Err(KernelError::unsupported(
            "thicken of non-coplanar sheet faces is not implemented",
        ));
    }
    let face = planar[0];
    let frame = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::unsupported("face is not planar"))?;
    let (outer3, holes3) = crate::ops::mass::face_loop_points(model, face)?;
    let outer: Vec<Point2> = outer3.iter().map(|p| frame.to_plane(*p)).collect();
    let holes: Vec<PolyLoop> = holes3
        .iter()
        .map(|h| PolyLoop::from_points(h.iter().map(|p| frame.to_plane(*p)).collect(), "h"))
        .collect();
    let profile = PolyProfile {
        frame,
        outer: PolyLoop::from_points(outer, "e"),
        holes,
    };
    let (depth, offset) = if distance > 0.0 {
        (distance, 0.0)
    } else {
        (-distance, distance)
    };
    let out = extrude(profile, ExtrudeExtent::Blind { depth, offset }, feature_id)?;
    Ok(EditResult {
        id_map: IdMap {
            faces: vec![(
                model.faces[face.0 as usize].stable_id.0.clone(),
                out.faces
                    .iter()
                    .find(|f| {
                        f.stable_id.0.contains("cap/bottom") || f.stable_id.0.contains("cap/top")
                    })
                    .map(|f| f.stable_id.0.clone())
                    .unwrap_or_else(|| out.faces[0].stable_id.0.clone()),
            )],
            edges: Vec::new(),
        },
        model: out,
    })
}

fn same_plane_faces(model: &Model, a: FaceId, b: FaceId) -> bool {
    let (Some(sa), Some(sb)) = (model.surface_rec(a), model.surface_rec(b)) else {
        return false;
    };
    crate::ops::pieces::same_plane(sa, sb)
}

pub fn chamfer_from_input(input: &ChamferInput) -> Result<EditResult, KernelError> {
    chamfer(
        &input.model,
        &input.edge_ids,
        input.distance,
        input.distance2,
        &input.feature_id,
    )
}

pub fn fillet_from_input(input: &FilletInput) -> Result<EditResult, KernelError> {
    fillet(
        &input.model,
        &input.edge_ids,
        input.radius,
        &input.feature_id,
    )
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VariableRadiusFilletInput {
    pub model: Model,
    pub edge_id: String,
    pub r_start: f64,
    pub r_end: f64,
    pub feature_id: String,
}

/// Variable-radius fillet along one straight edge. Radii at the start and end
/// vertices are interpolated linearly; the blend face is a NURBS loft of
/// circular sections (a cylinder when `r_start == r_end`).
pub fn variable_radius_fillet(
    model: &Model,
    edge_id: &str,
    r_start: f64,
    r_end: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !(r_start.is_finite() && r_start > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "variable-radius fillet start radius must be positive and finite",
        ));
    }
    if !(r_end.is_finite() && r_end > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "variable-radius fillet end radius must be positive and finite",
        ));
    }
    blend_edges_radii(
        model,
        &[edge_id.to_string()],
        r_start,
        r_start,
        Some(r_start),
        Some(r_end),
        feature_id,
        true,
    )
}

pub fn variable_radius_fillet_from_input(
    input: &VariableRadiusFilletInput,
) -> Result<EditResult, KernelError> {
    variable_radius_fillet(
        &input.model,
        &input.edge_id,
        input.r_start,
        input.r_end,
        &input.feature_id,
    )
}

pub fn shell_from_input(input: &ShellInput) -> Result<EditResult, KernelError> {
    shell(
        &input.model,
        input.thickness,
        input.direction.as_deref().unwrap_or("inward"),
        &input.open_face_ids,
        &input.feature_id,
    )
}

pub fn thicken_from_input(input: &ThickenInput) -> Result<EditResult, KernelError> {
    thicken(&input.model, input.distance, &input.feature_id)
}
