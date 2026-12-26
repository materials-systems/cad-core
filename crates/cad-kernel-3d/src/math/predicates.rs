//! Filtered geometric predicates for topology decisions.
//!
//! Orientation uses an f64 filter, then an exact integer determinant on a
//! named scale (see `TOLERANCES.md`). Distances still use `MODEL_TOL_MM`.

use super::{Point2, Point3, MODEL_TOL_MM};

/// Scale for exact 2D orientation. 1 unit = `1e-12` mm; a 1 km model still
/// fits in `i128` products.
pub const PRED_SCALE_2D: f64 = 1e12;

/// Scale for exact 3D orientation. 1 unit = `MODEL_TOL_MM` so a 1 km model
/// still fits in `i128` triple products.
pub const PRED_SCALE_3D: f64 = 1e6;

/// Shewchuk `ccwerrboundA` for IEEE-754 binary64.
const CCWERRBOUND_A: f64 = (3.0 + 16.0 * f64::EPSILON) * f64::EPSILON;
/// Shewchuk `o3derrboundA`.
const O3DERRBOUND_A: f64 = (7.0 + 56.0 * f64::EPSILON) * f64::EPSILON;

fn quantize(x: f64, scale: f64) -> i128 {
    (x * scale).round() as i128
}

/// Sign of twice the signed area of triangle `abc`. `0` is collinear on the
/// 2D integer grid.
pub fn orient2d_sign(a: Point2, b: Point2, c: Point2) -> i8 {
    let detleft = (a.x - c.x) * (b.y - c.y);
    let detright = (a.y - c.y) * (b.x - c.x);
    let det = detleft - detright;
    let detsum = detleft.abs() + detright.abs();
    if det.abs() >= CCWERRBOUND_A * detsum && det.abs() > 0.0 {
        return if det > 0.0 { 1 } else { -1 };
    }
    let ax = quantize(a.x, PRED_SCALE_2D);
    let ay = quantize(a.y, PRED_SCALE_2D);
    let bx = quantize(b.x, PRED_SCALE_2D);
    let by = quantize(b.y, PRED_SCALE_2D);
    let cx = quantize(c.x, PRED_SCALE_2D);
    let cy = quantize(c.y, PRED_SCALE_2D);
    let exact = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    exact.signum() as i8
}

/// Twice the signed area of triangle `abc` (positive is CCW). Near-zero
/// values that survive the filter are replaced by the exact-grid sign.
pub fn orient2d(a: Point2, b: Point2, c: Point2) -> f64 {
    let detleft = (a.x - c.x) * (b.y - c.y);
    let detright = (a.y - c.y) * (b.x - c.x);
    let det = detleft - detright;
    let detsum = detleft.abs() + detright.abs();
    if det.abs() >= CCWERRBOUND_A * detsum {
        return det;
    }
    match orient2d_sign(a, b, c) {
        1 => det.abs().max(f64::EPSILON),
        -1 => -det.abs().max(f64::EPSILON),
        _ => 0.0,
    }
}

/// Sign of the scalar triple product `(a-o) · ((b-o) × (c-o))`.
pub fn orient3d_sign(o: Point3, a: Point3, b: Point3, c: Point3) -> i8 {
    let ua = a - o;
    let ub = b - o;
    let uc = c - o;
    let det = ua.dot(ub.cross(uc));
    let permanent = ua.x.abs() * (ub.y.abs() * uc.z.abs() + ub.z.abs() * uc.y.abs())
        + ua.y.abs() * (ub.x.abs() * uc.z.abs() + ub.z.abs() * uc.x.abs())
        + ua.z.abs() * (ub.x.abs() * uc.y.abs() + ub.y.abs() * uc.x.abs());
    if det.abs() >= O3DERRBOUND_A * permanent && det.abs() > 0.0 {
        return if det > 0.0 { 1 } else { -1 };
    }
    let ox = quantize(o.x, PRED_SCALE_3D);
    let oy = quantize(o.y, PRED_SCALE_3D);
    let oz = quantize(o.z, PRED_SCALE_3D);
    let ax = quantize(a.x, PRED_SCALE_3D) - ox;
    let ay = quantize(a.y, PRED_SCALE_3D) - oy;
    let az = quantize(a.z, PRED_SCALE_3D) - oz;
    let bx = quantize(b.x, PRED_SCALE_3D) - ox;
    let by = quantize(b.y, PRED_SCALE_3D) - oy;
    let bz = quantize(b.z, PRED_SCALE_3D) - oz;
    let cx = quantize(c.x, PRED_SCALE_3D) - ox;
    let cy = quantize(c.y, PRED_SCALE_3D) - oy;
    let cz = quantize(c.z, PRED_SCALE_3D) - oz;
    let exact = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    exact.signum() as i8
}

pub fn orient3d(o: Point3, a: Point3, b: Point3, c: Point3) -> f64 {
    let ua = a - o;
    let ub = b - o;
    let uc = c - o;
    let det = ua.dot(ub.cross(uc));
    let permanent = ua.x.abs() * (ub.y.abs() * uc.z.abs() + ub.z.abs() * uc.y.abs())
        + ua.y.abs() * (ub.x.abs() * uc.z.abs() + ub.z.abs() * uc.x.abs())
        + ua.z.abs() * (ub.x.abs() * uc.y.abs() + ub.y.abs() * uc.x.abs());
    if det.abs() >= O3DERRBOUND_A * permanent {
        return det;
    }
    match orient3d_sign(o, a, b, c) {
        1 => det.abs().max(f64::EPSILON),
        -1 => -det.abs().max(f64::EPSILON),
        _ => 0.0,
    }
}

/// `p` lies on segment `ab` (inclusive) within `tol`.
pub fn point_on_segment_2(a: Point2, b: Point2, p: Point2, tol: f64) -> bool {
    if orient2d_sign(a, b, p) != 0 && (p.distance(a) > tol && p.distance(b) > tol) {
        // Allow a small distance-to-line for points that quantized to non-zero.
        let ab = b.distance(a);
        if ab <= tol {
            return p.distance(a) <= tol;
        }
        let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (ab * ab);
        let proj = Point2::new(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
        if p.distance(proj) > tol {
            return false;
        }
    }
    let (xmin, xmax) = if a.x < b.x { (a.x, b.x) } else { (b.x, a.x) };
    let (ymin, ymax) = if a.y < b.y { (a.y, b.y) } else { (b.y, a.y) };
    p.x >= xmin - tol && p.x <= xmax + tol && p.y >= ymin - tol && p.y <= ymax + tol
}

/// Proper or improper intersection of segments `ab` and `cd`.
pub fn segments_intersect_2(a: Point2, b: Point2, c: Point2, d: Point2) -> bool {
    let d1 = orient2d_sign(a, b, c);
    let d2 = orient2d_sign(a, b, d);
    let d3 = orient2d_sign(c, d, a);
    let d4 = orient2d_sign(c, d, b);
    if d1 == 0 && point_on_segment_2(a, b, c, MODEL_TOL_MM) {
        return true;
    }
    if d2 == 0 && point_on_segment_2(a, b, d, MODEL_TOL_MM) {
        return true;
    }
    if d3 == 0 && point_on_segment_2(c, d, a, MODEL_TOL_MM) {
        return true;
    }
    if d4 == 0 && point_on_segment_2(c, d, b, MODEL_TOL_MM) {
        return true;
    }
    d1 != d2 && d3 != d4 && d1 != 0 && d2 != 0 && d3 != 0 && d4 != 0
}

/// Intersection point of two segments, if they meet.
pub fn segment_intersection_2(a: Point2, b: Point2, c: Point2, d: Point2) -> Option<Point2> {
    if !segments_intersect_2(a, b, c, d) {
        return None;
    }
    let r = Point2::new(b.x - a.x, b.y - a.y);
    let s = Point2::new(d.x - c.x, d.y - c.y);
    let den = r.x * s.y - r.y * s.x;
    if den.abs() <= f64::EPSILON {
        // Collinear: pick an endpoint that lies on the other segment.
        for p in [a, b, c, d] {
            if point_on_segment_2(a, b, p, MODEL_TOL_MM)
                && point_on_segment_2(c, d, p, MODEL_TOL_MM)
            {
                return Some(p);
            }
        }
        return None;
    }
    let qp = Point2::new(c.x - a.x, c.y - a.y);
    let t = (qp.x * s.y - qp.y * s.x) / den;
    Some(Point2::new(a.x + t * r.x, a.y + t * r.y))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orient2d_ccw_and_collinear() {
        let a = Point2::new(0.0, 0.0);
        let b = Point2::new(1.0, 0.0);
        let c = Point2::new(0.0, 1.0);
        assert_eq!(orient2d_sign(a, b, c), 1);
        assert_eq!(orient2d_sign(a, c, b), -1);
        assert_eq!(orient2d_sign(a, b, Point2::new(0.5, 0.0)), 0);
    }

    #[test]
    fn orient2d_near_collinear_uses_exact_grid() {
        let a = Point2::new(0.0, 0.0);
        let b = Point2::new(1.0, 0.0);
        // 1e-15 is below the 2D grid (1e-12); treated as collinear.
        let c = Point2::new(0.5, 0.0);
        assert_eq!(orient2d_sign(a, b, c), 0);
        let d = Point2::new(0.5, 1e-6);
        assert_eq!(orient2d_sign(a, b, d), 1);
    }

    #[test]
    fn orient3d_right_handed_positive() {
        let o = Point3::ORIGIN;
        let a = Point3::new(1.0, 0.0, 0.0);
        let b = Point3::new(0.0, 1.0, 0.0);
        let c = Point3::new(0.0, 0.0, 1.0);
        assert_eq!(orient3d_sign(o, a, b, c), 1);
        assert_eq!(orient3d_sign(o, a, c, b), -1);
    }
}
