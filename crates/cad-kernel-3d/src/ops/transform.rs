//! Rigid transform, mirror, linear and circular patterns.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{Frame, Mat4, MODEL_TOL_MM};
use crate::ops::boolean::boolean_models;
use crate::ops::builder::append_model;
use crate::topo::Model;

pub fn transform_model(model: &Model, mat: Mat4) -> Result<Model, KernelError> {
    let mut out = model.clone();
    for v in &mut out.vertices {
        let p = mat.transform_point(Point3::new(v.point[0], v.point[1], v.point[2]));
        v.point = [p.x, p.y, p.z];
    }
    for s in &mut out.surfaces {
        *s = transform_surface(s, mat);
    }
    for c in &mut out.curves {
        *c = transform_curve(c, mat);
    }
    if mat.determinant3() < 0.0 {
        reverse_orientation(&mut out);
    }
    crate::ops::builder::ensure_positive_volume(&mut out)?;
    Ok(out)
}

fn transform_surface(s: &SurfaceRec, mat: Mat4) -> SurfaceRec {
    if let SurfaceRec::Nurbs { .. } = s {
        if let Some(ns) = s.as_nurbs() {
            let net: Vec<Vec<Point3>> = ns
                .control_points
                .iter()
                .map(|row| row.iter().copied().map(|p| mat.transform_point(p)).collect())
                .collect();
            if let Ok(out) = cad_geom_curves::NurbsSurface::new(
                ns.degree_u,
                ns.degree_v,
                ns.knots_u,
                ns.knots_v,
                net,
                Some(ns.weights),
            ) {
                return SurfaceRec::nurbs(out);
            }
        }
    }
    let f = s.frame();
    let origin = mat.transform_point(f.origin);
    let x = mat.transform_vec(f.x_dir);
    let z = mat.transform_vec(f.z_dir);
    let y = z.cross(x);
    let frame = Frame::from_origin_xy(origin, x, y).unwrap_or(Frame {
        origin,
        x_dir: x,
        y_dir: y,
        z_dir: z,
    });
    match s {
        SurfaceRec::Sphere { center, radius, .. } => {
            let c = mat.transform_point(Point3::new(center[0], center[1], center[2]));
            SurfaceRec::sphere(c, *radius, frame)
        }
        other => other.with_frame(frame),
    }
}

fn transform_curve(c: &CurveRec, mat: Mat4) -> CurveRec {
    match c {
        CurveRec::Line { origin, direction } => {
            let o = mat.transform_point(Point3::new(origin[0], origin[1], origin[2]));
            let d = mat.transform_vec(Vec3::new(direction[0], direction[1], direction[2]));
            let n = d.normalized().unwrap_or(d);
            CurveRec::Line {
                origin: [o.x, o.y, o.z],
                direction: [n.x, n.y, n.z],
            }
        }
        CurveRec::Circle { radius, .. } => {
            let f = transform_curve_frame(c, mat);
            CurveRec::circle(f, *radius)
        }
        CurveRec::Arc {
            radius,
            start_angle,
            sweep,
            ..
        } => {
            let f = transform_curve_frame(c, mat);
            CurveRec::arc(f, *radius, *start_angle, *sweep)
        }
        CurveRec::Ellipse {
            x_radius,
            y_radius,
            ..
        } => {
            let f = transform_curve_frame(c, mat);
            CurveRec::ellipse(f, *x_radius, *y_radius)
        }
        CurveRec::Nurbs { .. } => {
            if let Some(n) = c.as_nurbs() {
                CurveRec::nurbs(&n.transform_points(|p| mat.transform_point(p)))
            } else {
                c.clone()
            }
        }
    }
}

fn transform_curve_frame(c: &CurveRec, mat: Mat4) -> Frame {
    let f = c.frame().unwrap_or(Frame::world_xy());
    let origin = mat.transform_point(f.origin);
    let x = mat.transform_vec(f.x_dir);
    let z = mat.transform_vec(f.z_dir);
    let y = z.cross(x);
    Frame::from_origin_xy(origin, x, y).unwrap_or(Frame {
        origin,
        x_dir: x,
        y_dir: y,
        z_dir: z,
    })
}

fn reverse_orientation(model: &mut Model) {
    // Reverse loops: walk the other way and traverse each edge backwards so
    // both vertex-order tessellation and edge-contribution area (circles)
    // change sign.
    for c in &mut model.coedges {
        std::mem::swap(&mut c.next, &mut c.prev);
        c.reversed = !c.reversed;
    }
}

pub fn mirror_model(model: &Model, origin: Point3, normal: Vec3) -> Result<Model, KernelError> {
    let n = normal
        .normalized()
        .map_err(|_| KernelError::invalid_input("mirror plane normal is zero"))?;
    transform_model(model, Mat4::mirror_plane(origin, n))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LinearPatternInput {
    pub count: u32,
    pub spacing: f64,
    pub direction: [f64; 3],
}

pub fn linear_pattern(
    model: &Model,
    direction: Vec3,
    count: u32,
    spacing: f64,
) -> Result<Model, KernelError> {
    if count < 1 {
        return Err(KernelError::invalid_input("pattern count must be >= 1"));
    }
    if !spacing.is_finite() || (count > 1 && spacing.abs() <= MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "pattern spacing must be non-zero and finite",
        ));
    }
    let dir = direction
        .normalized()
        .map_err(|_| KernelError::invalid_input("pattern direction is zero"))?;
    let mut acc = model.clone();
    for i in 1..count {
        let t = Mat4::translation(dir * (spacing * i as f64));
        let copy = transform_model(model, t)?;
        acc = merge_or_compound(&acc, &copy)?;
    }
    Ok(acc)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CircularPatternInput {
    pub count: u32,
    pub angle: f64,
    pub axis_origin: [f64; 3],
    pub axis_direction: [f64; 3],
}

pub fn circular_pattern(
    model: &Model,
    origin: Point3,
    axis: Vec3,
    count: u32,
    angle: f64,
) -> Result<Model, KernelError> {
    if count < 1 {
        return Err(KernelError::invalid_input("pattern count must be >= 1"));
    }
    if !angle.is_finite() || (count > 1 && angle.abs() <= 1e-15) {
        return Err(KernelError::invalid_input(
            "pattern angle must be non-zero and finite",
        ));
    }
    let mut acc = model.clone();
    for i in 1..count {
        let m = Mat4::rotation_about(origin, axis, angle * i as f64);
        let copy = transform_model(model, m)?;
        acc = merge_or_compound(&acc, &copy)?;
    }
    Ok(acc)
}

fn merge_or_compound(a: &Model, b: &Model) -> Result<Model, KernelError> {
    match boolean_models("union", a, b) {
        Ok(m) => Ok(m),
        Err(e) if e.code == crate::api::ErrorCode::Unsupported => append_model(a, b),
        Err(e) => Err(e),
    }
}
