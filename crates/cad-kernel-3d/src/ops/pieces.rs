//! Convert B-rep faces to boolean `FacePiece`s and back.

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{parallel, points_equal, MODEL_TOL_MM};
use crate::ops::boolean::{assemble_pieces, BodySide, EdgeSpec, FacePiece};
use crate::ops::edit::IdMap;
use crate::ops::mass::walk_loop_points;
use crate::topo::{EdgeId, FaceId, LoopKind, Model};

pub fn snap_tol() -> f64 {
    MODEL_TOL_MM * 20.0
}

pub fn line_spec(a: Point3, b: Point3) -> EdgeSpec {
    EdgeSpec {
        start: a,
        end: b,
        curve: None,
        t_start: 0.0,
        t_end: a.distance(b),
    }
}

pub fn loop_starts(edges: &[EdgeSpec]) -> Vec<Point3> {
    edges.iter().map(|e| e.start).collect()
}

pub fn specs_from_points(pts: &[Point3], arcs: &[(Point3, Point3, CurveRec, f64, f64)]) -> Vec<EdgeSpec> {
    let n = pts.len();
    let mut out = Vec::with_capacity(n);
    let tol = snap_tol();
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        if let Some((s, _e, curve, t0, t1)) = arcs.iter().find(|(s, e, _, _, _)| {
            (points_equal(*s, a, tol) && points_equal(*e, b, tol))
                || (points_equal(*s, b, tol) && points_equal(*e, a, tol))
        }) {
            let (curve, ts, te) = if points_equal(*s, a, tol) {
                (curve.clone(), *t0, *t1)
            } else {
                (curve.clone(), *t1, *t0)
            };
            out.push(EdgeSpec {
                start: a,
                end: b,
                curve: Some(curve),
                t_start: ts,
                t_end: te,
            });
        } else {
            out.push(line_spec(a, b));
        }
    }
    out
}

pub fn model_to_pieces(model: &Model) -> Result<Vec<FacePiece>, KernelError> {
    let mut out = Vec::with_capacity(model.faces.len());
    for i in 0..model.faces.len() {
        out.push(face_to_piece(model, FaceId(i as u32))?);
    }
    Ok(out)
}

pub fn face_to_piece(model: &Model, face: FaceId) -> Result<FacePiece, KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    let surface = model
        .surface_rec(face)
        .cloned()
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    let mut outer = Vec::new();
    let mut holes = Vec::new();
    for lid in &f.loops {
        let edges = loop_to_specs(model, *lid)?;
        match model.loops[lid.0 as usize].kind {
            LoopKind::Outer => outer = edges,
            LoopKind::Inner => holes.push(edges),
        }
    }
    if outer.is_empty() {
        return Err(KernelError::degenerate("face has no outer loop"));
    }
    Ok(FacePiece {
        surface,
        reversed: f.reversed,
        outer,
        holes,
        provenance: f.provenance.clone(),
        source_id: f.stable_id.0.clone(),
        side: BodySide::A,
    })
}

pub fn loop_to_specs(
    model: &Model,
    loop_id: crate::topo::LoopId,
) -> Result<Vec<EdgeSpec>, KernelError> {
    let loop_ = model
        .loops
        .get(loop_id.0 as usize)
        .ok_or_else(|| KernelError::invalid_input("missing loop"))?;
    let mut edges = Vec::new();
    let mut cur = loop_.first;
    let start = cur;
    loop {
        let c = &model.coedges[cur.0 as usize];
        let e = &model.edges[c.edge.0 as usize];
        let (va, vb) = if c.reversed {
            (e.end, e.start)
        } else {
            (e.start, e.end)
        };
        let pa = model
            .vertex_point(va)
            .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
        let pb = model
            .vertex_point(vb)
            .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
        let (t0, t1) = if c.reversed {
            (e.t_end, e.t_start)
        } else {
            (e.t_start, e.t_end)
        };
        let curve = e.curve.and_then(|id| model.curves.get(id.0 as usize).cloned());
        edges.push(EdgeSpec {
            start: pa,
            end: pb,
            curve,
            t_start: t0,
            t_end: t1,
        });
        cur = c.next;
        if cur == start {
            break;
        }
        if edges.len() > model.coedges.len() {
            return Err(KernelError::degenerate("loop does not close"));
        }
    }
    Ok(edges)
}

pub fn edge_faces(model: &Model, eid: EdgeId) -> Vec<FaceId> {
    let mut faces = Vec::new();
    for c in &model.coedges {
        if c.edge != eid {
            continue;
        }
        let f = model.loops[c.loop_id.0 as usize].face;
        if !faces.contains(&f) {
            faces.push(f);
        }
    }
    faces
}

pub fn faces_of_vertex(model: &Model, p: Point3) -> Vec<FaceId> {
    let tol = snap_tol();
    let mut faces = Vec::new();
    for (i, v) in model.vertices.iter().enumerate() {
        let q = Point3::new(v.point[0], v.point[1], v.point[2]);
        if !points_equal(q, p, tol) {
            continue;
        }
        let vid = crate::topo::VertexId(i as u32);
        for (ei, e) in model.edges.iter().enumerate() {
            if e.start != vid && e.end != vid {
                continue;
            }
            for f in edge_faces(model, EdgeId(ei as u32)) {
                if !faces.contains(&f) {
                    faces.push(f);
                }
            }
        }
    }
    faces
}

pub fn is_straight_edge(model: &Model, eid: EdgeId) -> bool {
    let Some(e) = model.edge(eid) else {
        return false;
    };
    if e.start == e.end {
        return false;
    }
    match model.edge_curve(eid) {
        None => true,
        Some(CurveRec::Line { .. }) => true,
        Some(CurveRec::Circle { .. } | CurveRec::Arc { .. } | CurveRec::Ellipse { .. } | CurveRec::Nurbs { .. }) => false,
    }
}

pub fn edge_dir(model: &Model, eid: EdgeId) -> Result<Vec3, KernelError> {
    let e = model
        .edge(eid)
        .ok_or_else(|| KernelError::invalid_input("missing edge"))?;
    let a = model
        .vertex_point(e.start)
        .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
    let b = model
        .vertex_point(e.end)
        .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
    (b - a)
        .normalized()
        .map_err(|_| KernelError::degenerate("zero-length edge"))
}

pub fn face_outward(model: &Model, face: FaceId) -> Result<Vec3, KernelError> {
    crate::ops::boolean::face_outward_normal(
        model,
        face,
        crate::ops::boolean::face_sample_point(model, face).unwrap_or(Point3::ORIGIN),
    )
}

pub fn plane_of_face(model: &Model, face: FaceId) -> Result<(Point3, Vec3), KernelError> {
    let n = face_outward(model, face)?;
    let f = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::unsupported("face is not planar"))?;
    Ok((f.origin, n))
}

pub fn intersect_three_planes(
    p1: Point3,
    n1: Vec3,
    p2: Point3,
    n2: Vec3,
    p3: Point3,
    n3: Vec3,
) -> Result<Point3, KernelError> {
    let n1n2 = n1.cross(n2);
    let det = n3.dot(n1n2);
    if det.abs() <= 1e-12 {
        return Err(KernelError::unsupported(
            "could not intersect three planes at a vertex",
        ));
    }
    let d1 = n1.dot(p1.to_vec());
    let d2 = n2.dot(p2.to_vec());
    let d3 = n3.dot(p3.to_vec());
    let x = (n2.cross(n3) * d1 + n3.cross(n1) * d2 + n1.cross(n2) * d3) / det;
    Ok(Point3::new(x.x, x.y, x.z))
}

pub fn intersect_planes(planes: &[(Point3, Vec3)]) -> Result<Point3, KernelError> {
    if planes.len() < 3 {
        return Err(KernelError::unsupported(
            "vertex does not have three incident planes",
        ));
    }
    let mut best = (0usize, 1usize, 2usize);
    let mut best_det = 0.0;
    for i in 0..planes.len() {
        for j in (i + 1)..planes.len() {
            for k in (j + 1)..planes.len() {
                let det = planes[k].1.dot(planes[i].1.cross(planes[j].1)).abs();
                if det > best_det {
                    best_det = det;
                    best = (i, j, k);
                }
            }
        }
    }
    if best_det <= 1e-12 {
        return Err(KernelError::unsupported(
            "incident planes are parallel; cannot offset vertex",
        ));
    }
    intersect_three_planes(
        planes[best.0].0,
        planes[best.0].1,
        planes[best.1].0,
        planes[best.1].1,
        planes[best.2].0,
        planes[best.2].1,
    )
}

pub fn rebuild_solid(pieces: &[FacePiece]) -> Result<Model, KernelError> {
    assemble_pieces(pieces, false)
}

pub fn rebuild_sheet(pieces: &[FacePiece]) -> Result<Model, KernelError> {
    assemble_pieces(pieces, true)
}

pub fn same_plane(a: &SurfaceRec, b: &SurfaceRec) -> bool {
    if !a.is_planar() || !b.is_planar() {
        return same_surface(a, b);
    }
    let fa = a.frame();
    let fb = b.frame();
    if !parallel(fa.z_dir, fb.z_dir) {
        return false;
    }
    (fb.origin - fa.origin).dot(fa.z_dir).abs() <= snap_tol() * 10.0
}

pub fn same_surface(a: &SurfaceRec, b: &SurfaceRec) -> bool {
    match (a, b) {
        (SurfaceRec::Plane { .. }, SurfaceRec::Plane { .. }) => same_plane(a, b),
        (
            SurfaceRec::Cylinder {
                radius: ra,
                origin: oa,
                z_dir: za,
                ..
            },
            SurfaceRec::Cylinder {
                radius: rb,
                origin: ob,
                z_dir: zb,
                ..
            },
        ) => {
            (ra - rb).abs() <= 1e-9
                && parallel(
                    Vec3::new(za[0], za[1], za[2]),
                    Vec3::new(zb[0], zb[1], zb[2]),
                )
                && (Point3::new(ob[0], ob[1], ob[2]) - Point3::new(oa[0], oa[1], oa[2]))
                    .cross(Vec3::new(za[0], za[1], za[2]))
                    .length()
                    <= snap_tol() * 10.0
        }
        _ => false,
    }
}

pub fn share_edge(a: &[EdgeSpec], b: &[EdgeSpec]) -> bool {
    let tol = snap_tol();
    for ea in a {
        for eb in b {
            if (points_equal(ea.start, eb.start, tol) && points_equal(ea.end, eb.end, tol))
                || (points_equal(ea.start, eb.end, tol) && points_equal(ea.end, eb.start, tol))
            {
                return true;
            }
        }
    }
    false
}

pub fn build_id_map(before: &Model, after: &Model) -> IdMap {
    let tol = snap_tol() * 50.0;
    let mut faces = Vec::new();
    for f in &before.faces {
        if after.faces.iter().any(|g| g.stable_id == f.stable_id) {
            faces.push((f.stable_id.0.clone(), f.stable_id.0.clone()));
            continue;
        }
        let Some(fid) = before.find_face(f.stable_id.as_str()) else {
            continue;
        };
        let Ok(c0) = face_centroid(before, fid) else {
            continue;
        };
        let mut best = None;
        let mut best_d = f64::INFINITY;
        for (j, g) in after.faces.iter().enumerate() {
            if let Ok(c1) = face_centroid(after, FaceId(j as u32)) {
                let d = c0.distance(c1);
                if d < best_d {
                    best_d = d;
                    best = Some(g.stable_id.0.clone());
                }
            }
        }
        if let Some(n) = best {
            if best_d < 50.0 {
                faces.push((f.stable_id.0.clone(), n));
            }
        }
    }
    let mut edges = Vec::new();
    for e in &before.edges {
        if after.edges.iter().any(|g| g.stable_id == e.stable_id) {
            edges.push((e.stable_id.0.clone(), e.stable_id.0.clone()));
            continue;
        }
        let Some(a) = before.vertex_point(e.start) else {
            continue;
        };
        let Some(b) = before.vertex_point(e.end) else {
            continue;
        };
        let mid = a.midpoint(b);
        let mut best = None;
        let mut best_d = f64::INFINITY;
        for g in &after.edges {
            let Some(c) = after.vertex_point(g.start) else {
                continue;
            };
            let Some(d) = after.vertex_point(g.end) else {
                continue;
            };
            let m = c.midpoint(d);
            let dist = mid.distance(m);
            if dist < best_d {
                best_d = dist;
                best = Some(g.stable_id.0.clone());
            }
        }
        if let Some(n) = best {
            if best_d < tol.max(1.0) {
                edges.push((e.stable_id.0.clone(), n));
            }
        }
    }
    IdMap { faces, edges }
}

fn face_centroid(model: &Model, face: FaceId) -> Result<Point3, KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    let mut acc = Vec3::ZERO;
    let mut n = 0.0;
    for lid in &f.loops {
        let pts = walk_loop_points(model, *lid)?;
        for p in pts {
            acc += p.to_vec();
            n += 1.0;
        }
    }
    if n < 1.0 {
        return Err(KernelError::degenerate("empty face"));
    }
    acc = acc / n;
    Ok(Point3::new(acc.x, acc.y, acc.z))
}

pub fn piece_index_by_source(pieces: &[FacePiece], source_id: &str) -> Option<usize> {
    pieces.iter().position(|p| p.source_id == source_id)
}

pub fn replace_consecutive(
    pts: &mut Vec<Point3>,
    a: Point3,
    b: Point3,
    a_new: Point3,
    b_new: Point3,
) -> bool {
    let tol = snap_tol();
    let n = pts.len();
    for i in 0..n {
        let j = (i + 1) % n;
        if points_equal(pts[i], a, tol) && points_equal(pts[j], b, tol) {
            pts[i] = a_new;
            pts[j] = b_new;
            return true;
        }
        if points_equal(pts[i], b, tol) && points_equal(pts[j], a, tol) {
            pts[i] = b_new;
            pts[j] = a_new;
            return true;
        }
    }
    false
}

/// Replace a single vertex with two points (corner cut). Order is `first` then `second`.
pub fn replace_vertex_with_pair(pts: &mut Vec<Point3>, old: Point3, first: Point3, second: Point3) -> bool {
    let tol = snap_tol();
    if let Some(i) = pts.iter().position(|p| points_equal(*p, old, tol)) {
        pts[i] = first;
        pts.insert(i + 1, second);
        true
    } else {
        false
    }
}

pub fn all_planar(model: &Model) -> bool {
    model.faces.iter().enumerate().all(|(i, _)| {
        model
            .surface_rec(FaceId(i as u32))
            .map(|s| s.is_planar())
            .unwrap_or(false)
    })
}
