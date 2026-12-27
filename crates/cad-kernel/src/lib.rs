//! CAD 2D kernel — polygon boolean / offset for WASM / native.
//! Rings are flat `[x0,y0, x1,y1, ...]` coordinates in millimetres.

#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::print_stdout,
        clippy::print_stderr
    )
)]

use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::single::SingleFloatOverlay;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[cfg(feature = "console_error_panic_hook")]
#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

#[derive(Serialize, Deserialize)]
pub struct BooleanResult {
    /// One or more rings, each a flat xy list.
    pub rings: Vec<Vec<f64>>,
}

fn ring_to_contour(flat: &[f64]) -> Vec<[f64; 2]> {
    let mut pts = Vec::with_capacity(flat.len() / 2);
    let mut i = 0;
    while i + 1 < flat.len() {
        pts.push([flat[i], flat[i + 1]]);
        i += 2;
    }
    // Drop duplicate closing vertex if present
    if pts.len() >= 2 {
        let a = pts[0];
        let b = pts[pts.len() - 1];
        if (a[0] - b[0]).abs() < 1e-12 && (a[1] - b[1]).abs() < 1e-12 {
            pts.pop();
        }
    }
    pts
}

fn shapes_to_rings(shapes: Vec<Vec<Vec<[f64; 2]>>>) -> Vec<Vec<f64>> {
    let mut rings = Vec::new();
    for shape in shapes {
        for contour in shape {
            if contour.len() < 3 {
                continue;
            }
            let mut flat = Vec::with_capacity(contour.len() * 2);
            for p in &contour {
                flat.push(p[0]);
                flat.push(p[1]);
            }
            rings.push(flat);
        }
    }
    rings
}

fn overlay_rule(op: &str) -> OverlayRule {
    match op {
        "difference" | "sub" | "subtract" => OverlayRule::Difference,
        "intersect" | "and" => OverlayRule::Intersect,
        "xor" => OverlayRule::Xor,
        _ => OverlayRule::Union,
    }
}

fn boolean_rings(op: &str, subject: &[f64], clip: &[f64]) -> Result<BooleanResult, String> {
    let subj = ring_to_contour(subject);
    let clp = ring_to_contour(clip);
    if subj.len() < 3 || clp.len() < 3 {
        return Err("rings need at least 3 points".into());
    }
    let shapes = subj.overlay(&clp, overlay_rule(op), FillRule::EvenOdd);
    Ok(BooleanResult {
        rings: shapes_to_rings(shapes),
    })
}

fn signed_area(pts: &[[f64; 2]]) -> f64 {
    let n = pts.len();
    if n < 3 {
        return 0.0;
    }
    let mut a = 0.0;
    for i in 0..n {
        let p = pts[i];
        let q = pts[(i + 1) % n];
        a += p[0] * q[1] - q[0] * p[1];
    }
    a * 0.5
}

/// Miter offset of a closed ring. Positive distance expands (outward).
fn offset_closed_contour(pts: &[[f64; 2]], distance: f64) -> Result<Vec<[f64; 2]>, String> {
    let n = pts.len();
    if n < 3 {
        return Err("ring needs at least 3 points".into());
    }
    // Ensure CCW; for CCW edges the exterior is to the right.
    let mut work: Vec<[f64; 2]> = pts.to_vec();
    if signed_area(&work) < 0.0 {
        work.reverse();
    }
    let dist = distance;

    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let p0 = work[(i + n - 1) % n];
        let p1 = work[i];
        let p2 = work[(i + 1) % n];
        let e0x = p1[0] - p0[0];
        let e0y = p1[1] - p0[1];
        let e1x = p2[0] - p1[0];
        let e1y = p2[1] - p1[1];
        let l0 = (e0x * e0x + e0y * e0y).sqrt();
        let l1 = (e1x * e1x + e1y * e1y).sqrt();
        if l0 < 1e-12 || l1 < 1e-12 {
            continue;
        }
        // Right normals (outward for CCW)
        let n0x = e0y / l0;
        let n0y = -e0x / l0;
        let n1x = e1y / l1;
        let n1y = -e1x / l1;
        let mut bx = n0x + n1x;
        let mut by = n0y + n1y;
        let bl = (bx * bx + by * by).sqrt();
        if bl < 1e-12 {
            out.push([p1[0] + n0x * dist, p1[1] + n0y * dist]);
            continue;
        }
        bx /= bl;
        by /= bl;
        let cos = bx * n0x + by * n0y;
        let mut miter = if cos.abs() > 0.05 { dist / cos } else { dist };
        let max_miter = dist.abs() * 8.0;
        if miter.abs() > max_miter {
            miter = miter.signum() * max_miter;
        }
        out.push([p1[0] + bx * miter, p1[1] + by * miter]);
    }
    if out.len() < 3 {
        return Err("offset collapsed".into());
    }
    Ok(out)
}

fn offset_polygon_rings(flat: &[f64], distance: f64) -> Result<BooleanResult, String> {
    if !distance.is_finite() || distance.abs() < 1e-15 {
        return Err("distance must be non-zero".into());
    }
    let contour = ring_to_contour(flat);
    let offset = offset_closed_contour(&contour, distance)?;
    let flat_out: Vec<f64> = offset.iter().flat_map(|p| [p[0], p[1]]).collect();
    // Self-union cleans mild self-intersections at sharp miters
    let shapes = offset.overlay(&offset, OverlayRule::Union, FillRule::EvenOdd);
    let rings = shapes_to_rings(shapes);
    if rings.is_empty() {
        Ok(BooleanResult {
            rings: vec![flat_out],
        })
    } else {
        Ok(BooleanResult { rings })
    }
}

/// Boolean two polygon rings. `op`: union | difference | intersect | xor
#[wasm_bindgen]
pub fn boolean_polygons(op: &str, subject: &[f64], clip: &[f64]) -> Result<JsValue, JsValue> {
    let result = boolean_rings(op, subject, clip).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Offset a closed polygon ring. Positive = expand, negative = shrink.
#[wasm_bindgen]
pub fn offset_polygon(flat: &[f64], distance: f64) -> Result<JsValue, JsValue> {
    let result = offset_polygon_rings(flat, distance).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Parallel offset of an open polyline (flat xy). Positive = left of direction.
#[wasm_bindgen]
pub fn offset_polyline(flat: &[f64], distance: f64) -> Result<JsValue, JsValue> {
    if flat.len() < 4 {
        return Err(JsValue::from_str("need at least 2 points"));
    }
    let mut out: Vec<f64> = Vec::with_capacity(flat.len());
    let n = flat.len() / 2;
    for i in 0..n - 1 {
        let x0 = flat[i * 2];
        let y0 = flat[i * 2 + 1];
        let x1 = flat[i * 2 + 2];
        let y1 = flat[i * 2 + 3];
        let dx = x1 - x0;
        let dy = y1 - y0;
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-12 {
            continue;
        }
        let nx = -dy / len * distance;
        let ny = dx / len * distance;
        if out.is_empty() {
            out.push(x0 + nx);
            out.push(y0 + ny);
        }
        out.push(x1 + nx);
        out.push(y1 + ny);
    }
    serde_wasm_bindgen::to_value(&out).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn union_two_rects() {
        let a = [0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0, 10.0];
        let b = [5.0, 5.0, 15.0, 5.0, 15.0, 15.0, 5.0, 15.0];
        let result = boolean_rings("union", &a, &b).unwrap();
        assert!(!result.rings.is_empty());
    }

    #[test]
    fn offset_square_expands() {
        let a = [0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0, 10.0];
        let result = offset_polygon_rings(&a, 2.0).unwrap();
        assert!(!result.rings.is_empty());
        let ring = &result.rings[0];
        assert!(ring.len() >= 6);
        // Rough bbox should grow
        let xs: Vec<f64> = ring.iter().step_by(2).copied().collect();
        let ys: Vec<f64> = ring.iter().skip(1).step_by(2).copied().collect();
        let min_x = xs.iter().cloned().fold(f64::INFINITY, f64::min);
        let max_x = xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let min_y = ys.iter().cloned().fold(f64::INFINITY, f64::min);
        let max_y = ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        assert!(max_x - min_x > 13.0);
        assert!(max_y - min_y > 13.0);
    }
}
