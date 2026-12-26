//! Point-in-solid classification: Inside / Outside / On.

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::SurfaceRec;
use crate::math::MODEL_TOL_MM;
use crate::ops::mass::{face_triangles, walk_loop_tessellated};
use crate::ops::poly2::point_in_polygon;
use crate::topo::{BodyKind, FaceId, Model};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SolidClass {
    In,
    Out,
    On,
}

pub fn classify_point(model: &Model, p: Point3) -> Result<SolidClass, KernelError> {
    if !p.is_finite() {
        return Err(KernelError::invalid_input("non-finite query point"));
    }
    if on_any_face(model, p)? {
        return Ok(SolidClass::On);
    }
    let has_solid =
        model.bodies.iter().any(|b| {
            matches!(b.kind, BodyKind::Solid | BodyKind::Compound) && !b.solids.is_empty()
        }) || !model.solids.is_empty();
    if !has_solid {
        return Ok(SolidClass::Out);
    }
    // Ray along +X with a slight Y/Z tilt so we miss axis-aligned edges.
    let dir = Vec3::new(1.0, 0.002_147, 0.001_361);
    let hits = count_ray_hits(model, p, dir)?;
    Ok(if hits % 2 == 1 {
        SolidClass::In
    } else {
        SolidClass::Out
    })
}

fn on_any_face(model: &Model, p: Point3) -> Result<bool, KernelError> {
    for i in 0..model.faces.len() {
        if point_on_face(model, FaceId(i as u32), p)? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn point_on_face(model: &Model, face: FaceId, p: Point3) -> Result<bool, KernelError> {
    let rec = match model.surface_rec(face) {
        Some(s) => s,
        None => return Ok(false),
    };
    if distance_to_surface(rec, p) > MODEL_TOL_MM * 20.0 {
        return Ok(false);
    }
    point_in_face_domain(model, face, p)
}

pub fn distance_to_surface(rec: &SurfaceRec, p: Point3) -> f64 {
    match rec {
        SurfaceRec::Plane { .. } => {
            let f = rec.frame();
            (p - f.origin).dot(f.z_dir).abs()
        }
        SurfaceRec::Cylinder { radius, .. } => {
            let f = rec.frame();
            let q = p - f.origin;
            let v = q.dot(f.z_dir);
            let radial = (q - f.z_dir * v).length();
            (radial - *radius).abs()
        }
        SurfaceRec::Cone {
            radius, semi_angle, ..
        } => {
            let f = rec.frame();
            let q = p - f.origin;
            let v = q.dot(f.z_dir);
            let r_at = radius + v * semi_angle.tan();
            let radial = (q - f.z_dir * v).length();
            (radial - r_at).abs()
        }
        SurfaceRec::Sphere { center, radius, .. } => {
            let c = Point3::new(center[0], center[1], center[2]);
            ((p - c).length() - *radius).abs()
        }
        SurfaceRec::Torus {
            major_radius,
            minor_radius,
            ..
        } => {
            let f = rec.frame();
            let q = p - f.origin;
            let z = q.dot(f.z_dir);
            let rho = (q - f.z_dir * z).length();
            let d = ((rho - *major_radius).hypot(z) - *minor_radius).abs();
            d
        }
        SurfaceRec::Nurbs { .. } => rec
            .as_nurbs()
            .map(|s| {
                let (u0, u1) = s.domain_u();
                let (v0, v1) = s.domain_v();
                let mut best = f64::INFINITY;
                for i in 0..=8 {
                    for j in 0..=8 {
                        let u = u0 + (u1 - u0) * (i as f64 / 8.0);
                        let v = v0 + (v1 - v0) * (j as f64 / 8.0);
                        best = best.min(s.eval(u, v).distance(p));
                    }
                }
                best
            })
            .unwrap_or(f64::INFINITY),
    }
}

fn point_in_face_domain(model: &Model, face: FaceId, p: Point3) -> Result<bool, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    match rec {
        SurfaceRec::Plane { .. } => {
            let frame = rec.frame();
            let uv = frame.to_plane(p);
            let f = model.face(face).unwrap();
            let mut outer = Vec::new();
            let mut holes = Vec::new();
            for lid in &f.loops {
                let loop_ = &model.loops[lid.0 as usize];
                let pts3 = walk_loop_tessellated(model, *lid, 0.2, 0.2)?;
                let pts2: Vec<_> = pts3.iter().map(|q| frame.to_plane(*q)).collect();
                match loop_.kind {
                    crate::topo::LoopKind::Outer => outer = pts2,
                    crate::topo::LoopKind::Inner => holes.push(pts2),
                }
            }
            if outer.len() < 3 {
                return Ok(false);
            }
            if !point_in_polygon(uv, &outer) {
                // Boundary counts as on-face.
                return Ok(on_poly_boundary(uv, &outer));
            }
            for h in &holes {
                if point_in_polygon(uv, h) && !on_poly_boundary(uv, h) {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        SurfaceRec::Cylinder { radius, .. } => {
            let frame = rec.frame();
            let q = p - frame.origin;
            let v = q.dot(frame.z_dir);
            let (u0, u1, v0, v1) = crate::ops::mass::cylinder_domain(model, face, frame)?;
            let _ = radius;
            Ok(
                v >= v0 - MODEL_TOL_MM * 20.0 && v <= v1 + MODEL_TOL_MM * 20.0 && {
                    let _ = (u0, u1);
                    true
                },
            )
        }
        _ => {
            // Conservative: if close to the surface of a bounded analytic face,
            // treat as on-face. Classification then uses ray-cast for In/Out.
            Ok(true)
        }
    }
}

fn on_poly_boundary(p: cad_geom_curves::Point2, poly: &[cad_geom_curves::Point2]) -> bool {
    let n = poly.len();
    for i in 0..n {
        if crate::math::predicates::point_on_segment_2(
            poly[i],
            poly[(i + 1) % n],
            p,
            MODEL_TOL_MM * 20.0,
        ) {
            return true;
        }
    }
    false
}

fn count_ray_hits(model: &Model, orig: Point3, dir: Vec3) -> Result<usize, KernelError> {
    let mut hits = 0usize;
    for i in 0..model.faces.len() {
        let tris = match face_triangles(model, FaceId(i as u32)) {
            Ok(t) => t,
            Err(_) => continue,
        };
        for [a, b, c] in tris {
            if let Some(t) = ray_triangle(orig, dir, a, b, c) {
                if t > 1e-8 {
                    hits += 1;
                }
            }
        }
    }
    Ok(hits)
}

/// Möller–Trumbore. Returns ray parameter `t` if the hit is inside the triangle.
fn ray_triangle(orig: Point3, dir: Vec3, v0: Point3, v1: Point3, v2: Point3) -> Option<f64> {
    const EPS: f64 = 1e-12;
    let e1 = v1 - v0;
    let e2 = v2 - v0;
    let pvec = dir.cross(e2);
    let det = e1.dot(pvec);
    if det.abs() < EPS {
        return None;
    }
    let inv = 1.0 / det;
    let tvec = orig - v0;
    let u = tvec.dot(pvec) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let qvec = tvec.cross(e1);
    let v = dir.dot(qvec) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = e2.dot(qvec) * inv;
    if t > EPS {
        Some(t)
    } else {
        None
    }
}

pub fn face_outward_normal(model: &Model, face: FaceId, at: Point3) -> Result<Vec3, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    let reversed = model.face(face).map(|f| f.reversed).unwrap_or(false);
    let surf = rec.as_surface();
    // Evaluate at a representative UV. For planes, normal is constant.
    let n = match rec {
        SurfaceRec::Plane { .. } => rec.frame().z_dir,
        SurfaceRec::Cylinder { radius, .. } => {
            let f = rec.frame();
            let q = at - f.origin;
            let radial = q - f.z_dir * q.dot(f.z_dir);
            radial.normalized().unwrap_or(surf.normal(0.0, 0.0))
                * if *radius > 0.0 { 1.0 } else { 1.0 }
        }
        _ => {
            let f = rec.frame();
            let uv = f.to_plane(at);
            surf.normal(uv.x, uv.y)
        }
    };
    let n = n.normalized().unwrap_or(n);
    Ok(if reversed { -n } else { n })
}

pub fn face_sample_point(model: &Model, face: FaceId) -> Result<Point3, KernelError> {
    let tris = face_triangles(model, face)?;
    if let Some([a, b, c]) = tris.first() {
        let g = Point3::new(
            (a.x + b.x + c.x) / 3.0,
            (a.y + b.y + c.y) / 3.0,
            (a.z + b.z + c.z) / 3.0,
        );
        return Ok(g);
    }
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    for lid in &f.loops {
        let pts = walk_loop_tessellated(model, *lid, 0.5, 0.5)?;
        if let Some(p) = pts.first() {
            return Ok(*p);
        }
    }
    Err(KernelError::degenerate("face has no sample point"))
}

/// Classify a face piece of `self_model` against `other` by a neighborhood
/// of `at` along `outward`. Sampling the surface point alone is not enough:
/// intersection-curve vertices lie on the other body and would always be `On`.
pub fn classify_face_at(
    other: &Model,
    at: Point3,
    outward: Vec3,
) -> Result<SolidClass, KernelError> {
    let n = outward.normalized().unwrap_or(outward);
    let eps = MODEL_TOL_MM * 200.0;
    let interior = Point3::new(at.x - n.x * eps, at.y - n.y * eps, at.z - n.z * eps);
    let exterior = Point3::new(at.x + n.x * eps, at.y + n.y * eps, at.z + n.z * eps);
    let ci = classify_point(other, interior)?;
    let ce = classify_point(other, exterior)?;
    Ok(match (ci, ce) {
        (SolidClass::In, SolidClass::Out) | (SolidClass::Out, SolidClass::In) => SolidClass::On,
        (SolidClass::In, _) | (_, SolidClass::In) => SolidClass::In,
        (SolidClass::On, SolidClass::On) => SolidClass::On,
        _ => SolidClass::Out,
    })
}

pub fn same_normal(a: Vec3, b: Vec3) -> bool {
    a.dot(b) > 0.9
}

/// Interior-point test used by property tests (On counts as not strictly in).
pub fn strictly_inside(model: &Model, p: Point3) -> bool {
    matches!(classify_point(model, p), Ok(SolidClass::In))
}
