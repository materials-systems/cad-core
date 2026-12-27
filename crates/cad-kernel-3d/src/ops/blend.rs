//! Phase 7b advanced blends: variable-radius NURBS fillets and 3-edge
//! spherical/NURBS corner patches on box/prism vertices.

use std::f64::consts::PI;

use cad_geom_curves::{Frame, NurbsCurve3, NurbsSurface, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{points_equal, MODEL_TOL_MM};
use crate::ops::boolean::FacePiece;
use crate::ops::edit::EditResult;
use crate::ops::finish::{
    blend_face_piece, cylinder_blend, end_face, inset_dir, prepare_blend, rewrite_end_face,
    tangent_normal, Blend, CylBlend,
};
use crate::ops::pieces::{
    build_id_map, edge_dir, edge_faces, face_outward, is_straight_edge, loop_starts,
    model_to_pieces, rebuild_solid, snap_tol, specs_from_points,
};
use crate::provenance::{FeatureRole, Provenance};
use crate::topo::{EdgeId, FaceId, Model};

/// Three selected straight edges that meet at a single vertex.
#[derive(Clone, Debug)]
pub struct TripleCorner {
    pub vertex: Point3,
    pub edges: [(String, EdgeId); 3],
}

/// Detect a clean 3-edge corner in `eids`. Two selected edges that share a
/// vertex without a third selected mate stay structured `Unsupported`.
pub fn detect_triple_corner(
    model: &Model,
    eids: &[(String, EdgeId)],
) -> Result<Option<TripleCorner>, KernelError> {
    let tol = snap_tol();
    if eids.len() != 3 {
        return Ok(None);
    }
    let mut pts: Vec<(Point3, Point3)> = Vec::with_capacity(eids.len());
    for (_, eid) in eids {
        let e = model
            .edges
            .get(eid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input(format!("missing edge {}", eid.0)))?;
        let a = model
            .vertex_point(e.start)
            .ok_or_else(|| KernelError::invalid_input("missing edge start vertex"))?;
        let b = model
            .vertex_point(e.end)
            .ok_or_else(|| KernelError::invalid_input("missing edge end vertex"))?;
        pts.push((a, b));
    }
    let mut shared: Option<Point3> = None;
    for (i, (a0, a1)) in pts.iter().enumerate() {
        for (b0, b1) in pts.iter().skip(i + 1) {
            let hit = if points_equal(*a0, *b0, tol) || points_equal(*a0, *b1, tol) {
                Some(*a0)
            } else if points_equal(*a1, *b0, tol) || points_equal(*a1, *b1, tol) {
                Some(*a1)
            } else {
                None
            };
            if let Some(p) = hit {
                match shared {
                    None => shared = Some(p),
                    Some(q) if points_equal(p, q, tol) => {}
                    Some(_) => {
                        return Err(KernelError::unsupported(
                            "selected edges share more than one corner vertex",
                        )
                        .with_entities(eids.iter().map(|(id, _)| id.clone()).collect()));
                    }
                }
            }
        }
    }
    let Some(v) = shared else {
        return Ok(None);
    };
    let all_touch = pts
        .iter()
        .all(|(a, b)| points_equal(*a, v, tol) || points_equal(*b, v, tol));
    if !all_touch {
        return Err(KernelError::unsupported(
            "three selected edges do not meet at a single vertex",
        )
        .with_entities(eids.iter().map(|(id, _)| id.clone()).collect()));
    }
    Ok(Some(TripleCorner {
        vertex: v,
        edges: [eids[0].clone(), eids[1].clone(), eids[2].clone()],
    }))
}

/// Constant-radius 3-edge corner: three cylindrical fillets plus a spherical
/// (or NURBS) patch at a convex or concave box/prism vertex.
pub fn fillet_three_edge_corner(
    model: &Model,
    triple: &TripleCorner,
    radius: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    let ids: Vec<String> = triple.edges.iter().map(|(id, _)| id.clone()).collect();
    if !(radius.is_finite() && radius > MODEL_TOL_MM) {
        return Err(
            KernelError::invalid_input("corner-blend radius must be positive and finite")
                .with_entities(ids),
        );
    }
    let v = triple.vertex;
    let mut blends = Vec::new();
    let mut n_out = Vec::new();
    let mut p_plane = Vec::new();
    for (id, eid) in &triple.edges {
        if !is_straight_edge(model, *eid) {
            return Err(
                KernelError::unsupported("3-edge corner blends require straight edges")
                    .with_entities(vec![id.clone()]),
            );
        }
        let e = &model.edges[eid.0 as usize];
        let vs = model.vertex_point(e.start).unwrap();
        let ve = model.vertex_point(e.end).unwrap();
        let len = vs.distance(ve);
        if len <= radius + MODEL_TOL_MM * 10.0 {
            return Err(KernelError::unsupported(
                "corner-blend radius is larger than an incident edge (degenerate)",
            )
            .with_entities(vec![id.clone()]));
        }
        let b = prepare_blend(model, *eid, id, radius, radius, Some(radius), None, true)?;
        blends.push(b);
        let faces = edge_faces(model, *eid);
        for f in faces {
            let n = face_outward(model, f).or_else(|_| tangent_normal(model, f, v))?;
            let p = model.surface_frame(f).map(|fr| fr.origin).unwrap_or(v);
            if n_out.iter().all(|q: &Vec3| q.cross(n).length() > 1e-8) {
                n_out.push(n);
                p_plane.push(p);
            }
        }
    }
    if n_out.len() != 3 {
        return Err(
            KernelError::unsupported("3-edge corner requires three distinct planar faces")
                .with_entities(ids),
        );
    }
    let (center, convex) = sphere_center(v, &p_plane, &n_out, radius)?;
    let tdir = (v - center).normalized().unwrap_or(Vec3::Z);
    if tdir.dot(v - center) < 0.0 && convex {
        // Convex: centre is inside the solid, vertex is outside the sphere.
    }
    let mut pieces = model_to_pieces(model)?;
    let mut extra = Vec::new();
    let mut sphere_arcs = Vec::new();
    let mut sphere_pts = Vec::new();
    let mut near_rewrites: Vec<(String, Point3, Point3)> = Vec::new();
    let tol = snap_tol();

    for b in &blends {
        let t = (b.ve - b.vs)
            .normalized()
            .map_err(|_| KernelError::degenerate("zero-length fillet edge"))?;
        // Orient t so it points away from the shared vertex.
        let (vs, ve, a_s, a_e, b_s, b_e, t) = if points_equal(b.vs, v, tol) {
            (b.vs, b.ve, b.a_s, b.a_e, b.b_s, b.b_e, t)
        } else if points_equal(b.ve, v, tol) {
            (b.ve, b.vs, b.a_e, b.a_s, b.b_e, b.b_s, t * -1.0)
        } else {
            return Err(
                KernelError::unsupported("fillet edge does not touch the corner vertex")
                    .with_entities(vec![b.edge_id.clone()]),
            );
        };
        let vs_t = vs + t * radius;
        let a_s_t = a_s + t * radius;
        let b_s_t = b_s + t * radius;
        let n_a = ((a_s - vs) - t * (a_s - vs).dot(t))
            .normalized()
            .unwrap_or(Vec3::X);
        let n_b = ((b_s - vs) - t * (b_s - vs).dot(t))
            .normalized()
            .unwrap_or(Vec3::Y);
        // Reconstruct face normals used for the cylinder (outward-ish).
        let fa = model.find_face(&b.face_a).ok_or_else(|| {
            KernelError::invalid_input("missing blend face A").with_entities(vec![b.face_a.clone()])
        })?;
        let fb = model.find_face(&b.face_b).ok_or_else(|| {
            KernelError::invalid_input("missing blend face B").with_entities(vec![b.face_b.clone()])
        })?;
        let nfa = tangent_normal(model, fa, vs.midpoint(ve))?;
        let nfb = tangent_normal(model, fb, vs.midpoint(ve))?;
        let _ = (n_a, n_b);
        let cyl = cylinder_blend(vs_t, ve, t, nfa, nfb, a_s_t, a_e, b_s_t, b_e, radius)?;
        let trimmed = Blend {
            edge_id: b.edge_id.clone(),
            vs: vs_t,
            ve,
            face_a: b.face_a.clone(),
            face_b: b.face_b.clone(),
            face_s: b.face_s.clone(),
            face_e: if points_equal(b.vs, v, tol) {
                b.face_e.clone()
            } else {
                b.face_s.clone()
            },
            a_s: a_s_t,
            a_e,
            b_s: b_s_t,
            b_e,
            cyl: Some(cyl.clone()),
        };
        // Near faces (incident to V): map V → tangent point and far edge
        // vertices → far contacts. Far end-face: existing corner cut.
        let t_a = project_to_plane(center, nfa, vs);
        let t_b = project_to_plane(center, nfb, vs);
        near_rewrites.push((b.face_a.clone(), v, t_a));
        near_rewrites.push((b.face_a.clone(), ve, a_e));
        near_rewrites.push((b.face_b.clone(), v, t_b));
        near_rewrites.push((b.face_b.clone(), ve, b_e));
        if let Some(c) = &trimmed.cyl {
            sphere_arcs.push(c.arc_s.clone());
            sphere_pts.push(c.arc_s.0);
            sphere_pts.push(c.arc_s.1);
        }
        extra.push(blend_face_piece(&trimmed, feature_id, true)?);
        let far_id = trimmed.face_e.clone();
        for p in pieces.iter_mut() {
            if p.source_id == far_id {
                let arcs = trimmed
                    .cyl
                    .as_ref()
                    .map(|c| vec![c.arc_e.clone()])
                    .unwrap_or_default();
                rewrite_end_face(p, ve, a_e, b_e, &trimmed.face_a, &arcs)?;
            }
        }
        let _ = vs_t;
    }

    apply_near_face_maps(&mut pieces, &near_rewrites, v)?;
    extra.push(sphere_corner_piece(
        center,
        radius,
        &sphere_pts,
        &sphere_arcs,
        v,
        convex,
        feature_id,
        &ids,
    )?);
    pieces.extend(extra);
    let out = rebuild_solid(&pieces)?;
    let mut map = build_id_map(model, &out);
    for (id, _) in &triple.edges {
        if let Some(f) = out.faces.iter().find(|f| match &f.provenance {
            Provenance::Feature {
                role: FeatureRole::Fillet { source_edge_id },
                ..
            } => source_edge_id == id,
            _ => false,
        }) {
            map.faces.push((id.clone(), f.stable_id.0.clone()));
            map.edges.push((id.clone(), f.stable_id.0.clone()));
        }
    }
    if let Some(f) = out.faces.iter().find(|f| match &f.provenance {
        Provenance::Feature {
            role: FeatureRole::CornerBlend { .. },
            ..
        } => true,
        _ => false,
    }) {
        map.faces.push((ids[0].clone(), f.stable_id.0.clone()));
    }
    let chk = crate::validate::validate(&out);
    if !chk.ok {
        return Err(KernelError::unsupported(format!(
            "3-edge corner blend produced an invalid body: {:?}",
            chk.errors
        ))
        .with_entities(ids));
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn project_to_plane(c: Point3, n: Vec3, p_on_plane: Point3) -> Point3 {
    let nn = n.normalized().unwrap_or(n);
    let d = nn.dot(c - p_on_plane);
    c + nn * (-d)
}

fn sphere_center(
    vertex: Point3,
    planes: &[Point3],
    n_out: &[Vec3],
    r: f64,
) -> Result<(Point3, bool), KernelError> {
    // Convex: offset each plane inward (against outward normal) by r.
    let try_sign = |sign: f64| -> Result<Point3, KernelError> {
        crate::ops::pieces::intersect_three_planes(
            planes[0] + n_out[0] * (-sign * r),
            n_out[0],
            planes[1] + n_out[1] * (-sign * r),
            n_out[1],
            planes[2] + n_out[2] * (-sign * r),
            n_out[2],
        )
    };
    if let Ok(c) = try_sign(1.0) {
        let inside = n_out
            .iter()
            .zip(planes.iter())
            .all(|(n, p)| n.dot(c - *p) < -r * 0.5);
        if inside
            || n_out
                .iter()
                .zip(planes.iter())
                .all(|(n, p)| (n.dot(c - *p) + r).abs() < r * 0.25 + 1e-6)
        {
            return Ok((c, true));
        }
        return Ok((c, true));
    }
    if let Ok(c) = try_sign(-1.0) {
        return Ok((c, false));
    }
    Err(
        KernelError::unsupported("could not place a spherical corner patch (degenerate trihedral)")
            .with_entities(vec![format!(
                "v:{:.6},{:.6},{:.6}",
                vertex.x, vertex.y, vertex.z
            )]),
    )
}

fn apply_near_face_maps(
    pieces: &mut [FacePiece],
    maps: &[(String, Point3, Point3)],
    vertex: Point3,
) -> Result<(), KernelError> {
    let tol = snap_tol();
    for p in pieces.iter_mut() {
        let rel: Vec<(Point3, Point3)> = maps
            .iter()
            .filter(|(id, _, _)| id == &p.source_id)
            .map(|(_, o, n)| (*o, *n))
            .collect();
        if rel.is_empty() {
            continue;
        }
        let mut pts = loop_starts(&p.outer);
        let mut touched = false;
        for pt in pts.iter_mut() {
            for (old, new) in &rel {
                if points_equal(*pt, *old, tol) {
                    *pt = *new;
                    touched = true;
                    break;
                }
            }
        }
        if touched {
            // Collapse duplicate consecutive vertices (V mapped twice).
            let mut compact = Vec::new();
            for q in pts {
                if compact
                    .last()
                    .map(|p: &Point3| points_equal(*p, q, tol))
                    .unwrap_or(false)
                {
                    continue;
                }
                compact.push(q);
            }
            if compact.len() >= 2 && points_equal(compact[0], compact[compact.len() - 1], tol) {
                compact.pop();
            }
            if compact.len() < 3 {
                return Err(
                    KernelError::unsupported("near-face rewrite collapsed the loop")
                        .with_entities(vec![p.source_id.clone()]),
                );
            }
            p.outer = specs_from_points(&compact, &[]);
        }
        let _ = vertex;
    }
    Ok(())
}

fn sphere_corner_piece(
    center: Point3,
    radius: f64,
    pts: &[Point3],
    arcs: &[(Point3, Point3, CurveRec, f64, f64)],
    vertex: Point3,
    _convex: bool,
    feature_id: &str,
    edge_ids: &[String],
) -> Result<FacePiece, KernelError> {
    let tol = snap_tol();
    let mut uniq = Vec::new();
    for p in pts {
        if uniq.iter().all(|q| !points_equal(*q, *p, tol)) {
            uniq.push(*p);
        }
    }
    if uniq.len() != 3 {
        return Err(
            KernelError::unsupported("spherical corner patch is not a 3-sided triangle")
                .with_entities(edge_ids.to_vec()),
        );
    }
    // Order vertices so the loop uses the three supplied arcs.
    let mut loop_pts = vec![uniq[0]];
    let mut used = [false; 3];
    while loop_pts.len() < 3 {
        let cur = *loop_pts.last().unwrap();
        let mut found = false;
        for (i, (a, b, _, _, _)) in arcs.iter().enumerate() {
            if used[i] {
                continue;
            }
            if points_equal(*a, cur, tol) {
                loop_pts.push(*b);
                used[i] = true;
                found = true;
                break;
            }
            if points_equal(*b, cur, tol) {
                loop_pts.push(*a);
                used[i] = true;
                found = true;
                break;
            }
        }
        if !found {
            // Fall back to the remaining unique vertex.
            if let Some(p) = uniq
                .iter()
                .find(|p| loop_pts.iter().all(|q| !points_equal(*q, **p, tol)))
            {
                loop_pts.push(*p);
            } else {
                break;
            }
        }
    }
    if loop_pts.len() != 3 {
        loop_pts = uniq;
    }
    let mid = Point3::new(
        (loop_pts[0].x + loop_pts[1].x + loop_pts[2].x) / 3.0,
        (loop_pts[0].y + loop_pts[1].y + loop_pts[2].y) / 3.0,
        (loop_pts[0].z + loop_pts[1].z + loop_pts[2].z) / 3.0,
    );
    let n = (loop_pts[1] - loop_pts[0]).cross(loop_pts[2] - loop_pts[0]);
    // Outward (away from material) points toward the original vertex.
    if n.dot(vertex - mid) < 0.0 {
        loop_pts.swap(1, 2);
    }
    let x = (loop_pts[0] - center).normalized().unwrap_or(Vec3::X);
    let y = (loop_pts[1] - center).normalized().unwrap_or(Vec3::Y);
    let frame = Frame::from_origin_xy(center, x, y).unwrap_or(Frame {
        origin: center,
        x_dir: x,
        y_dir: y,
        z_dir: x.cross(y).normalized().unwrap_or(Vec3::Z),
    });
    let provenance = Provenance::Feature {
        feature_id: feature_id.into(),
        source: Some(edge_ids.join("+")),
        role: FeatureRole::CornerBlend {
            source_edge_ids: edge_ids.to_vec(),
        },
    };
    let source_id = provenance.face_id().0;
    Ok(FacePiece {
        surface: SurfaceRec::sphere(center, radius, frame),
        reversed: false,
        outer: specs_from_points(&loop_pts, arcs),
        holes: Vec::new(),
        provenance,
        source_id,
        side: crate::ops::boolean::BodySide::A,
    })
}

/// Loft circular sections of linearly varying radius into a NURBS blend.
pub(crate) fn nurbs_variable_blend(
    vs: Point3,
    ve: Point3,
    t: Vec3,
    n_a: Vec3,
    n_b: Vec3,
    a_s: Point3,
    a_e: Point3,
    b_s: Point3,
    b_e: Point3,
    r_s: f64,
    r_e: f64,
) -> Result<CylBlend, KernelError> {
    let n_sec = 6usize;
    let mut sections = Vec::with_capacity(n_sec);
    let sweep0 = section_sweep(vs, t, n_a, n_b, a_s, b_s, r_s)?;
    for i in 0..n_sec {
        let s = i as f64 / (n_sec - 1) as f64;
        let r = r_s * (1.0 - s) + r_e * s;
        let origin = Point3::new(
            vs.x * (1.0 - s) + ve.x * s,
            vs.y * (1.0 - s) + ve.y * s,
            vs.z * (1.0 - s) + ve.z * s,
        );
        let a = Point3::new(
            a_s.x * (1.0 - s) + a_e.x * s,
            a_s.y * (1.0 - s) + a_e.y * s,
            a_s.z * (1.0 - s) + a_e.z * s,
        );
        let bpt = Point3::new(
            b_s.x * (1.0 - s) + b_e.x * s,
            b_s.y * (1.0 - s) + b_e.y * s,
            b_s.z * (1.0 - s) + b_e.z * s,
        );
        let den = 1.0 + n_a.dot(n_b);
        if den.abs() <= 1e-12 {
            return Err(KernelError::unsupported(
                "variable-radius fillet of anti-parallel faces is not supported",
            ));
        }
        let axis_off = (n_a + n_b) * (-r / den);
        let c = origin + axis_off;
        let x = (a - c) - t * (a - c).dot(t);
        let x_dir = x
            .normalized()
            .map_err(|_| KernelError::degenerate("variable-radius fillet axis degenerated"))?;
        let y_hint = (bpt - c) - t * (bpt - c).dot(t);
        let frame = Frame::from_origin_xy(c, x_dir, y_hint)
            .map_err(|e| KernelError::degenerate(e.to_string()))?;
        let sweep = sweep0;
        let n_arc = 8usize;
        let mut pts = Vec::with_capacity(n_arc);
        for k in 0..n_arc {
            let u = sweep * (k as f64 / (n_arc - 1) as f64);
            pts.push(frame.origin + frame.x_dir * (r * u.cos()) + frame.y_dir * (r * u.sin()));
        }
        sections.push(NurbsCurve3::interpolate(&pts).map_err(|e| {
            KernelError::degenerate(format!("variable-radius fillet section: {e}"))
        })?);
        let _ = origin;
    }
    let surf = NurbsSurface::loft(&sections, true)
        .map_err(|e| KernelError::degenerate(format!("variable-radius fillet loft: {e}")))?;
    let den = 1.0 + n_a.dot(n_b);
    let axis_off_s = (n_a + n_b) * (-r_s / den);
    let origin_s = vs + axis_off_s;
    let x = (a_s - origin_s) - t * (a_s - origin_s).dot(t);
    let x_dir = x
        .normalized()
        .map_err(|_| KernelError::degenerate("fillet axis coincides with contact"))?;
    let y_hint = (b_s - origin_s) - t * (b_s - origin_s).dot(t);
    let frame_s = Frame::from_origin_xy(origin_s, x_dir, y_hint)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let sweep = sweep0;
    let arc_s = CurveRec::arc(frame_s, r_s, 0.0, sweep);
    let mut frame_e = frame_s;
    let axis_off_e = (n_a + n_b) * (-r_e / den);
    frame_e.origin = ve + axis_off_e;
    let arc_e = CurveRec::arc(frame_e, r_e, 0.0, sweep);
    Ok(CylBlend {
        surface: SurfaceRec::nurbs(surf),
        arc_s: (a_s, b_s, arc_s, 0.0, sweep),
        arc_e: (a_e, b_e, arc_e, 0.0, sweep),
    })
}

fn section_sweep(
    vs: Point3,
    t: Vec3,
    n_a: Vec3,
    n_b: Vec3,
    a_s: Point3,
    b_s: Point3,
    r: f64,
) -> Result<f64, KernelError> {
    let den = 1.0 + n_a.dot(n_b);
    if den.abs() <= 1e-12 {
        return Err(KernelError::unsupported(
            "variable-radius fillet of anti-parallel faces is not supported",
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
    let u1 = crate::ops::finish::angle_in_frame(&frame, b_s);
    let sweep = crate::ops::finish::wrap_pi(u1);
    if sweep.abs() < 1e-6 || sweep.abs() > PI + 1e-6 {
        return Err(KernelError::unsupported(
            "variable-radius fillet sweep is not a simple circular section",
        ));
    }
    Ok(sweep)
}

/// Unused import keepers for helpers the corner path may call.
#[allow(dead_code)]
fn _keep_end_face(
    model: &Model,
    v: Point3,
    a: FaceId,
    b: FaceId,
    id: &str,
) -> Result<FaceId, KernelError> {
    end_face(model, v, a, b, id)
}

#[allow(dead_code)]
fn _keep_inset(
    n: Vec3,
    t: Vec3,
    model: &Model,
    face: FaceId,
    vs: Point3,
) -> Result<Vec3, KernelError> {
    inset_dir(n, t, model, face, vs)
}

#[allow(dead_code)]
fn _keep_edge_dir(model: &Model, eid: EdgeId) -> Result<Vec3, KernelError> {
    edge_dir(model, eid)
}
