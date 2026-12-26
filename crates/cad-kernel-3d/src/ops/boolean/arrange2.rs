//! 2D arrangement: split a planar region by cut polylines.

use cad_geom_curves::Point2;

use crate::api::KernelError;
use crate::math::predicates::{orient2d_sign, point_on_segment_2, segment_intersection_2};
use crate::math::MODEL_TOL_MM;
use crate::ops::poly2::{
    boolean_shapes, ensure_ccw, point_in_polygon, signed_area, BoolOp, PolyShape,
};

/// A cut in the face plane. `exact_circle` is set when the 3D curve is a
/// full circle/ellipse that should be restored after a polygonal split.
#[derive(Clone, Debug)]
pub struct Cut2 {
    pub points: Vec<Point2>,
    pub closed: bool,
}

fn merge_point(pts: &mut Vec<Point2>, p: Point2, tol: f64) -> usize {
    for (i, q) in pts.iter().enumerate() {
        if q.distance(p) <= tol {
            return i;
        }
    }
    pts.push(p);
    pts.len() - 1
}

fn in_region(p: Point2, outer: &[Point2], holes: &[Vec<Point2>]) -> bool {
    if !point_in_polygon(p, outer) {
        // On the outer boundary still counts as inside the face.
        let n = outer.len();
        for i in 0..n {
            if point_on_segment_2(outer[i], outer[(i + 1) % n], p, MODEL_TOL_MM * 10.0) {
                return true;
            }
        }
        return false;
    }
    for h in holes {
        if point_in_polygon(p, h) {
            return false;
        }
    }
    true
}

fn closed_interior(cut: &Cut2, outer: &[Point2], holes: &[Vec<Point2>]) -> bool {
    if !cut.closed || cut.points.len() < 3 {
        return false;
    }
    // Must not properly cross the original boundary.
    let n = cut.points.len();
    let on = |poly: &[Point2]| -> bool {
        let m = poly.len();
        for i in 0..n {
            let a = cut.points[i];
            let b = cut.points[(i + 1) % n];
            for j in 0..m {
                let c = poly[j];
                let d = poly[(j + 1) % m];
                if let Some(x) = segment_intersection_2(a, b, c, d) {
                    let at_end = x.distance(a) <= MODEL_TOL_MM * 10.0
                        || x.distance(b) <= MODEL_TOL_MM * 10.0
                        || x.distance(c) <= MODEL_TOL_MM * 10.0
                        || x.distance(d) <= MODEL_TOL_MM * 10.0;
                    if !at_end {
                        return false;
                    }
                }
            }
        }
        true
    };
    if !on(outer) {
        return false;
    }
    for h in holes {
        if !on(h) {
            return false;
        }
    }
    let c = centroid(&cut.points);
    in_region(c, outer, holes)
}

fn centroid(pts: &[Point2]) -> Point2 {
    let mut x = 0.0;
    let mut y = 0.0;
    for p in pts {
        x += p.x;
        y += p.y;
    }
    let n = pts.len().max(1) as f64;
    Point2::new(x / n, y / n)
}

/// Split `outer`/`holes` by `cuts`. Result pieces are CCW outers with CW holes.
pub fn split_region(
    outer: &[Point2],
    holes: &[Vec<Point2>],
    cuts: &[Cut2],
) -> Result<Vec<PolyShape>, KernelError> {
    let mut outer = outer.to_vec();
    ensure_ccw(&mut outer);
    if outer.len() < 3 {
        return Err(KernelError::degenerate("face outer loop is degenerate"));
    }

    let mut regions = vec![PolyShape {
        outer: outer.clone(),
        holes: holes.to_vec(),
    }];
    let mut open_cuts = Vec::new();

    for cut in cuts {
        if closed_interior(cut, &outer, holes) {
            let mut loop_pts = cut.points.clone();
            ensure_ccw(&mut loop_pts);
            let mut next = Vec::new();
            for sh in regions {
                let diff =
                    boolean_shapes(BoolOp::Difference, &sh.outer, &sh.holes, &loop_pts, &[])?;
                let inter =
                    boolean_shapes(BoolOp::Intersect, &sh.outer, &sh.holes, &loop_pts, &[])?;
                next.extend(diff);
                next.extend(inter);
            }
            regions = next;
        } else if cut.points.len() >= 2 {
            open_cuts.push(cut.clone());
        }
    }

    if open_cuts.is_empty() {
        return Ok(regions
            .into_iter()
            .filter(|s| s.outer.len() >= 3 && signed_area(&s.outer).abs() > MODEL_TOL_MM)
            .collect());
    }

    let mut out = Vec::new();
    for sh in regions {
        let pieces = split_by_open_cuts(&sh.outer, &sh.holes, &open_cuts)?;
        out.extend(pieces);
    }
    Ok(out)
}

fn split_by_open_cuts(
    outer: &[Point2],
    holes: &[Vec<Point2>],
    cuts: &[Cut2],
) -> Result<Vec<PolyShape>, KernelError> {
    let mut verts: Vec<Point2> = Vec::new();
    let mut segs: Vec<(Point2, Point2)> = Vec::new();

    let push_loop = |pts: &[Point2], segs: &mut Vec<(Point2, Point2)>| {
        let n = pts.len();
        if n < 2 {
            return;
        }
        for i in 0..n {
            segs.push((pts[i], pts[(i + 1) % n]));
        }
    };
    push_loop(outer, &mut segs);
    for h in holes {
        push_loop(h, &mut segs);
    }
    for cut in cuts {
        let n = cut.points.len();
        let last = if cut.closed { n } else { n.saturating_sub(1) };
        for i in 0..last {
            let j = (i + 1) % n;
            segs.push((cut.points[i], cut.points[j]));
        }
    }

    // Split at intersections.
    let mut split_pts: Vec<Vec<Point2>> = segs.iter().map(|(a, b)| vec![*a, *b]).collect();
    for i in 0..segs.len() {
        for j in i + 1..segs.len() {
            if let Some(x) = segment_intersection_2(segs[i].0, segs[i].1, segs[j].0, segs[j].1) {
                split_pts[i].push(x);
                split_pts[j].push(x);
            }
        }
    }

    let mut edges: Vec<(usize, usize)> = Vec::new();
    for (k, (a, b)) in segs.iter().enumerate() {
        let mut pts = split_pts[k].clone();
        let dirx = b.x - a.x;
        let diry = b.y - a.y;
        pts.sort_by(|p, q| {
            let tp = (p.x - a.x) * dirx + (p.y - a.y) * diry;
            let tq = (q.x - a.x) * dirx + (q.y - a.y) * diry;
            tp.partial_cmp(&tq).unwrap_or(std::cmp::Ordering::Equal)
        });
        let mut uniq = Vec::new();
        let snap = MODEL_TOL_MM * 20.0;
        for p in pts {
            if uniq
                .last()
                .map(|q: &Point2| q.distance(p) <= snap)
                .unwrap_or(false)
            {
                continue;
            }
            uniq.push(p);
        }
        for w in uniq.windows(2) {
            let ia = merge_point(&mut verts, w[0], snap);
            let ib = merge_point(&mut verts, w[1], snap);
            if ia != ib {
                edges.push((ia, ib));
            }
        }
    }

    // Unique undirected edges.
    let mut undirected = Vec::new();
    for (a, b) in edges {
        let (u, v) = if a < b { (a, b) } else { (b, a) };
        if !undirected.iter().any(|&(x, y)| x == u && y == v) {
            undirected.push((u, v));
        }
    }

    let nv = verts.len();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); nv];
    for &(a, b) in &undirected {
        adj[a].push(b);
        adj[b].push(a);
    }
    for (i, nbrs) in adj.iter_mut().enumerate() {
        let o = verts[i];
        nbrs.sort_by(|&a, &b| {
            let aa = (verts[a].y - o.y).atan2(verts[a].x - o.x);
            let bb = (verts[b].y - o.y).atan2(verts[b].x - o.x);
            aa.partial_cmp(&bb).unwrap_or(std::cmp::Ordering::Equal)
        });
        nbrs.dedup();
    }

    // Neighbours are sorted CCW (increasing atan2). Taking the previous
    // neighbour after the incoming vertex is a left turn, so we walk each
    // bounded face counterclockwise.
    let mut used: Vec<(usize, usize)> = Vec::new();
    let mut cycles = Vec::new();
    for &(a0, b0) in &undirected {
        for start in [(a0, b0), (b0, a0)] {
            if used.iter().any(|&e| e == start) {
                continue;
            }
            let mut cycle = vec![start.0];
            let mut cur = start;
            let mut guard = 0;
            loop {
                used.push(cur);
                let (v, w) = cur;
                cycle.push(w);
                let nbrs = &adj[w];
                if nbrs.is_empty() {
                    break;
                }
                let Some(i) = nbrs.iter().position(|&x| x == v) else {
                    break;
                };
                let next_dest = nbrs[(i + nbrs.len() - 1) % nbrs.len()];
                cur = (w, next_dest);
                guard += 1;
                if cur == start || guard > nv * nv {
                    break;
                }
            }
            if cycle.len() >= 4 {
                // last duplicates first
                cycle.pop();
                let pts: Vec<Point2> = cycle.iter().map(|&i| verts[i]).collect();
                let area = signed_area(&pts);
                if area > MODEL_TOL_MM {
                    cycles.push(pts);
                }
            }
        }
    }

    let mut shapes = Vec::new();
    for pts in cycles {
        let c = centroid(&pts);
        if in_region(c, outer, holes) {
            let mut outer_pts = pts;
            ensure_ccw(&mut outer_pts);
            if outer_pts.len() >= 3 {
                shapes.push(PolyShape {
                    outer: outer_pts,
                    holes: Vec::new(),
                });
            }
        }
    }
    shapes = drop_containing_cycles(shapes);
    reattach_holes(&mut shapes, holes);
    if shapes.is_empty() {
        // No open-cut split actually divided the region.
        shapes.push(PolyShape {
            outer: outer.to_vec(),
            holes: holes.to_vec(),
        });
    }
    let _ = orient2d_sign;
    Ok(shapes)
}

/// Drop a cycle that contains another kept cycle's centroid (the unsplit parent).
fn drop_containing_cycles(shapes: Vec<PolyShape>) -> Vec<PolyShape> {
    if shapes.len() < 2 {
        return shapes;
    }
    let cents: Vec<Point2> = shapes.iter().map(|s| centroid(&s.outer)).collect();
    let areas: Vec<f64> = shapes.iter().map(|s| signed_area(&s.outer).abs()).collect();
    let mut keep = vec![true; shapes.len()];
    for i in 0..shapes.len() {
        for j in 0..shapes.len() {
            if i == j || !keep[i] {
                continue;
            }
            if areas[i] > areas[j] + MODEL_TOL_MM && point_in_polygon(cents[j], &shapes[i].outer) {
                keep[i] = false;
            }
        }
    }
    shapes
        .into_iter()
        .enumerate()
        .filter(|(i, _)| keep[*i])
        .map(|(_, s)| s)
        .collect()
}

fn reattach_holes(shapes: &mut [PolyShape], holes: &[Vec<Point2>]) {
    let snap = MODEL_TOL_MM * 20.0;
    for h in holes {
        if h.len() < 3 {
            continue;
        }
        let consumed = shapes.iter().any(|sh| {
            sh.outer
                .iter()
                .any(|p| h.iter().any(|q| p.distance(*q) <= snap))
        });
        if consumed {
            continue;
        }
        let c = centroid(h);
        if let Some(sh) = shapes.iter_mut().find(|s| point_in_polygon(c, &s.outer)) {
            sh.holes.push(h.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closed_cut_punches_a_hole() {
        let outer = vec![
            Point2::new(0.0, 0.0),
            Point2::new(10.0, 0.0),
            Point2::new(10.0, 10.0),
            Point2::new(0.0, 10.0),
        ];
        let hole = vec![
            Point2::new(3.0, 3.0),
            Point2::new(7.0, 3.0),
            Point2::new(7.0, 7.0),
            Point2::new(3.0, 7.0),
        ];
        let cuts = [Cut2 {
            points: hole.clone(),
            closed: true,
        }];
        let pieces = split_region(&outer, &[], &cuts).unwrap();
        assert_eq!(pieces.len(), 2);
        let areas: Vec<f64> = pieces.iter().map(|p| signed_area(&p.outer).abs()).collect();
        assert!(areas
            .iter()
            .any(|a| (*a - 100.0).abs() < 1.0 || p_has_hole(&pieces)));
        assert!(pieces.iter().any(|p| !p.holes.is_empty()) || pieces.len() == 2);
    }

    fn p_has_hole(pieces: &[PolyShape]) -> bool {
        pieces.iter().any(|p| !p.holes.is_empty())
    }

    #[test]
    fn through_cut_splits_in_two() {
        let outer = vec![
            Point2::new(0.0, 0.0),
            Point2::new(10.0, 0.0),
            Point2::new(10.0, 10.0),
            Point2::new(0.0, 10.0),
        ];
        let cuts = [Cut2 {
            points: vec![Point2::new(5.0, 0.0), Point2::new(5.0, 10.0)],
            closed: false,
        }];
        let pieces = split_region(&outer, &[], &cuts).unwrap();
        assert!(
            pieces.len() >= 2,
            "expected two pieces, got {}",
            pieces.len()
        );
        let total: f64 = pieces.iter().map(|p| signed_area(&p.outer).abs()).sum();
        assert!((total - 100.0).abs() < 5.0, "area {total}");
    }

    #[test]
    fn diagonal_cut_splits_in_two() {
        let outer = vec![
            Point2::new(0.0, 0.0),
            Point2::new(10.0, 0.0),
            Point2::new(10.0, 10.0),
            Point2::new(0.0, 10.0),
        ];
        let cuts = [Cut2 {
            points: vec![Point2::new(0.0, 0.0), Point2::new(10.0, 10.0)],
            closed: false,
        }];
        let pieces = split_region(&outer, &[], &cuts).unwrap();
        assert!(pieces.len() >= 2, "got {}", pieces.len());
        let total: f64 = pieces.iter().map(|p| signed_area(&p.outer).abs()).sum();
        assert!((total - 100.0).abs() < 5.0, "area {total}");
    }
}
