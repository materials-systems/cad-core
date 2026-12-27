//! Vectors, matrices, frames, and geometric predicates.
//!
//! Point/vector/frame types live in `cad-geom-curves` so sketches and solid
//! edges share one definition. This module re-exports them and adds Mat4 plus
//! named comparison helpers. Phase 3 booleans use filtered `orient2d` /
//! `orient3d` in `predicates` (see `TOLERANCES.md`).

mod mat4;
pub mod predicates;

pub use cad_geom_curves::{Frame, Point2, Point3, Vec2, Vec3};
pub use mat4::Mat4;
pub use predicates::{orient2d, orient2d_sign, orient3d, orient3d_sign};

/// Linear model tolerance, millimetres. See `TOLERANCES.md`.
pub const MODEL_TOL_MM: f64 = 1e-6;

/// Angular tolerance, radians, for parallel / perpendicular tests.
pub const ANGLE_TOL_RAD: f64 = 1e-9;

/// Default sewing tolerance for explicit [`crate::ops::heal_body`], millimetres.
/// Vertices and unmatched boundary edges closer than this are merged.
/// Never used as a silent snap during modelling ops.
pub const SEW_TOL_MM: f64 = 1e-3;

/// Default sliver-face area threshold for [`crate::ops::heal_body`], mm².
pub const SLIVER_AREA_MM2: f64 = 1e-8;

pub fn nearly_equal(a: f64, b: f64, tol: f64) -> bool {
    (a - b).abs() <= tol
}

pub fn points_equal(a: Point3, b: Point3, tol: f64) -> bool {
    (a - b).length() <= tol
}

pub fn points_equal_2(a: Point2, b: Point2, tol: f64) -> bool {
    (a - b).length() <= tol
}

/// Naive 2D orientation: twice the signed area of triangle abc.
///
/// This is a floating-point determinant, **not** a robust predicate. Topology
/// decisions must not rely on it. Tracked in `TOLERANCES.md`.
pub fn orient2d_naive(a: Point2, b: Point2, c: Point2) -> f64 {
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

/// Naive 3D scalar triple product (a-o) · ((b-o) × (c-o)).
pub fn orient3d_naive(o: Point3, a: Point3, b: Point3, c: Point3) -> f64 {
    let ua = a - o;
    let ub = b - o;
    let uc = c - o;
    ua.dot(ub.cross(uc))
}

/// True when `a` and `b` are parallel within `ANGLE_TOL_RAD`.
pub fn parallel(a: Vec3, b: Vec3) -> bool {
    let na = match a.normalized() {
        Ok(v) => v,
        Err(_) => return false,
    };
    let nb = match b.normalized() {
        Ok(v) => v,
        Err(_) => return false,
    };
    na.cross(nb).length() <= ANGLE_TOL_RAD.sin().max(ANGLE_TOL_RAD)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orient2d_ccw_positive() {
        let a = Point2::new(0.0, 0.0);
        let b = Point2::new(1.0, 0.0);
        let c = Point2::new(0.0, 1.0);
        assert!(orient2d_naive(a, b, c) > 0.0);
        assert!(orient2d_naive(a, c, b) < 0.0);
    }

    #[test]
    fn mat4_translates_point() {
        let m = Mat4::translation(Vec3::new(1.0, 2.0, 3.0));
        let p = m.transform_point(Point3::ORIGIN);
        assert!(points_equal(p, Point3::new(1.0, 2.0, 3.0), 1e-15));
    }
}
