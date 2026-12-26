//! 2D polygon helpers: orientation, containment, triangulation, boolean.

use cad_geom_curves::Point2;
use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::overlay::FloatOverlay;
use i_overlay::float::single::SingleFloatOverlay;

use crate::api::KernelError;
use crate::math::{orient2d_naive, MODEL_TOL_MM};

pub fn signed_area(pts: &[Point2]) -> f64 {
    let n = pts.len();
    if n < 3 {
        return 0.0;
    }
    let mut a = 0.0;
    for i in 0..n {
        let p = pts[i];
        let q = pts[(i + 1) % n];
        a += p.x * q.y - q.x * p.y;
    }
    a * 0.5
}

pub fn drop_closing_duplicate(pts: &mut Vec<Point2>, tol: f64) {
    if pts.len() >= 2 {
        let a = pts[0];
        let b = pts[pts.len() - 1];
        if a.distance(b) <= tol {
            pts.pop();
        }
    }
}

/// Reverse a closed loop, keeping `points[0]` as the start vertex.
pub fn reverse_closed(points: &mut [Point2]) {
    if points.len() > 1 {
        points[1..].reverse();
    }
}

pub fn ensure_ccw(pts: &mut Vec<Point2>) {
    if signed_area(pts) < 0.0 {
        reverse_closed(pts);
    }
}

pub fn ensure_cw(pts: &mut Vec<Point2>) {
    if signed_area(pts) > 0.0 {
        reverse_closed(pts);
    }
}

pub fn bbox(pts: &[Point2]) -> Option<(Point2, Point2)> {
    if pts.is_empty() {
        return None;
    }
    let mut min = pts[0];
    let mut max = pts[0];
    for p in pts.iter().skip(1) {
        min.x = min.x.min(p.x);
        min.y = min.y.min(p.y);
        max.x = max.x.max(p.x);
        max.y = max.y.max(p.y);
    }
    Some((min, max))
}

pub fn point_in_polygon(p: Point2, poly: &[Point2]) -> bool {
    let n = poly.len();
    if n < 3 {
        return false;
    }
    let mut inside = false;
    let mut j = n - 1;
    for i in 0..n {
        let pi = poly[i];
        let pj = poly[j];
        let intersect = ((pi.y > p.y) != (pj.y > p.y))
            && (p.x < (pj.x - pi.x) * (p.y - pi.y) / (pj.y - pi.y) + pi.x);
        if intersect {
            inside = !inside;
        }
        j = i;
    }
    inside
}

pub fn polygons_aabb_disjoint(a: &[Point2], b: &[Point2], tol: f64) -> bool {
    let Some((amin, amax)) = bbox(a) else {
        return true;
    };
    let Some((bmin, bmax)) = bbox(b) else {
        return true;
    };
    amax.x < bmin.x - tol || bmax.x < amin.x - tol || amax.y < bmin.y - tol || bmax.y < amin.y - tol
}

fn is_convex_ccw(pts: &[Point2]) -> bool {
    let n = pts.len();
    if n < 3 {
        return false;
    }
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        let c = pts[(i + 2) % n];
        if orient2d_naive(a, b, c) < -MODEL_TOL_MM {
            return false;
        }
    }
    true
}

fn point_in_tri(p: Point2, a: Point2, b: Point2, c: Point2) -> bool {
    if p.distance(a) <= MODEL_TOL_MM
        || p.distance(b) <= MODEL_TOL_MM
        || p.distance(c) <= MODEL_TOL_MM
    {
        return false;
    }
    let o1 = orient2d_naive(a, b, p);
    let o2 = orient2d_naive(b, c, p);
    let o3 = orient2d_naive(c, a, p);
    // Strict interior — vertices on the boundary of a bridge are not blockers.
    (o1 > MODEL_TOL_MM && o2 > MODEL_TOL_MM && o3 > MODEL_TOL_MM)
        || (o1 < -MODEL_TOL_MM && o2 < -MODEL_TOL_MM && o3 < -MODEL_TOL_MM)
}

/// Ear-clip a CCW polygon (no holes). Returns index triples into `pts`.
pub fn ear_clip(pts: &[Point2]) -> Result<Vec<[usize; 3]>, KernelError> {
    let n0 = pts.len();
    if n0 < 3 {
        return Err(KernelError::degenerate("polygon needs at least 3 vertices"));
    }
    if n0 == 3 {
        return Ok(vec![[0, 1, 2]]);
    }
    if is_convex_ccw(pts) {
        let mut tris = Vec::with_capacity(n0 - 2);
        for i in 1..n0 - 1 {
            tris.push([0, i, i + 1]);
        }
        return Ok(tris);
    }
    let mut idx: Vec<usize> = (0..n0).collect();
    let mut tris = Vec::new();
    let mut guard = 0;
    while idx.len() > 3 {
        guard += 1;
        if guard > n0 * n0 {
            return Err(KernelError::degenerate("ear clipping failed"));
        }
        let m = idx.len();
        let mut found = false;
        for i in 0..m {
            let i0 = idx[(i + m - 1) % m];
            let i1 = idx[i];
            let i2 = idx[(i + 1) % m];
            let a = pts[i0];
            let b = pts[i1];
            let c = pts[i2];
            if orient2d_naive(a, b, c) <= MODEL_TOL_MM {
                continue;
            }
            let mut empty = true;
            for &k in &idx {
                if k == i0 || k == i1 || k == i2 {
                    continue;
                }
                if point_in_tri(pts[k], a, b, c) {
                    empty = false;
                    break;
                }
            }
            if empty {
                tris.push([i0, i1, i2]);
                idx.remove(i);
                found = true;
                break;
            }
        }
        if !found {
            return Err(KernelError::degenerate(
                "no ear in polygon (self-intersecting?)",
            ));
        }
    }
    tris.push([idx[0], idx[1], idx[2]]);
    Ok(tris)
}

fn rightmost_vertex(pts: &[Point2]) -> usize {
    let mut best = 0;
    for i in 1..pts.len() {
        if pts[i].x > pts[best].x + MODEL_TOL_MM
            || ((pts[i].x - pts[best].x).abs() <= MODEL_TOL_MM && pts[i].y > pts[best].y)
        {
            best = i;
        }
    }
    best
}

fn segments_intersect(a: Point2, b: Point2, c: Point2, d: Point2) -> bool {
    let d1 = orient2d_naive(a, b, c);
    let d2 = orient2d_naive(a, b, d);
    let d3 = orient2d_naive(c, d, a);
    let d4 = orient2d_naive(c, d, b);
    (d1 > MODEL_TOL_MM && d2 < -MODEL_TOL_MM || d1 < -MODEL_TOL_MM && d2 > MODEL_TOL_MM)
        && (d3 > MODEL_TOL_MM && d4 < -MODEL_TOL_MM || d3 < -MODEL_TOL_MM && d4 > MODEL_TOL_MM)
}

/// Bridge holes into the outer ring, returning a single CCW polygon.
pub fn bridge_holes(outer: &[Point2], holes: &[Vec<Point2>]) -> Result<Vec<Point2>, KernelError> {
    let mut combined = outer.to_vec();
    ensure_ccw(&mut combined);
    // Walk holes clockwise so the spliced ring keeps hole interiors outside.
    let mut holes_cw: Vec<Vec<Point2>> = holes.to_vec();
    for h in &mut holes_cw {
        ensure_cw(h);
    }
    holes_cw.sort_by(|a, b| {
        let ax = a.iter().map(|p| p.x).fold(f64::NEG_INFINITY, f64::max);
        let bx = b.iter().map(|p| p.x).fold(f64::NEG_INFINITY, f64::max);
        bx.partial_cmp(&ax).unwrap_or(std::cmp::Ordering::Equal)
    });
    for hole in holes_cw {
        if hole.len() < 3 {
            return Err(KernelError::degenerate("hole needs at least 3 vertices"));
        }
        let hi = rightmost_vertex(&hole);
        let hp = hole[hi];
        let mut best_vis = None;
        let mut best_d = f64::INFINITY;
        for (oi, &op) in combined.iter().enumerate() {
            if op.x + MODEL_TOL_MM < hp.x {
                continue;
            }
            let mut hits = false;
            let n = combined.len();
            for e in 0..n {
                let a = combined[e];
                let b = combined[(e + 1) % n];
                if a == op || b == op {
                    continue;
                }
                if segments_intersect(hp, op, a, b) {
                    hits = true;
                    break;
                }
            }
            if !hits {
                let d = hp.distance(op);
                if d < best_d {
                    best_d = d;
                    best_vis = Some(oi);
                }
            }
        }
        let oi = best_vis
            .ok_or_else(|| KernelError::degenerate("could not bridge hole to outer loop"))?;
        let mut spliced = Vec::with_capacity(combined.len() + hole.len() + 2);
        spliced.extend_from_slice(&combined[..=oi]);
        for k in 0..=hole.len() {
            spliced.push(hole[(hi + k) % hole.len()]);
        }
        spliced.extend_from_slice(&combined[oi..]);
        combined = spliced;
    }
    Ok(combined)
}

#[cfg(test)]
mod hole_tests {
    use super::*;

    #[test]
    fn rect_with_rect_hole_triangulates() {
        let outer = vec![
            Point2::new(0.0, 0.0),
            Point2::new(60.0, 0.0),
            Point2::new(60.0, 40.0),
            Point2::new(0.0, 40.0),
        ];
        let hole = vec![
            Point2::new(20.0, 10.0),
            Point2::new(20.0, 30.0),
            Point2::new(40.0, 30.0),
            Point2::new(40.0, 10.0),
        ];
        let tris = triangulate(&outer, &[hole]).unwrap();
        assert!(tris.len() >= 8);
        let mut area = 0.0;
        for t in &tris {
            area += signed_area(t);
        }
        assert!(
            (area - (60.0 * 40.0 - 20.0 * 20.0)).abs() < 1e-4,
            "area {area}"
        );
    }
}

pub fn triangulate(
    outer: &[Point2],
    holes: &[Vec<Point2>],
) -> Result<Vec<[Point2; 3]>, KernelError> {
    let mut outer = outer.to_vec();
    ensure_ccw(&mut outer);
    let ring = if holes.is_empty() {
        outer
    } else {
        bridge_holes(&outer, holes)?
    };
    let idx = ear_clip(&ring)?;
    Ok(idx
        .into_iter()
        .map(|t| [ring[t[0]], ring[t[1]], ring[t[2]]])
        .collect())
}

/// Convert our CCW-outer / CW-holes convention to i_overlay (CW outer / CCW holes).
fn to_overlay_shape(outer: &[Point2], holes: &[Vec<Point2>]) -> Vec<Vec<[f64; 2]>> {
    let mut shape = Vec::with_capacity(1 + holes.len());
    let mut o: Vec<[f64; 2]> = outer.iter().rev().map(|p| [p.x, p.y]).collect();
    if signed_area(outer) < 0.0 {
        o = outer.iter().map(|p| [p.x, p.y]).collect();
    }
    shape.push(o);
    for h in holes {
        let mut c: Vec<[f64; 2]> = h.iter().map(|p| [p.x, p.y]).collect();
        // holes should be CCW in i_overlay
        let mut pts = h.to_vec();
        if signed_area(&pts) < 0.0 {
            pts.reverse();
            c = pts.iter().map(|p| [p.x, p.y]).collect();
        }
        shape.push(c);
    }
    shape
}

fn from_overlay_contour(c: &[[f64; 2]], want_ccw: bool) -> Vec<Point2> {
    let mut pts: Vec<Point2> = c.iter().map(|p| Point2::new(p[0], p[1])).collect();
    drop_closing_duplicate(&mut pts, MODEL_TOL_MM);
    let area = signed_area(&pts);
    if want_ccw && area < 0.0 {
        reverse_closed(&mut pts);
    }
    if !want_ccw && area > 0.0 {
        reverse_closed(&mut pts);
    }
    pts
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BoolOp {
    Union,
    Difference,
    Intersect,
    Xor,
}

impl BoolOp {
    pub fn parse(s: &str) -> Result<Self, KernelError> {
        match s {
            "union" | "add" | "fuse" => Ok(Self::Union),
            "difference" | "subtract" | "cut" | "sub" => Ok(Self::Difference),
            "intersect" | "common" | "and" => Ok(Self::Intersect),
            "xor" | "exclusive" | "exclusive_or" => Ok(Self::Xor),
            other => Err(KernelError::unsupported(format!(
                "boolean op {other:?} is not supported"
            ))),
        }
    }

    fn overlay_rule(self) -> OverlayRule {
        match self {
            BoolOp::Union => OverlayRule::Union,
            BoolOp::Difference => OverlayRule::Difference,
            BoolOp::Intersect => OverlayRule::Intersect,
            BoolOp::Xor => OverlayRule::Xor,
        }
    }
}

#[derive(Clone, Debug)]
pub struct PolyShape {
    pub outer: Vec<Point2>,
    pub holes: Vec<Vec<Point2>>,
}

/// Boolean of two planar profiles (outer + holes). Result may be several shapes.
pub fn boolean_shapes(
    op: BoolOp,
    a_outer: &[Point2],
    a_holes: &[Vec<Point2>],
    b_outer: &[Point2],
    b_holes: &[Vec<Point2>],
) -> Result<Vec<PolyShape>, KernelError> {
    let subj = to_overlay_shape(a_outer, a_holes);
    let clip = to_overlay_shape(b_outer, b_holes);
    let shapes: Vec<Vec<Vec<[f64; 2]>>> = if a_holes.is_empty() && b_holes.is_empty() {
        subj[0].overlay(&clip[0], op.overlay_rule(), FillRule::EvenOdd)
    } else {
        FloatOverlay::with_subj_and_clip(&subj, &clip).overlay(op.overlay_rule(), FillRule::EvenOdd)
    };
    let mut out = Vec::new();
    for shape in shapes {
        if shape.is_empty() {
            continue;
        }
        let outer = from_overlay_contour(&shape[0], true);
        if outer.len() < 3 {
            continue;
        }
        let mut holes = Vec::new();
        for h in shape.iter().skip(1) {
            let hp = from_overlay_contour(h, false);
            if hp.len() >= 3 {
                holes.push(hp);
            }
        }
        out.push(PolyShape { outer, holes });
    }
    Ok(out)
}

pub fn is_aabb_rect(pts: &[Point2], tol: f64) -> bool {
    if pts.len() != 4 {
        return false;
    }
    let Some((min, max)) = bbox(pts) else {
        return false;
    };
    pts.iter().all(|p| {
        ((p.x - min.x).abs() <= tol || (p.x - max.x).abs() <= tol)
            && ((p.y - min.y).abs() <= tol || (p.y - max.y).abs() <= tol)
    })
}

pub fn centroid(pts: &[Point2]) -> Point2 {
    if pts.is_empty() {
        return Point2::ORIGIN;
    }
    let mut x = 0.0;
    let mut y = 0.0;
    for p in pts {
        x += p.x;
        y += p.y;
    }
    let n = pts.len() as f64;
    Point2::new(x / n, y / n)
}

/// Miter offset of a closed ring. Positive distance expands a CCW loop.
pub fn offset_closed(pts: &[Point2], distance: f64) -> Result<Vec<Point2>, KernelError> {
    if !distance.is_finite() {
        return Err(KernelError::invalid_input("offset distance must be finite"));
    }
    let n = pts.len();
    if n < 3 {
        return Err(KernelError::degenerate("ring needs at least 3 points"));
    }
    let mut work = pts.to_vec();
    drop_closing_duplicate(&mut work, MODEL_TOL_MM);
    if signed_area(&work) < 0.0 {
        reverse_closed(&mut work);
    }
    let mut out = Vec::with_capacity(work.len());
    let n = work.len();
    for i in 0..n {
        let p0 = work[(i + n - 1) % n];
        let p1 = work[i];
        let p2 = work[(i + 1) % n];
        let e0x = p1.x - p0.x;
        let e0y = p1.y - p0.y;
        let e1x = p2.x - p1.x;
        let e1y = p2.y - p1.y;
        let l0 = (e0x * e0x + e0y * e0y).sqrt();
        let l1 = (e1x * e1x + e1y * e1y).sqrt();
        if l0 < MODEL_TOL_MM || l1 < MODEL_TOL_MM {
            continue;
        }
        // Right normals (outward for CCW).
        let n0x = e0y / l0;
        let n0y = -e0x / l0;
        let n1x = e1y / l1;
        let n1y = -e1x / l1;
        let mut bx = n0x + n1x;
        let mut by = n0y + n1y;
        let bl = (bx * bx + by * by).sqrt();
        if bl < 1e-12 {
            out.push(Point2::new(p1.x + n0x * distance, p1.y + n0y * distance));
            continue;
        }
        bx /= bl;
        by /= bl;
        let cos = bx * n0x + by * n0y;
        let mut miter = if cos.abs() > 0.05 {
            distance / cos
        } else {
            distance
        };
        let max_miter = distance.abs() * 8.0;
        if miter.abs() > max_miter {
            miter = miter.signum() * max_miter;
        }
        out.push(Point2::new(p1.x + bx * miter, p1.y + by * miter));
    }
    if out.len() < 3 {
        return Err(KernelError::degenerate("offset collapsed"));
    }
    Ok(out)
}

/// Parallel offset of an open polyline. Positive is to the left of the direction.
pub fn offset_open(pts: &[Point2], distance: f64) -> Result<Vec<Point2>, KernelError> {
    if pts.len() < 2 {
        return Err(KernelError::invalid_input("polyline needs at least 2 points"));
    }
    let mut out = Vec::new();
    for i in 0..pts.len() - 1 {
        let a = pts[i];
        let b = pts[i + 1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let len = (dx * dx + dy * dy).sqrt();
        if len < MODEL_TOL_MM {
            continue;
        }
        let nx = -dy / len * distance;
        let ny = dx / len * distance;
        if out.is_empty() {
            out.push(Point2::new(a.x + nx, a.y + ny));
        }
        out.push(Point2::new(b.x + nx, b.y + ny));
    }
    if out.len() < 2 {
        return Err(KernelError::degenerate("offset polyline collapsed"));
    }
    Ok(out)
}

pub fn edge_len_ok(pts: &[Point2], tol: f64) -> Result<(), KernelError> {
    let n = pts.len();
    for i in 0..n {
        if pts[i].distance(pts[(i + 1) % n]) <= tol {
            return Err(KernelError::degenerate("zero-length profile edge"));
        }
    }
    Ok(())
}
