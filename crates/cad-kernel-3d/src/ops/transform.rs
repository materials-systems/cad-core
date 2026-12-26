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
    Ok(out)
}

fn transform_surface(s: &SurfaceRec, mat: Mat4) -> SurfaceRec {
    let f = s.frame();
    let origin = mat.transform_point(f.origin);
    let x = mat.transform_vec(f.x_dir);
    let z = mat.transform_vec(f.z_dir);
    // Keep the transformed normal (including reflections). Rebuild Y so the
    // frame stays right-handed around that normal.
    let y = z.cross(x);
    let frame = Frame::from_origin_xy(origin, x, y).unwrap_or(Frame {
        origin,
        x_dir: x,
        y_dir: y,
        z_dir: z,
    });
    SurfaceRec::from_frame(frame)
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
    }
}

fn reverse_orientation(model: &mut Model) {
    // Swap next/prev so loops reverse. Do not also flip `reversed`: that would
    // double-invert the walk. Face planes already have mirrored normals.
    for c in &mut model.coedges {
        std::mem::swap(&mut c.next, &mut c.prev);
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
