//! Face-face intersection: analytic curves clipped to both face domains.

use std::f64::consts::{PI, TAU};

use cad_geom_curves::{Frame, Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{parallel, ANGLE_TOL_RAD, MODEL_TOL_MM};
use crate::ops::boolean::arrange2::Cut2;
use crate::ops::boolean::classify::{distance_to_surface, point_on_face};
use crate::ops::mass::{cylinder_domain, walk_loop_tessellated};
use crate::ops::poly2::point_in_polygon;
use crate::topo::{FaceId, Model};

/// A 3D intersection curve clipped to a face, plus its 2D image on that face.
#[derive(Clone, Debug)]
pub struct FaceCut {
    #[allow(dead_code)]
    pub points3: Vec<Point3>,
    pub cut2: Cut2,
    pub exact: Option<CurveRec>,
}

#[derive(Clone, Debug)]
pub enum FacePairHit {
    Empty,
    Coincident,
    Cuts(Vec<IsectCurve>),
}

#[derive(Clone, Debug)]
pub struct IsectCurve {
    pub points: Vec<Point3>,
    pub closed: bool,
    pub exact: Option<CurveRec>,
}

pub fn intersect_faces(
    a: &Model,
    fa: FaceId,
    b: &Model,
    fb: FaceId,
) -> Result<FacePairHit, KernelError> {
    let sa = a
        .surface_rec(fa)
        .ok_or_else(|| KernelError::invalid_input("face A has no surface"))?;
    let sb = b
        .surface_rec(fb)
        .ok_or_else(|| KernelError::invalid_input("face B has no surface"))?;
    let sa_plane = planar_nurbs_as_plane(sa);
    let sb_plane = planar_nurbs_as_plane(sb);
    let sa = sa_plane.as_ref().unwrap_or(sa);
    let sb = sb_plane.as_ref().unwrap_or(sb);
    match (sa, sb) {
        (SurfaceRec::Plane { .. }, SurfaceRec::Plane { .. }) => plane_plane(a, fa, sa, b, fb, sb),
        (SurfaceRec::Plane { .. }, SurfaceRec::Cylinder { .. }) => {
            plane_cylinder(a, fa, sa, b, fb, sb)
        }
        (SurfaceRec::Cylinder { .. }, SurfaceRec::Plane { .. }) => {
            plane_cylinder(b, fb, sb, a, fa, sa)
        }
        (SurfaceRec::Cylinder { .. }, SurfaceRec::Cylinder { .. }) => {
            cylinder_cylinder(a, fa, sa, b, fb, sb)
        }
        (SurfaceRec::Plane { .. }, SurfaceRec::Sphere { .. }) => plane_sphere(a, fa, sa, b, fb, sb),
        (SurfaceRec::Sphere { .. }, SurfaceRec::Plane { .. }) => plane_sphere(b, fb, sb, a, fa, sa),
        (SurfaceRec::Plane { .. }, SurfaceRec::Cone { .. }) => plane_cone(a, fa, sa, b, fb, sb),
        (SurfaceRec::Cone { .. }, SurfaceRec::Plane { .. }) => plane_cone(b, fb, sb, a, fa, sa),
        _ => {
            if coincident_surfaces(sa, sb) {
                return Ok(FacePairHit::Coincident);
            }
            if aabb_disjoint_faces(a, fa, b, fb) {
                return Ok(FacePairHit::Empty);
            }
            Err(KernelError::unsupported(format!(
                "unsupported analytic surface pair {:?} ∩ {:?}",
                surface_kind(sa),
                surface_kind(sb)
            ))
            .with_entities(vec![
                a.face(fa)
                    .map(|f| f.stable_id.0.clone())
                    .unwrap_or_default(),
                b.face(fb)
                    .map(|f| f.stable_id.0.clone())
                    .unwrap_or_default(),
            ]))
        }
    }
}

fn planar_nurbs_as_plane(s: &SurfaceRec) -> Option<SurfaceRec> {
    match s {
        SurfaceRec::Nurbs { .. } if s.is_planar() => Some(SurfaceRec::from_frame(s.frame())),
        _ => None,
    }
}

fn surface_kind(s: &SurfaceRec) -> &'static str {
    match s {
        SurfaceRec::Plane { .. } => "plane",
        SurfaceRec::Cylinder { .. } => "cylinder",
        SurfaceRec::Cone { .. } => "cone",
        SurfaceRec::Sphere { .. } => "sphere",
        SurfaceRec::Torus { .. } => "torus",
        SurfaceRec::Nurbs { .. } => "nurbs",
    }
}

fn coincident_surfaces(a: &SurfaceRec, b: &SurfaceRec) -> bool {
    match (a, b) {
        (SurfaceRec::Plane { .. }, SurfaceRec::Plane { .. }) => {
            let fa = a.frame();
            let fb = b.frame();
            parallel(fa.z_dir, fb.z_dir)
                && (fb.origin - fa.origin).dot(fa.z_dir).abs() <= MODEL_TOL_MM * 20.0
        }
        (SurfaceRec::Cylinder { radius: ra, .. }, SurfaceRec::Cylinder { radius: rb, .. }) => {
            let fa = a.frame();
            let fb = b.frame();
            parallel(fa.z_dir, fb.z_dir) && (ra - rb).abs() <= MODEL_TOL_MM * 20.0 && {
                let d = fb.origin - fa.origin;
                let radial = (d - fa.z_dir * d.dot(fa.z_dir)).length();
                radial <= MODEL_TOL_MM * 20.0
            }
        }
        _ => false,
    }
}

fn aabb_disjoint_faces(a: &Model, fa: FaceId, b: &Model, fb: FaceId) -> bool {
    let Some((amin, amax)) = face_aabb(a, fa) else {
        return false;
    };
    let Some((bmin, bmax)) = face_aabb(b, fb) else {
        return false;
    };
    let t = MODEL_TOL_MM * 20.0;
    amax.x < bmin.x - t
        || bmax.x < amin.x - t
        || amax.y < bmin.y - t
        || bmax.y < amin.y - t
        || amax.z < bmin.z - t
        || bmax.z < amin.z - t
}

fn face_aabb(model: &Model, face: FaceId) -> Option<(Point3, Point3)> {
    let f = model.face(face)?;
    let mut min = Point3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut max = Point3::new(f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for lid in &f.loops {
        let pts = walk_loop_tessellated(model, *lid, 0.5, 0.5).ok()?;
        for p in pts {
            min.x = min.x.min(p.x);
            min.y = min.y.min(p.y);
            min.z = min.z.min(p.z);
            max.x = max.x.max(p.x);
            max.y = max.y.max(p.y);
            max.z = max.z.max(p.z);
        }
    }
    Some((min, max))
}

fn plane_plane(
    a: &Model,
    fa: FaceId,
    sa: &SurfaceRec,
    b: &Model,
    fb: FaceId,
    sb: &SurfaceRec,
) -> Result<FacePairHit, KernelError> {
    let fa_f = sa.frame();
    let fb_f = sb.frame();
    if coincident_surfaces(sa, sb) {
        return Ok(FacePairHit::Coincident);
    }
    if parallel(fa_f.z_dir, fb_f.z_dir) {
        return Ok(FacePairHit::Empty);
    }
    let n1 = fa_f.z_dir;
    let n2 = fb_f.z_dir;
    let dir = n1.cross(n2);
    let dir = match dir.normalized() {
        Ok(d) => d,
        Err(_) => return Ok(FacePairHit::Empty),
    };
    // Point on both planes: solve n1·x = d1, n2·x = d2, pick max-component of dir.
    let d1 = fa_f.origin.to_vec().dot(n1);
    let d2 = fb_f.origin.to_vec().dot(n2);
    let n1n1 = n1.dot(n1);
    let n2n2 = n2.dot(n2);
    let n1n2 = n1.dot(n2);
    let det = n1n1 * n2n2 - n1n2 * n1n2;
    if det.abs() < ANGLE_TOL_RAD {
        return Ok(FacePairHit::Empty);
    }
    let c1 = (d1 * n2n2 - d2 * n1n2) / det;
    let c2 = (d2 * n1n1 - d1 * n1n2) / det;
    let p0 = Point3::new(
        c1 * n1.x + c2 * n2.x,
        c1 * n1.y + c2 * n2.y,
        c1 * n1.z + c2 * n2.z,
    );
    let ta = clip_line_to_face(a, fa, sa, p0, dir)?;
    let tb = clip_line_to_face(b, fb, sb, p0, dir)?;
    let mut curves = Vec::new();
    for (a0, a1) in overlap_intervals(&ta, &tb) {
        let pa = Point3::new(p0.x + dir.x * a0, p0.y + dir.y * a0, p0.z + dir.z * a0);
        let pb = Point3::new(p0.x + dir.x * a1, p0.y + dir.y * a1, p0.z + dir.z * a1);
        if pa.distance(pb) <= MODEL_TOL_MM {
            continue;
        }
        curves.push(IsectCurve {
            points: vec![pa, pb],
            closed: false,
            exact: CurveRec::line(pa, pb),
        });
    }
    if curves.is_empty() {
        Ok(FacePairHit::Empty)
    } else {
        Ok(FacePairHit::Cuts(curves))
    }
}

fn overlap_intervals(a: &[(f64, f64)], b: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    for &(a0, a1) in a {
        let (a0, a1) = if a0 < a1 { (a0, a1) } else { (a1, a0) };
        for &(b0, b1) in b {
            let (b0, b1) = if b0 < b1 { (b0, b1) } else { (b1, b0) };
            let lo = a0.max(b0);
            let hi = a1.min(b1);
            if hi - lo > MODEL_TOL_MM {
                out.push((lo, hi));
            }
        }
    }
    out
}

fn clip_line_to_face(
    model: &Model,
    face: FaceId,
    surf: &SurfaceRec,
    p0: Point3,
    dir: Vec3,
) -> Result<Vec<(f64, f64)>, KernelError> {
    let SurfaceRec::Plane { .. } = surf else {
        return Ok(Vec::new());
    };
    let frame = surf.frame();
    let p0_2 = frame.to_plane(p0);
    let p1_2 = frame.to_plane(Point3::new(p0.x + dir.x, p0.y + dir.y, p0.z + dir.z));
    let d2 = Point2::new(p1_2.x - p0_2.x, p1_2.y - p0_2.y);
    let (outer, holes) = face_loops_2d(model, face, frame)?;
    let mut ts = Vec::new();
    let hit_loop = |poly: &[Point2], ts: &mut Vec<f64>| {
        let n = poly.len();
        for i in 0..n {
            let a = poly[i];
            let b = poly[(i + 1) % n];
            let e = Point2::new(b.x - a.x, b.y - a.y);
            let den = d2.x * e.y - d2.y * e.x;
            if den.abs() < 1e-18 {
                continue;
            }
            let w = Point2::new(a.x - p0_2.x, a.y - p0_2.y);
            let t = (w.x * e.y - w.y * e.x) / den;
            let u = (w.x * d2.y - w.y * d2.x) / den;
            if (0.0..=1.0).contains(&u) {
                ts.push(t);
            }
        }
    };
    hit_loop(&outer, &mut ts);
    for h in &holes {
        hit_loop(h, &mut ts);
    }
    ts.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mut uniq = Vec::new();
    for t in ts {
        if uniq
            .last()
            .map(|q: &f64| (t - *q).abs() <= 1e-9)
            .unwrap_or(false)
        {
            continue;
        }
        uniq.push(t);
    }
    let mut ivals = Vec::new();
    for w in uniq.windows(2) {
        let mid = 0.5 * (w[0] + w[1]);
        let q = Point2::new(p0_2.x + d2.x * mid, p0_2.y + d2.y * mid);
        if point_in_polygon(q, &outer) && holes.iter().all(|h| !point_in_polygon(q, h)) {
            ivals.push((w[0], w[1]));
        }
    }
    Ok(ivals)
}

pub(crate) fn face_loops_2d(
    model: &Model,
    face: FaceId,
    frame: Frame,
) -> Result<(Vec<Point2>, Vec<Vec<Point2>>), KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    let mut outer = Vec::new();
    let mut holes = Vec::new();
    for lid in &f.loops {
        let loop_ = &model.loops[lid.0 as usize];
        let pts3 = walk_loop_tessellated(model, *lid, 0.15, 0.15)?;
        let pts2: Vec<_> = pts3.iter().map(|p| frame.to_plane(*p)).collect();
        match loop_.kind {
            crate::topo::LoopKind::Outer => outer = pts2,
            crate::topo::LoopKind::Inner => holes.push(pts2),
        }
    }
    Ok((outer, holes))
}

fn plane_cylinder(
    plane_model: &Model,
    plane_face: FaceId,
    plane: &SurfaceRec,
    cyl_model: &Model,
    cyl_face: FaceId,
    cyl: &SurfaceRec,
) -> Result<FacePairHit, KernelError> {
    let SurfaceRec::Cylinder { radius, .. } = cyl else {
        return Ok(FacePairHit::Empty);
    };
    let pf = plane.frame();
    let cf = cyl.frame();
    let n = pf.z_dir;
    let axis = cf.z_dir;
    let cos = n.dot(axis).abs();
    if cos <= ANGLE_TOL_RAD.sqrt() {
        // Axis ∥ plane: 0, 1, or 2 generators.
        let dist = (cf.origin - pf.origin).dot(n).abs();
        if dist > *radius + MODEL_TOL_MM * 20.0 {
            return Ok(FacePairHit::Empty);
        }
        let radial_dir = n; // from plane to... the axis offset in plane-normal
        let offset = (cf.origin - pf.origin).dot(n);
        let half = (*radius * *radius - offset * offset).max(0.0).sqrt();
        let in_plane = axis.cross(n);
        let in_plane = match in_plane.normalized() {
            Ok(v) => v,
            Err(_) => return Ok(FacePairHit::Empty),
        };
        let center_on_plane = Point3::new(
            cf.origin.x - n.x * offset,
            cf.origin.y - n.y * offset,
            cf.origin.z - n.z * offset,
        );
        let mut curves = Vec::new();
        let signs = if half <= MODEL_TOL_MM {
            vec![0.0]
        } else {
            vec![-half, half]
        };
        for s in signs {
            let p = Point3::new(
                center_on_plane.x + in_plane.x * s,
                center_on_plane.y + in_plane.y * s,
                center_on_plane.z + in_plane.z * s,
            );
            let iv = clip_generator_to_faces(
                plane_model,
                plane_face,
                plane,
                cyl_model,
                cyl_face,
                cyl,
                p,
                axis,
            )?;
            for (t0, t1) in iv {
                let a = Point3::new(p.x + axis.x * t0, p.y + axis.y * t0, p.z + axis.z * t0);
                let b = Point3::new(p.x + axis.x * t1, p.y + axis.y * t1, p.z + axis.z * t1);
                if a.distance(b) > MODEL_TOL_MM {
                    curves.push(IsectCurve {
                        points: vec![a, b],
                        closed: false,
                        exact: CurveRec::line(a, b),
                    });
                }
            }
        }
        let _ = radial_dir;
        return if curves.is_empty() {
            Ok(FacePairHit::Empty)
        } else {
            Ok(FacePairHit::Cuts(curves))
        };
    }

    // Ellipse (circle if axis ⟂ plane).
    let denom = n.dot(axis);
    if denom.abs() < ANGLE_TOL_RAD {
        return Ok(FacePairHit::Empty);
    }
    let t = (pf.origin - cf.origin).dot(n) / denom;
    let center = cf.origin + axis * t;
    let minor = *radius;
    let major = radius / cos;
    // Ellipse axes: minor is in-plane, ⟂ projection of axis; major is axis projected on plane.
    let axis_on_plane = axis - n * axis.dot(n);
    let major_dir = axis_on_plane
        .normalized()
        .or_else(|_| {
            let hint = if n.cross(Vec3::X).length() > 0.2 {
                Vec3::X
            } else {
                Vec3::Y
            };
            n.cross(hint).normalized()
        })
        .unwrap_or(Vec3::X);
    let minor_dir = n.cross(major_dir).normalized().unwrap_or(Vec3::Y);
    let ell_frame = Frame::from_origin_xy(center, major_dir, minor_dir).unwrap_or(Frame {
        origin: center,
        x_dir: major_dir,
        y_dir: minor_dir,
        z_dir: n,
    });
    let is_circle = (major - minor).abs() <= MODEL_TOL_MM * 20.0;
    let exact = if is_circle {
        CurveRec::circle(ell_frame, minor)
    } else {
        CurveRec::ellipse(ell_frame, major, minor)
    };
    let n_samp = crate::geom::curve_steps(major.max(minor), TAU, 0.15, 0.15).max(16);
    let mut pts = Vec::with_capacity(n_samp + 1);
    for i in 0..n_samp {
        let u = TAU * (i as f64) / (n_samp as f64);
        pts.push(exact.eval(u));
    }
    // Keep samples that lie on both faces.
    let mut keep = Vec::new();
    for p in &pts {
        let on_p = point_on_face(plane_model, plane_face, *p).unwrap_or(false);
        let on_c = point_on_face(cyl_model, cyl_face, *p).unwrap_or(false)
            || distance_to_surface(cyl, *p) <= MODEL_TOL_MM * 50.0;
        if on_p && on_c {
            keep.push(*p);
        }
    }
    if keep.len() < 3 {
        // Might be a partial arc: fall back to all samples that are on the plane face
        // and within the cylinder v-range.
        keep.clear();
        let (u0, u1, v0, v1) = cylinder_domain(cyl_model, cyl_face, cf)?;
        let _ = (u0, u1);
        for p in &pts {
            let v = (*p - cf.origin).dot(axis);
            if v < v0 - MODEL_TOL_MM * 20.0 || v > v1 + MODEL_TOL_MM * 20.0 {
                continue;
            }
            if point_on_face(plane_model, plane_face, *p).unwrap_or(false) {
                keep.push(*p);
            }
        }
    }
    if keep.len() < 3 {
        return Ok(FacePairHit::Empty);
    }
    let closed = keep.len() >= n_samp.saturating_sub(1);
    if closed {
        keep.push(keep[0]);
    }
    Ok(FacePairHit::Cuts(vec![IsectCurve {
        points: keep,
        closed,
        exact: Some(exact),
    }]))
}

fn clip_generator_to_faces(
    plane_model: &Model,
    plane_face: FaceId,
    plane: &SurfaceRec,
    cyl_model: &Model,
    cyl_face: FaceId,
    cyl: &SurfaceRec,
    p: Point3,
    axis: Vec3,
) -> Result<Vec<(f64, f64)>, KernelError> {
    let cf = cyl.frame();
    let (u0, u1, v0, v1) = cylinder_domain(cyl_model, cyl_face, cf)?;
    let _ = (u0, u1);
    let mut ts = vec![v0, v1];
    // Intersect with plane-face boundary in 3D by sampling.
    let pf = plane.frame();
    let (outer, holes) = face_loops_2d(plane_model, plane_face, pf)?;
    let p2 = pf.to_plane(p);
    let q2 = pf.to_plane(p + axis);
    let d2 = Point2::new(q2.x - p2.x, q2.y - p2.y);
    let hit = |poly: &[Point2], ts: &mut Vec<f64>| {
        let n = poly.len();
        for i in 0..n {
            let a = poly[i];
            let b = poly[(i + 1) % n];
            let e = Point2::new(b.x - a.x, b.y - a.y);
            let den = d2.x * e.y - d2.y * e.x;
            if den.abs() < 1e-18 {
                continue;
            }
            let w = Point2::new(a.x - p2.x, a.y - p2.y);
            let t = (w.x * e.y - w.y * e.x) / den;
            let u = (w.x * d2.y - w.y * d2.x) / den;
            if (0.0..=1.0).contains(&u) {
                ts.push(t);
            }
        }
    };
    hit(&outer, &mut ts);
    for h in &holes {
        hit(h, &mut ts);
    }
    ts.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mut uniq = Vec::new();
    for t in ts {
        if uniq
            .last()
            .map(|q: &f64| (t - *q).abs() <= MODEL_TOL_MM)
            .unwrap_or(false)
        {
            continue;
        }
        uniq.push(t);
    }
    let mut ivals = Vec::new();
    for w in uniq.windows(2) {
        let mid = 0.5 * (w[0] + w[1]);
        if mid < v0 - MODEL_TOL_MM || mid > v1 + MODEL_TOL_MM {
            continue;
        }
        let q = p + axis * mid;
        if point_on_face(plane_model, plane_face, q).unwrap_or(false) {
            ivals.push((w[0], w[1]));
        }
    }
    if ivals.is_empty() && v1 > v0 {
        let mid = 0.5 * (v0 + v1);
        let q = p + axis * mid;
        if point_on_face(plane_model, plane_face, q).unwrap_or(false) {
            ivals.push((v0, v1));
        }
    }
    let _ = plane;
    Ok(ivals)
}

fn cylinder_cylinder(
    a: &Model,
    fa: FaceId,
    sa: &SurfaceRec,
    b: &Model,
    fb: FaceId,
    sb: &SurfaceRec,
) -> Result<FacePairHit, KernelError> {
    if coincident_surfaces(sa, sb) {
        return Ok(FacePairHit::Coincident);
    }
    let SurfaceRec::Cylinder { radius: ra, .. } = sa else {
        return Ok(FacePairHit::Empty);
    };
    let SurfaceRec::Cylinder { radius: rb, .. } = sb else {
        return Ok(FacePairHit::Empty);
    };
    let fa_f = sa.frame();
    let fb_f = sb.frame();
    if parallel(fa_f.z_dir, fb_f.z_dir) {
        let d = fb_f.origin - fa_f.origin;
        let radial = (d - fa_f.z_dir * d.dot(fa_f.z_dir)).length();
        let sum = ra + rb;
        let dif = (ra - rb).abs();
        if radial > sum + MODEL_TOL_MM * 20.0 || radial + MODEL_TOL_MM * 20.0 < dif {
            return Ok(FacePairHit::Empty);
        }
        // Generators (lines) at the intersection of two circles in the XY of A.
        let dir = if radial > MODEL_TOL_MM {
            let v = d - fa_f.z_dir * d.dot(fa_f.z_dir);
            v.normalized().unwrap_or(fa_f.x_dir)
        } else {
            return Ok(FacePairHit::Empty);
        };
        let x = (ra * ra - rb * rb + radial * radial) / (2.0 * radial);
        let h2 = ra * ra - x * x;
        if h2 < -MODEL_TOL_MM {
            return Ok(FacePairHit::Empty);
        }
        let h = h2.max(0.0).sqrt();
        let perp = fa_f.z_dir.cross(dir).normalized().unwrap_or(fa_f.y_dir);
        let base = fa_f.origin + dir * x;
        let mut curves = Vec::new();
        let offs = if h <= MODEL_TOL_MM {
            vec![0.0]
        } else {
            vec![-h, h]
        };
        let (u0, u1, av0, av1) = cylinder_domain(a, fa, fa_f)?;
        let (_, _, bv0, bv1) = cylinder_domain(b, fb, fb_f)?;
        let _ = (u0, u1);
        let t0 = av0.max(bv0);
        let t1 = av1.min(bv1);
        if t1 - t0 <= MODEL_TOL_MM {
            return Ok(FacePairHit::Empty);
        }
        for s in offs {
            let p = base + perp * s;
            let pa = p + fa_f.z_dir * t0;
            let pb = p + fa_f.z_dir * t1;
            curves.push(IsectCurve {
                points: vec![pa, pb],
                closed: false,
                exact: CurveRec::line(pa, pb),
            });
        }
        return Ok(FacePairHit::Cuts(curves));
    }

    // Equal-radius axes intersecting: two ellipses in the bisector planes.
    if (ra - rb).abs() > MODEL_TOL_MM * 20.0 {
        return Err(KernelError::unsupported(
            "cylinder–cylinder intersection of unequal radii with non-parallel axes is not analytic in Phase 3",
        )
        .with_entities(vec![
            a.face(fa)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
            b.face(fb)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
        ]));
    }
    // Closest points on the two axes.
    let p1 = fa_f.origin;
    let d1 = fa_f.z_dir;
    let p2 = fb_f.origin;
    let d2 = fb_f.z_dir;
    let w0 = p1 - p2;
    let a11 = d1.dot(d1);
    let b11 = d1.dot(d2);
    let c11 = d2.dot(d2);
    let d11 = d1.dot(w0);
    let e11 = d2.dot(w0);
    let den = a11 * c11 - b11 * b11;
    if den.abs() < ANGLE_TOL_RAD {
        return Err(KernelError::unsupported(
            "cylinder–cylinder skew axes are not an analytic pair in Phase 3",
        )
        .with_entities(vec![
            a.face(fa)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
            b.face(fb)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
        ]));
    }
    let t = (b11 * e11 - c11 * d11) / den;
    let s = (a11 * e11 - b11 * d11) / den;
    let q1 = p1 + d1 * t;
    let q2 = p2 + d2 * s;
    if q1.distance(q2) > MODEL_TOL_MM * 20.0 {
        return Err(KernelError::unsupported(
            "cylinder–cylinder skew (non-intersecting) axes are not an analytic pair in Phase 3",
        )
        .with_entities(vec![
            a.face(fa)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
            b.face(fb)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
        ]));
    }
    let mid = q1.midpoint(q2);
    let bis1 = (d1 + d2).normalized().unwrap_or(d1);
    let bis2 = (d1 - d2).normalized().unwrap_or(d2);
    let mut curves = Vec::new();
    for bis in [bis1, bis2] {
        let n = bis;
        // Plane through mid with normal bis: cylinder ∩ plane is an ellipse.
        let dummy_plane = SurfaceRec::from_frame(
            Frame::from_origin_xy(
                mid,
                if n.cross(Vec3::X).length() > 0.2 {
                    Vec3::X
                } else {
                    Vec3::Y
                },
                n.cross(if n.cross(Vec3::X).length() > 0.2 {
                    Vec3::X
                } else {
                    Vec3::Y
                }),
            )
            .unwrap_or(fa_f),
        );
        // Reuse plane-cylinder on an unbounded plane, then clip to both cylinder faces.
        let pf = dummy_plane.frame();
        let cos = n.dot(d1).abs();
        if cos < ANGLE_TOL_RAD {
            continue;
        }
        let tt = (pf.origin - fa_f.origin).dot(n) / n.dot(d1);
        let center = fa_f.origin + d1 * tt;
        let major = ra / cos.max(1e-9);
        let minor = *ra;
        let axis_on_plane = d1 - n * d1.dot(n);
        let major_dir = axis_on_plane.normalized().unwrap_or(fa_f.x_dir);
        let minor_dir = n.cross(major_dir).normalized().unwrap_or(fa_f.y_dir);
        let ell_frame = Frame::from_origin_xy(center, major_dir, minor_dir).unwrap_or(pf);
        let is_circle = (major - minor).abs() <= MODEL_TOL_MM * 20.0
            && (d1.dot(d2).abs() < 1e-3 || (PI / 2.0 - d1.dot(d2).abs().acos()).abs() < 1e-3);
        let exact = if is_circle || (major - minor).abs() <= 1e-6 * major.max(1.0) {
            if (d1.dot(d2)).abs() < 1e-6 {
                CurveRec::circle(ell_frame, minor)
            } else {
                CurveRec::ellipse(ell_frame, major, minor)
            }
        } else {
            CurveRec::ellipse(ell_frame, major, minor)
        };
        let n_samp = crate::geom::curve_steps(major.max(minor), TAU, 0.15, 0.15).max(16);
        let mut pts = Vec::new();
        for i in 0..=n_samp {
            let u = TAU * (i as f64) / (n_samp as f64);
            let p = exact.eval(u);
            if distance_to_surface(sa, p) <= MODEL_TOL_MM * 50.0
                && distance_to_surface(sb, p) <= MODEL_TOL_MM * 50.0
            {
                pts.push(p);
            }
        }
        if pts.len() >= 3 {
            curves.push(IsectCurve {
                points: pts,
                closed: true,
                exact: Some(exact),
            });
        }
    }
    if curves.is_empty() {
        Ok(FacePairHit::Empty)
    } else {
        Ok(FacePairHit::Cuts(curves))
    }
}

fn plane_sphere(
    plane_model: &Model,
    plane_face: FaceId,
    plane: &SurfaceRec,
    sph_model: &Model,
    sph_face: FaceId,
    sph: &SurfaceRec,
) -> Result<FacePairHit, KernelError> {
    let SurfaceRec::Sphere { center, radius, .. } = sph else {
        return Ok(FacePairHit::Empty);
    };
    let _ = (sph_model, sph_face);
    let c = Point3::new(center[0], center[1], center[2]);
    let pf = plane.frame();
    let dist = (c - pf.origin).dot(pf.z_dir);
    if dist.abs() > *radius + MODEL_TOL_MM * 20.0 {
        return Ok(FacePairHit::Empty);
    }
    let rr = (radius * radius - dist * dist).max(0.0).sqrt();
    if rr <= MODEL_TOL_MM {
        return Ok(FacePairHit::Empty);
    }
    let cen = Point3::new(
        c.x - pf.z_dir.x * dist,
        c.y - pf.z_dir.y * dist,
        c.z - pf.z_dir.z * dist,
    );
    let exact = CurveRec::circle(
        Frame {
            origin: cen,
            x_dir: pf.x_dir,
            y_dir: pf.y_dir,
            z_dir: pf.z_dir,
        },
        rr,
    );
    let n_samp = crate::geom::curve_steps(rr, TAU, 0.15, 0.15).max(12);
    let mut pts = Vec::new();
    for i in 0..n_samp {
        let u = TAU * (i as f64) / (n_samp as f64);
        let p = exact.eval(u);
        if point_on_face(plane_model, plane_face, p).unwrap_or(false) {
            pts.push(p);
        }
    }
    if pts.len() < 3 {
        return Ok(FacePairHit::Empty);
    }
    let closed = pts.len() >= n_samp.saturating_sub(1);
    if closed {
        pts.push(pts[0]);
    }
    Ok(FacePairHit::Cuts(vec![IsectCurve {
        points: pts,
        closed,
        exact: Some(exact),
    }]))
}

fn plane_cone(
    plane_model: &Model,
    plane_face: FaceId,
    plane: &SurfaceRec,
    cone_model: &Model,
    cone_face: FaceId,
    cone: &SurfaceRec,
) -> Result<FacePairHit, KernelError> {
    // Phase 3: only the perpendicular/circle case (axis ⟂ plane).
    let SurfaceRec::Cone {
        radius, semi_angle, ..
    } = cone
    else {
        return Ok(FacePairHit::Empty);
    };
    let pf = plane.frame();
    let cf = cone.frame();
    if !parallel(pf.z_dir, cf.z_dir) {
        return Err(KernelError::unsupported(
            "plane–cone intersection is only analytic when the axis is perpendicular to the plane",
        )
        .with_entities(vec![
            plane_model
                .face(plane_face)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
            cone_model
                .face(cone_face)
                .map(|f| f.stable_id.0.clone())
                .unwrap_or_default(),
        ]));
    }
    let t = (pf.origin - cf.origin).dot(cf.z_dir);
    let r = radius + t * semi_angle.tan();
    if r <= MODEL_TOL_MM {
        return Ok(FacePairHit::Empty);
    }
    let center = cf.origin + cf.z_dir * t;
    let exact = CurveRec::circle(
        Frame {
            origin: center,
            x_dir: pf.x_dir,
            y_dir: pf.y_dir,
            z_dir: pf.z_dir,
        },
        r,
    );
    let n_samp = crate::geom::curve_steps(r, TAU, 0.15, 0.15).max(12);
    let mut pts = Vec::new();
    for i in 0..n_samp {
        let u = TAU * (i as f64) / (n_samp as f64);
        let p = exact.eval(u);
        if point_on_face(plane_model, plane_face, p).unwrap_or(false) {
            pts.push(p);
        }
    }
    if pts.len() < 3 {
        return Ok(FacePairHit::Empty);
    }
    Ok(FacePairHit::Cuts(vec![IsectCurve {
        points: pts,
        closed: true,
        exact: Some(exact),
    }]))
}

/// Project a 3D intersection curve into a face's 2D parameter domain.
pub fn curve_to_face_cut(
    model: &Model,
    face: FaceId,
    curve: &IsectCurve,
) -> Result<Option<FaceCut>, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    let frame = rec.frame();
    let mut pts2 = Vec::new();
    let mut pts3 = Vec::new();
    for p in &curve.points {
        match rec {
            SurfaceRec::Plane { .. } => {
                if distance_to_surface(rec, *p) > MODEL_TOL_MM * 50.0 {
                    continue;
                }
                pts2.push(frame.to_plane(*p));
                pts3.push(*p);
            }
            SurfaceRec::Cylinder { .. } => {
                if distance_to_surface(rec, *p) > MODEL_TOL_MM * 50.0 {
                    continue;
                }
                let q = *p - frame.origin;
                let v = q.dot(frame.z_dir);
                let radial = q - frame.z_dir * v;
                let mut u = (radial.dot(frame.y_dir)).atan2(radial.dot(frame.x_dir));
                if u < 0.0 {
                    u += TAU;
                }
                if let Some(prev) = pts2.last() {
                    while u - prev.x > PI {
                        u -= TAU;
                    }
                    while prev.x - u > PI {
                        u += TAU;
                    }
                }
                pts2.push(Point2::new(u, v));
                pts3.push(*p);
            }
            _ => {
                pts2.push(frame.to_plane(*p));
                pts3.push(*p);
            }
        }
    }
    if pts2.len() < 2 {
        return Ok(None);
    }
    Ok(Some(FaceCut {
        points3: pts3,
        cut2: Cut2 {
            points: pts2,
            closed: curve.closed,
        },
        exact: curve.exact.clone(),
    }))
}
