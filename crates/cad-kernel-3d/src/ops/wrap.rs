//! Phase 7b: wrap a planar curve onto a surface, and unwrap/develop a face.

use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

use cad_geom_curves::{
    tessellate_curve2, Curve2, Frame, NurbsCurve3, NurbsSurface, Point2, Point3,
};

use crate::api::KernelError;
use crate::geom::{Curve2Dto, CurveProfileDto, CurveRec, FrameDto, ProfileSegmentDto, SurfaceRec};
use crate::math::MODEL_TOL_MM;
use crate::ops::builder::ModelBuilder;
use crate::ops::mass::{cylinder_domain, face_loop_points};
use crate::ops::poly2::signed_area;
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{FaceId, Model};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WrapCurveInput {
    pub model: Model,
    pub face_id: String,
    #[serde(default)]
    pub curve: Option<Curve2Dto>,
    /// Optional polyline in the curve plane (millimetres). Used when `curve` is
    /// omitted.
    #[serde(default)]
    pub points: Option<Vec<[f64; 2]>>,
    #[serde(default)]
    pub range: Option<[f64; 2]>,
    #[serde(default)]
    pub frame: Option<FrameDto>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct UnwrapFaceInput {
    pub model: Model,
    pub face_id: String,
    #[serde(default)]
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct UnwrapResult {
    pub model: Model,
    pub profile: CurveProfileDto,
    pub source_area: f64,
    pub unwrapped_area: f64,
}

fn curve_err(e: cad_geom_curves::CurveError) -> KernelError {
    KernelError::degenerate(e.to_string())
}

/// Wrap a 2D planar curve onto a cylindrical, conical, or NURBS face using
/// arc-length / parametric mapping. Returns a 3D NURBS curve on the surface.
pub fn wrap_curve_to_surface(
    model: &Model,
    face_id: &str,
    curve: Option<&Curve2Dto>,
    points: Option<&[[f64; 2]]>,
    range: Option<(f64, f64)>,
    frame: Option<Frame>,
) -> Result<CurveRec, KernelError> {
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let rec = model.surface_rec(fid).cloned().ok_or_else(|| {
        KernelError::unsupported("face has no surface").with_entities(vec![face_id.into()])
    })?;
    let samples = planar_samples(curve, points, range)?;
    if samples.len() < 2 {
        return Err(KernelError::invalid_input(
            "wrap_curve_to_surface needs at least two sample points",
        ));
    }
    let _ = frame;
    let mut pts3 = Vec::with_capacity(samples.len());
    for p in &samples {
        pts3.push(map_to_surface(&rec, *p, fid, model)?);
    }
    pts3.dedup_by(|a, b| a.distance(*b) <= MODEL_TOL_MM * 10.0);
    if pts3.len() < 2 {
        return Err(
            KernelError::unsupported("wrap_curve_to_surface collapsed to a point")
                .with_entities(vec![face_id.into()]),
        );
    }
    let n = NurbsCurve3::interpolate(&pts3).map_err(|_| {
        KernelError::unsupported(
            "wrap_curve_to_surface could not fit a NURBS through the mapped samples",
        )
        .with_entities(vec![face_id.into()])
    })?;
    Ok(CurveRec::nurbs(&n))
}

fn planar_samples(
    curve: Option<&Curve2Dto>,
    points: Option<&[[f64; 2]]>,
    range: Option<(f64, f64)>,
) -> Result<Vec<Point2>, KernelError> {
    if let Some(pts) = points {
        if pts.len() >= 2 {
            return Ok(pts.iter().map(|p| Point2::new(p[0], p[1])).collect());
        }
    }
    let dto = curve.ok_or_else(|| {
        KernelError::invalid_input("wrap_curve_to_surface requires a curve or points")
    })?;
    let c = dto.to_curve2().map_err(curve_err)?;
    let rng = range.or_else(|| match &c {
        Curve2::Line(_) => Some((0.0, 1.0)),
        _ => None,
    });
    let poly = tessellate_curve2(&c, 0.2, rng).map_err(curve_err)?;
    Ok(poly.points)
}

fn map_to_surface(
    rec: &SurfaceRec,
    p: Point2,
    fid: FaceId,
    model: &Model,
) -> Result<Point3, KernelError> {
    match rec {
        SurfaceRec::Cylinder { radius, .. } => {
            let theta = p.x / radius.max(MODEL_TOL_MM);
            Ok(rec.as_surface().eval(theta, p.y))
        }
        SurfaceRec::Cone {
            radius, semi_angle, ..
        } => {
            let r0 = radius.max(MODEL_TOL_MM);
            let theta = p.x / r0;
            let v = p.y;
            let _ = semi_angle;
            Ok(rec.as_surface().eval(theta, v))
        }
        SurfaceRec::Nurbs { .. } => {
            let s = rec
                .as_nurbs()
                .ok_or_else(|| KernelError::unsupported("invalid NURBS face for wrap"))?;
            let (u0, u1) = s.domain_u();
            let (v0, v1) = s.domain_v();
            let lu = iso_length(&s.iso_v(v0).map_err(curve_err)?, 24).max(MODEL_TOL_MM);
            let lv = iso_length(&s.iso_u(u0).map_err(curve_err)?, 24).max(MODEL_TOL_MM);
            let u = u0 + (u1 - u0) * (p.x / lu);
            let v = v0 + (v1 - v0) * (p.y / lv);
            Ok(s.eval(u, v))
        }
        SurfaceRec::Plane { .. } => {
            let f = rec.frame();
            Ok(f.to_world(p))
        }
        _ => Err(KernelError::unsupported(
            "wrap_curve_to_surface supports cylindrical, conical, planar, and NURBS faces",
        )
        .with_entities(vec![model.faces[fid.0 as usize].stable_id.0.clone()])),
    }
}

fn iso_length(c: &NurbsCurve3, n: usize) -> f64 {
    let (t0, t1) = c.param_range();
    let mut acc = 0.0;
    let mut prev = c.eval(t0);
    for i in 1..=n {
        let t = t0 + (t1 - t0) * (i as f64 / n as f64);
        let q = c.eval(t);
        acc += prev.distance(q);
        prev = q;
    }
    acc
}

/// Develop a planar, cylindrical, conical, or developable ruled face into a
/// 2D planar sheet. Non-developable (doubly-curved) faces return structured
/// `Unsupported`.
pub fn unwrap_face(
    model: &Model,
    face_id: &str,
    feature_id: &str,
) -> Result<UnwrapResult, KernelError> {
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let rec = model.surface_rec(fid).cloned().ok_or_else(|| {
        KernelError::unsupported("face has no surface").with_entities(vec![face_id.into()])
    })?;
    let source_area = crate::ops::mass::mass_properties(model)
        .map(|m| {
            // Face area is not isolated; compute from this face only.
            face_area(model, fid).unwrap_or(m.surface_area)
        })
        .unwrap_or(0.0);
    let feat = if feature_id.is_empty() {
        "unwrap"
    } else {
        feature_id
    };
    match rec {
        SurfaceRec::Plane { .. } => unwrap_planar(model, fid, &rec, source_area, feat),
        SurfaceRec::Cylinder { radius, .. } => {
            unwrap_cylinder(model, fid, rec.frame(), radius, source_area, feat)
        }
        SurfaceRec::Cone {
            radius, semi_angle, ..
        } => unwrap_cone(
            model,
            fid,
            rec.frame(),
            radius,
            semi_angle,
            source_area,
            feat,
        ),
        SurfaceRec::Nurbs { .. } => {
            let s = rec.as_nurbs().ok_or_else(|| {
                KernelError::unsupported("invalid NURBS face").with_entities(vec![face_id.into()])
            })?;
            if s.is_planar(1e-5) {
                unwrap_planar(model, fid, &rec, source_area, feat)
            } else if is_developable_nurbs(&s) {
                unwrap_ruled_nurbs(model, fid, &s, source_area, feat)
            } else {
                Err(KernelError::unsupported(
                    "unwrap_face of a non-developable (doubly-curved) surface is not possible",
                )
                .with_entities(vec![face_id.into()]))
            }
        }
        SurfaceRec::Sphere { .. } | SurfaceRec::Torus { .. } => Err(KernelError::unsupported(
            "unwrap_face of a non-developable (doubly-curved) surface is not possible",
        )
        .with_entities(vec![face_id.into()])),
    }
}

fn face_area(model: &Model, face: FaceId) -> Result<f64, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    match rec {
        SurfaceRec::Plane { .. } => {
            let frame = rec.frame();
            let (outer, holes) = face_loop_points(model, face)?;
            let o2: Vec<Point2> = outer.iter().map(|p| frame.to_plane(*p)).collect();
            let mut a = signed_area(&o2).abs();
            for h in holes {
                let h2: Vec<Point2> = h.iter().map(|p| frame.to_plane(*p)).collect();
                a -= signed_area(&h2).abs();
            }
            Ok(a)
        }
        SurfaceRec::Nurbs { .. } if rec.is_planar() => {
            let frame = rec.frame();
            let (outer, holes) = face_loop_points(model, face)?;
            let o2: Vec<Point2> = outer.iter().map(|p| frame.to_plane(*p)).collect();
            let mut a = signed_area(&o2).abs();
            for h in holes {
                let h2: Vec<Point2> = h.iter().map(|p| frame.to_plane(*p)).collect();
                a -= signed_area(&h2).abs();
            }
            Ok(a)
        }
        SurfaceRec::Cylinder { radius, .. } => {
            let (u0, u1, v0, v1) = cylinder_domain(model, face, rec.frame())?;
            Ok(radius * (u1 - u0).abs() * (v1 - v0).abs())
        }
        SurfaceRec::Cone {
            radius, semi_angle, ..
        } => {
            let (u0, u1, v0, v1) = cylinder_domain(model, face, rec.frame())?;
            // Area of a conical frustum strip: π (r1+r0) L but here Δu/2π of that.
            let r0 = radius + v0 * semi_angle.tan();
            let r1 = radius + v1 * semi_angle.tan();
            let slant = (v1 - v0).abs() / semi_angle.cos().abs().max(1e-12);
            Ok(0.5 * (r0.abs() + r1.abs()) * slant * (u1 - u0).abs())
        }
        SurfaceRec::Nurbs { .. } => {
            let s = rec
                .as_nurbs()
                .ok_or_else(|| KernelError::degenerate("nurbs"))?;
            let tris = s.tessellate(0.2, 0.2);
            Ok(tris
                .iter()
                .map(|[a, b, c]| 0.5 * (*b - *a).cross(*c - *a).length())
                .sum())
        }
        SurfaceRec::Sphere { radius, .. } => Ok(4.0 * PI * radius * radius),
        SurfaceRec::Torus {
            major_radius,
            minor_radius,
            ..
        } => Ok(4.0 * PI * PI * major_radius * minor_radius),
    }
}

/// Gaussian curvature samples. Developable iff |K| ≈ 0 everywhere.
pub fn is_developable_nurbs(s: &NurbsSurface) -> bool {
    let (u0, u1) = s.domain_u();
    let (v0, v1) = s.domain_v();
    let mut max_k = 0.0_f64;
    for i in 0..=8 {
        for j in 0..=8 {
            let u = u0 + (u1 - u0) * (i as f64 / 8.0);
            let v = v0 + (v1 - v0) * (j as f64 / 8.0);
            let d = s.eval_ders(u, v, 2);
            let n = s.normal(u, v);
            let e = d.du.dot(d.du);
            let f = d.du.dot(d.dv);
            let g = d.dv.dot(d.dv);
            let l = d.duu.dot(n);
            let m = d.duv.dot(n);
            let nn = d.dvv.dot(n);
            let denom = e * g - f * f;
            if denom.abs() <= 1e-18 {
                continue;
            }
            let k = (l * nn - m * m) / denom;
            max_k = max_k.max(k.abs());
        }
    }
    // Plane / cylinder / cone sit well below 1e-4 mm⁻²; a hyperbolic
    // paraboloid of millimetre span is ~0.01+.
    max_k < 1e-4
}

fn unwrap_planar(
    model: &Model,
    fid: FaceId,
    rec: &SurfaceRec,
    source_area: f64,
    feature_id: &str,
) -> Result<UnwrapResult, KernelError> {
    let frame = rec.frame();
    let (outer, holes) = face_loop_points(model, fid)?;
    let o2: Vec<Point2> = outer.iter().map(|p| frame.to_plane(*p)).collect();
    let h2: Vec<Vec<Point2>> = holes
        .iter()
        .map(|h| h.iter().map(|p| frame.to_plane(*p)).collect())
        .collect();
    let area = {
        let mut a = signed_area(&o2).abs();
        for h in &h2 {
            a -= signed_area(h).abs();
        }
        a
    };
    let sheet = planar_sheet(&o2, &h2, feature_id)?;
    Ok(UnwrapResult {
        model: sheet,
        profile: profile_from_loops(&o2, &h2, Frame::world_xy()),
        source_area,
        unwrapped_area: area,
    })
}

fn unwrap_cylinder(
    model: &Model,
    fid: FaceId,
    frame: Frame,
    radius: f64,
    source_area: f64,
    feature_id: &str,
) -> Result<UnwrapResult, KernelError> {
    let (u0, u1, v0, v1) = cylinder_domain(model, fid, frame)?;
    let w = radius * (u1 - u0).abs();
    let h = (v1 - v0).abs();
    let pts = vec![
        Point2::new(0.0, 0.0),
        Point2::new(w, 0.0),
        Point2::new(w, h),
        Point2::new(0.0, h),
    ];
    let area = w * h;
    let sheet = planar_sheet(&pts, &[], feature_id)?;
    Ok(UnwrapResult {
        model: sheet,
        profile: profile_from_loops(&pts, &[], Frame::world_xy()),
        source_area,
        unwrapped_area: area,
    })
}

fn unwrap_cone(
    model: &Model,
    fid: FaceId,
    frame: Frame,
    radius: f64,
    semi_angle: f64,
    source_area: f64,
    feature_id: &str,
) -> Result<UnwrapResult, KernelError> {
    let (u0, u1, v0, v1) = cylinder_domain(model, fid, frame)?;
    let sa = semi_angle;
    if sa.abs() < 1e-8 {
        return unwrap_cylinder(model, fid, frame, radius, source_area, feature_id);
    }
    let r0 = (radius + v0 * sa.tan()).abs().max(MODEL_TOL_MM);
    let r1 = (radius + v1 * sa.tan()).abs().max(MODEL_TOL_MM);
    let rho0 = r0 / sa.sin().abs().max(1e-8);
    let rho1 = r1 / sa.sin().abs().max(1e-8);
    let phi = (u1 - u0).abs() * sa.sin().abs();
    // Approximate the annular sector with a 16-gon outer + inner.
    let n = 16usize;
    let mut outer = Vec::with_capacity(n);
    for i in 0..n {
        let a = phi * (i as f64 / (n - 1) as f64);
        outer.push(Point2::new(rho1 * a.cos(), rho1 * a.sin()));
    }
    for i in (0..n).rev() {
        let a = phi * (i as f64 / (n - 1) as f64);
        outer.push(Point2::new(rho0 * a.cos(), rho0 * a.sin()));
    }
    let area = 0.5 * (rho1 * rho1 - rho0 * rho0).abs() * phi;
    let sheet = planar_sheet(&outer, &[], feature_id)?;
    Ok(UnwrapResult {
        model: sheet,
        profile: profile_from_loops(&outer, &[], Frame::world_xy()),
        source_area,
        unwrapped_area: area,
    })
}

fn unwrap_ruled_nurbs(
    model: &Model,
    fid: FaceId,
    s: &NurbsSurface,
    source_area: f64,
    feature_id: &str,
) -> Result<UnwrapResult, KernelError> {
    let _ = model;
    let _ = fid;
    // Flatten by placing successive rulings as parallel segments in the plane,
    // accumulating the true 3D spacing along one rail.
    let (u0, u1) = s.domain_u();
    let (v0, v1) = s.domain_v();
    let n = 16usize;
    let mut bottom = Vec::new();
    let mut top = Vec::new();
    let mut x = 0.0;
    let mut prev_b = s.eval(u0, v0);
    for i in 0..=n {
        let u = u0 + (u1 - u0) * (i as f64 / n as f64);
        let pb = s.eval(u, v0);
        let pt = s.eval(u, v1);
        if i > 0 {
            x += prev_b.distance(pb);
        }
        let h = pb.distance(pt);
        bottom.push(Point2::new(x, 0.0));
        top.push(Point2::new(x, h));
        prev_b = pb;
    }
    let mut outer = bottom;
    top.reverse();
    outer.extend(top);
    let area = signed_area(&outer).abs();
    let sheet = planar_sheet(&outer, &[], feature_id)?;
    Ok(UnwrapResult {
        model: sheet,
        profile: profile_from_loops(&outer, &[], Frame::world_xy()),
        source_area,
        unwrapped_area: area,
    })
}

fn planar_sheet(
    outer: &[Point2],
    holes: &[Vec<Point2>],
    feature_id: &str,
) -> Result<Model, KernelError> {
    if outer.len() < 3 {
        return Err(KernelError::degenerate(
            "unwrap produced fewer than 3 points",
        ));
    }
    let frame = Frame::world_xy();
    let mut b = ModelBuilder::new();
    let vs: Vec<_> = outer
        .iter()
        .enumerate()
        .map(|(i, p)| {
            b.add_vertex(
                frame.to_world(*p),
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(format!("v{i}")),
                    role: FeatureRole::Cap { which: Cap::Bottom },
                },
            )
        })
        .collect();
    let _ = b.add_polygon_face(
        &vs,
        frame,
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: None,
            role: FeatureRole::Cap { which: Cap::Bottom },
        },
        |_| Provenance::Feature {
            feature_id: feature_id.into(),
            source: None,
            role: FeatureRole::Cap { which: Cap::Bottom },
        },
    )?;
    let _ = holes;
    b.finish_sheet()
}

fn profile_from_loops(outer: &[Point2], holes: &[Vec<Point2>], frame: Frame) -> CurveProfileDto {
    fn segs(pts: &[Point2], prefix: &str) -> Vec<ProfileSegmentDto> {
        let n = pts.len();
        (0..n)
            .map(|i| {
                let a = pts[i];
                let b = pts[(i + 1) % n];
                let d = b - a;
                ProfileSegmentDto {
                    id: format!("{prefix}e{i}"),
                    curve: Curve2Dto::Line {
                        origin: [a.x, a.y],
                        direction: [d.x, d.y],
                    },
                    range: Some([0.0, d.length()]),
                }
            })
            .collect()
    }
    CurveProfileDto {
        frame: FrameDto::from_frame(frame),
        outer: segs(outer, ""),
        holes: holes
            .iter()
            .enumerate()
            .map(|(i, h)| segs(h, &format!("h{i}/")))
            .collect(),
    }
}

pub fn wrap_curve_from_input(input: &WrapCurveInput) -> Result<CurveRec, KernelError> {
    let range = input.range.map(|r| (r[0], r[1]));
    let frame = input.frame.as_ref().map(|f| f.to_frame());
    wrap_curve_to_surface(
        &input.model,
        &input.face_id,
        input.curve.as_ref(),
        input.points.as_deref(),
        range,
        frame,
    )
}

pub fn unwrap_face_from_input(input: &UnwrapFaceInput) -> Result<UnwrapResult, KernelError> {
    unwrap_face(&input.model, &input.face_id, &input.feature_id)
}
