//! General B-rep boolean: intersect, split, classify, select, rebuild.

use std::f64::consts::TAU;

use cad_geom_curves::{Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{ANGLE_TOL_RAD, MODEL_TOL_MM};
use crate::ops::boolean::arrange2::{split_region, Cut2};
use crate::ops::boolean::assemble::{assemble_pieces, BodySide, EdgeSpec, FacePiece};
use crate::ops::boolean::classify::{
    classify_face_at, classify_point, face_outward_normal, same_normal, SolidClass,
};
use crate::ops::boolean::intersect::{
    curve_to_face_cut, face_loops_2d, intersect_faces, FaceCut, FacePairHit,
};
use crate::ops::mass::walk_loop_tessellated;
use crate::ops::poly2::BoolOp;
use crate::provenance::{DirectEditRole, Provenance};
use crate::topo::{BodyKind, FaceId, LoopKind, Model};

use super::BooleanOptions;

pub fn boolean_general(
    op: BoolOp,
    a: &Model,
    b: &Model,
    opts: &BooleanOptions,
) -> Result<Model, KernelError> {
    let a_sheet = is_sheet(a);
    let b_sheet = is_sheet(b);
    if a_sheet && !b_sheet {
        return sheet_solid(op, a, b, opts, true);
    }
    if !a_sheet && b_sheet {
        return sheet_solid(op, a, b, opts, false);
    }

    let mut pieces = split_both(a, b, opts)?;
    let mut kept = Vec::new();
    for piece in pieces.drain(..) {
        let other = match piece.side {
            BodySide::A => b,
            BodySide::B => a,
        };
        let at = piece_sample(&piece)?;
        let n = surface_outward(&piece.surface, piece.reversed, at);
        let cls = classify_face_at(other, at, n)?;
        let on_same = if cls == SolidClass::On {
            nearest_same_normal(other, at, n).unwrap_or(true)
        } else {
            false
        };
        if let Some(rev) = keep_piece(op, piece.side, cls, on_same) {
            let mut p = piece;
            if rev {
                p.reversed = !p.reversed;
                reverse_loops(&mut p);
            }
            kept.push(p);
        }
    }
    if kept.is_empty() {
        return Err(KernelError::boolean_failed("boolean result is empty"));
    }
    assemble_pieces(&kept, false)
}

fn is_sheet(m: &Model) -> bool {
    m.solids.is_empty()
        && (!m.sheets.is_empty() || m.bodies.iter().any(|b| matches!(b.kind, BodyKind::Sheet)))
}

fn sheet_solid(
    op: BoolOp,
    a: &Model,
    b: &Model,
    opts: &BooleanOptions,
    a_is_sheet: bool,
) -> Result<Model, KernelError> {
    let (sheet, solid) = if a_is_sheet { (a, b) } else { (b, a) };
    match op {
        BoolOp::Union => {
            // Imprint the sheet onto the solid (keep the solid).
            crate::ops::boolean::imprint::imprint_body(solid, sheet, opts)
        }
        BoolOp::Intersect => {
            // Clip the sheet to the solid.
            let pieces = split_one(sheet, solid, opts, BodySide::A)?;
            let mut kept = Vec::new();
            for p in pieces {
                let at = piece_sample(&p)?;
                match classify_point(solid, at)? {
                    SolidClass::In | SolidClass::On => kept.push(p),
                    SolidClass::Out => {}
                }
            }
            if kept.is_empty() {
                return Err(KernelError::boolean_failed("sheet ∩ solid is empty"));
            }
            assemble_pieces(&kept, true)
        }
        BoolOp::Difference => {
            if a_is_sheet {
                // Sheet minus solid: keep sheet pieces outside the solid.
                let pieces = split_one(sheet, solid, opts, BodySide::A)?;
                let mut kept = Vec::new();
                for p in pieces {
                    let at = piece_sample(&p)?;
                    if classify_point(solid, at)? == SolidClass::Out {
                        kept.push(p);
                    }
                }
                if kept.is_empty() {
                    return Err(KernelError::boolean_failed("sheet − solid is empty"));
                }
                assemble_pieces(&kept, true)
            } else {
                // Solid cut by sheet: split and return all pieces as a compound.
                crate::ops::boolean::imprint::split_body_with(solid, sheet, opts)
            }
        }
        BoolOp::Xor => {
            // Sheet xor solid: clip sheet to complement + keep solid imprinted.
            crate::ops::boolean::imprint::imprint_body(solid, sheet, opts)
        }
    }
}

fn split_both(a: &Model, b: &Model, opts: &BooleanOptions) -> Result<Vec<FacePiece>, KernelError> {
    let (cuts_a, cuts_b) = all_cuts(a, b)?;
    let mut out = Vec::new();
    out.extend(split_model(a, &cuts_a, BodySide::A, opts)?);
    out.extend(split_model(b, &cuts_b, BodySide::B, opts)?);
    Ok(out)
}

fn split_one(
    target: &Model,
    tool: &Model,
    opts: &BooleanOptions,
    side: BodySide,
) -> Result<Vec<FacePiece>, KernelError> {
    let (cuts_t, _cuts_tool) = all_cuts(target, tool)?;
    split_model(target, &cuts_t, side, opts)
}

fn all_cuts(a: &Model, b: &Model) -> Result<(Vec<Vec<FaceCut>>, Vec<Vec<FaceCut>>), KernelError> {
    let mut cuts_a: Vec<Vec<FaceCut>> = vec![Vec::new(); a.faces.len()];
    let mut cuts_b: Vec<Vec<FaceCut>> = vec![Vec::new(); b.faces.len()];
    for ia in 0..a.faces.len() {
        let fa = FaceId(ia as u32);
        for ib in 0..b.faces.len() {
            let fb = FaceId(ib as u32);
            match intersect_faces(a, fa, b, fb) {
                Ok(FacePairHit::Empty) => {}
                Ok(FacePairHit::Coincident) => {
                    if let Some(c) = loops_as_closed_cut(b, fb, a, fa)? {
                        cuts_a[ia].push(c);
                    }
                    if let Some(c) = loops_as_closed_cut(a, fa, b, fb)? {
                        cuts_b[ib].push(c);
                    }
                }
                Ok(FacePairHit::Cuts(cs)) => {
                    for c in cs {
                        if let Some(cut) = curve_to_face_cut(a, fa, &c)? {
                            cuts_a[ia].push(cut);
                        }
                        if let Some(cut) = curve_to_face_cut(b, fb, &c)? {
                            cuts_b[ib].push(cut);
                        }
                    }
                }
                Err(e) => return Err(e),
            }
        }
    }
    Ok((cuts_a, cuts_b))
}

fn loops_as_closed_cut(
    src: &Model,
    src_face: FaceId,
    dst: &Model,
    dst_face: FaceId,
) -> Result<Option<FaceCut>, KernelError> {
    let rec = match dst.surface_rec(dst_face) {
        Some(s) => s,
        None => return Ok(None),
    };
    let SurfaceRec::Plane { .. } = rec else {
        // Coincident cylinders: treat as no extra cut (the faces already share
        // the cylindrical domain).
        return Ok(None);
    };
    let frame = rec.frame();
    let f = src.require_face(src_face)?;
    let mut outer3 = Vec::new();
    for lid in &f.loops {
        let loop_ = &src.loops[lid.0 as usize];
        if loop_.kind != LoopKind::Outer {
            continue;
        }
        outer3 = walk_loop_tessellated(src, *lid, 0.15, 0.15)?;
    }
    if outer3.len() < 3 {
        return Ok(None);
    }
    let pts2: Vec<_> = outer3.iter().map(|p| frame.to_plane(*p)).collect();
    let mut exact = None;
    if let Some(e) = src
        .face(src_face)
        .and_then(|_| first_closed_curve(src, src_face))
    {
        exact = Some(e);
    }
    let _ = dst;
    Ok(Some(FaceCut {
        points3: outer3,
        cut2: Cut2 {
            points: pts2,
            closed: true,
        },
        exact,
    }))
}

fn first_closed_curve(model: &Model, face: FaceId) -> Option<CurveRec> {
    let f = model.face(face)?;
    for lid in &f.loops {
        let loop_ = model.loops.get(lid.0 as usize)?;
        let mut cur = loop_.first;
        let start = cur;
        loop {
            let c = model.coedges.get(cur.0 as usize)?;
            let e = model.edge(c.edge)?;
            if let Some(cr) = e.curve.and_then(|id| model.curves.get(id.0 as usize)) {
                if cr.is_closed() {
                    return Some(cr.clone());
                }
            }
            cur = c.next;
            if cur == start {
                break;
            }
        }
    }
    None
}

fn split_model(
    model: &Model,
    cuts: &[Vec<FaceCut>],
    side: BodySide,
    opts: &BooleanOptions,
) -> Result<Vec<FacePiece>, KernelError> {
    let mut out = Vec::new();
    for (i, face) in model.faces.iter().enumerate() {
        let fid = FaceId(i as u32);
        let rec = model
            .surface_rec(fid)
            .ok_or_else(|| KernelError::invalid_input("face has no surface"))?
            .clone();
        let face_cuts = cuts.get(i).cloned().unwrap_or_default();
        let pieces_2 = split_face_uv(model, fid, &rec, &face_cuts)?;
        let n = pieces_2.len();
        for (k, sh) in pieces_2.into_iter().enumerate() {
            let prov = piece_provenance(opts, &face.stable_id.0, k as u32, n > 1);
            let mut piece = poly_to_piece(&rec, face.reversed, sh, &face_cuts, prov, side)?;
            piece.source_id = face.stable_id.0.clone();
            out.push(piece);
        }
    }
    Ok(out)
}

fn piece_provenance(opts: &BooleanOptions, source: &str, k: u32, split: bool) -> Provenance {
    if opts.new_body || split {
        Provenance::DirectEdit {
            edit_id: opts.feature_id.clone(),
            sources: vec![source.to_string()],
            role: DirectEditRole::Split {
                source_face: source.to_string(),
                split_key: k.to_string(),
            },
        }
    } else {
        Provenance::DirectEdit {
            edit_id: opts.feature_id.clone(),
            sources: vec![source.to_string()],
            role: DirectEditRole::Moved,
        }
    }
}

fn split_face_uv(
    model: &Model,
    face: FaceId,
    rec: &SurfaceRec,
    cuts: &[FaceCut],
) -> Result<Vec<crate::ops::poly2::PolyShape>, KernelError> {
    let frame = rec.frame();
    let (outer, holes) = match rec {
        SurfaceRec::Plane { .. } => face_loops_2d(model, face, frame)?,
        SurfaceRec::Cylinder { .. } => cylinder_uv_loops(model, face, rec)?,
        _ => {
            if cuts.is_empty() {
                // Keep the face as a single tessellated polygon in the local frame.
                face_loops_2d(model, face, frame)?
            } else {
                return Err(KernelError::unsupported(
                    "splitting this analytic face along intersection curves is not supported",
                )
                .with_entities(vec![model.faces[face.0 as usize].stable_id.0.clone()]));
            }
        }
    };
    if cuts.is_empty() {
        return Ok(vec![crate::ops::poly2::PolyShape { outer, holes }]);
    }
    let cut2: Vec<Cut2> = cuts.iter().map(|c| c.cut2.clone()).collect();
    split_region(&outer, &holes, &cut2)
}

fn cylinder_uv_loops(
    model: &Model,
    face: FaceId,
    rec: &SurfaceRec,
) -> Result<(Vec<Point2>, Vec<Vec<Point2>>), KernelError> {
    let frame = rec.frame();
    let (u0, u1, v0, v1) = crate::ops::mass::cylinder_domain(model, face, frame)?;
    let outer = vec![
        Point2::new(u0, v0),
        Point2::new(u1, v0),
        Point2::new(u1, v1),
        Point2::new(u0, v1),
    ];
    Ok((outer, Vec::new()))
}

fn poly_to_piece(
    rec: &SurfaceRec,
    reversed: bool,
    sh: crate::ops::poly2::PolyShape,
    cuts: &[FaceCut],
    prov: Provenance,
    side: BodySide,
) -> Result<FacePiece, KernelError> {
    let outer = loop_to_edges(rec, &sh.outer, cuts)?;
    let mut holes = Vec::new();
    for h in &sh.holes {
        holes.push(loop_to_edges(rec, h, cuts)?);
    }
    Ok(FacePiece {
        surface: rec.clone(),
        reversed,
        outer,
        holes,
        provenance: prov,
        source_id: String::new(),
        side,
    })
}

fn loop_to_edges(
    rec: &SurfaceRec,
    pts: &[Point2],
    cuts: &[FaceCut],
) -> Result<Vec<EdgeSpec>, KernelError> {
    if pts.len() < 1 {
        return Err(KernelError::degenerate("empty loop"));
    }
    // Restore a full circle/ellipse if every vertex lies on an exact cut.
    if let Some(exact) = matching_exact_loop(rec, pts, cuts) {
        let p0 = eval_on_surface(rec, pts[0]);
        return Ok(vec![EdgeSpec {
            start: p0,
            end: p0,
            curve: Some(exact),
            t_start: 0.0,
            t_end: TAU,
        }]);
    }
    let n = pts.len();
    let mut edges = Vec::with_capacity(n);
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        let pa = eval_on_surface(rec, a);
        let pb = eval_on_surface(rec, b);
        let exact = matching_exact_segment(rec, pa, pb, cuts);
        let (curve, t0, t1) = if let Some(c) = exact {
            (Some(c.clone()), 0.0, param_span(&c, pa, pb))
        } else {
            (CurveRec::line(pa, pb), 0.0, pa.distance(pb))
        };
        edges.push(EdgeSpec {
            start: pa,
            end: pb,
            curve,
            t_start: t0,
            t_end: t1,
        });
    }
    Ok(edges)
}

fn matching_exact_loop(rec: &SurfaceRec, pts: &[Point2], cuts: &[FaceCut]) -> Option<CurveRec> {
    for c in cuts {
        let Some(exact) = &c.exact else { continue };
        if !c.cut2.closed {
            continue;
        }
        if pts
            .iter()
            .all(|p| on_curve(exact, eval_on_surface(rec, *p)))
        {
            return Some(exact.clone());
        }
    }
    None
}

fn matching_exact_segment<'a>(
    rec: &SurfaceRec,
    a: Point3,
    b: Point3,
    cuts: &'a [FaceCut],
) -> Option<&'a CurveRec> {
    let _ = rec;
    for c in cuts {
        let Some(exact) = &c.exact else { continue };
        if on_curve(exact, a) && on_curve(exact, b) {
            return Some(exact);
        }
    }
    None
}

fn on_curve(c: &CurveRec, p: Point3) -> bool {
    match c {
        CurveRec::Line { origin, direction } => {
            let o = Point3::new(origin[0], origin[1], origin[2]);
            let d = Vec3::new(direction[0], direction[1], direction[2]);
            let q = p - o;
            let t = q.dot(d);
            let proj = o + d * t;
            proj.distance(p) <= MODEL_TOL_MM * 50.0
        }
        CurveRec::Circle { radius, .. } | CurveRec::Arc { radius, .. } => {
            let Some(f) = c.frame() else {
                return false;
            };
            let q = p - f.origin;
            let ax = q.dot(f.z_dir).abs();
            let r = (q - f.z_dir * q.dot(f.z_dir)).length();
            ax <= MODEL_TOL_MM * 50.0 && (r - *radius).abs() <= MODEL_TOL_MM * 50.0
        }
        CurveRec::Ellipse {
            x_radius, y_radius, ..
        } => {
            let Some(f) = c.frame() else {
                return false;
            };
            let q = p - f.origin;
            if q.dot(f.z_dir).abs() > MODEL_TOL_MM * 50.0 {
                return false;
            }
            let x = q.dot(f.x_dir) / *x_radius;
            let y = q.dot(f.y_dir) / *y_radius;
            (x * x + y * y - 1.0).abs() <= 0.05
        }
        CurveRec::Nurbs { .. } => c.as_nurbs().is_some_and(|n| {
            let (t0, t1) = n.param_range();
            (0..=16).any(|i| {
                let t = t0 + (t1 - t0) * (i as f64 / 16.0);
                n.eval(t).distance(p) <= MODEL_TOL_MM * 50.0
            })
        }),
    }
}

fn param_span(c: &CurveRec, a: Point3, b: Point3) -> f64 {
    match c {
        CurveRec::Line { .. } => a.distance(b),
        CurveRec::Circle { .. } | CurveRec::Arc { .. } | CurveRec::Ellipse { .. } => {
            if let Some(f) = c.frame() {
                let qa = a - f.origin;
                let qb = b - f.origin;
                let ua = qa.dot(f.y_dir).atan2(qa.dot(f.x_dir));
                let ub = qb.dot(f.y_dir).atan2(qb.dot(f.x_dir));
                let mut d = ub - ua;
                if d.abs() < ANGLE_TOL_RAD {
                    d = TAU;
                }
                d
            } else {
                a.distance(b)
            }
        }
        CurveRec::Nurbs { .. } => a.distance(b),
    }
}

fn eval_on_surface(rec: &SurfaceRec, uv: Point2) -> Point3 {
    match rec {
        SurfaceRec::Cylinder { .. } | SurfaceRec::Cone { .. } | SurfaceRec::Nurbs { .. } => {
            rec.as_surface().eval(uv.x, uv.y)
        }
        _ => rec.frame().to_world(uv),
    }
}

fn piece_sample(piece: &FacePiece) -> Result<Point3, KernelError> {
    if piece.outer.is_empty() {
        return Err(KernelError::degenerate("empty face piece"));
    }
    let mut pts: Vec<Point3> = piece.outer.iter().map(|e| e.start).collect();
    pts.dedup_by(|a, b| a.distance(*b) <= MODEL_TOL_MM);
    if pts.len() >= 3 {
        // Centroid of the first triangle that has positive area, so the
        // sample sits in the face interior rather than on an intersection.
        for i in 1..pts.len().saturating_sub(1) {
            let a = pts[0];
            let b = pts[i];
            let c = pts[i + 1];
            let ab = b - a;
            let ac = c - a;
            if ab.cross(ac).length() > MODEL_TOL_MM * 20.0 {
                return Ok(Point3::new(
                    (a.x + b.x + c.x) / 3.0,
                    (a.y + b.y + c.y) / 3.0,
                    (a.z + b.z + c.z) / 3.0,
                ));
            }
        }
        let a = pts[0];
        let b = pts[1];
        let c = pts[2];
        return Ok(Point3::new(
            (a.x + b.x + c.x) / 3.0,
            (a.y + b.y + c.y) / 3.0,
            (a.z + b.z + c.z) / 3.0,
        ));
    }
    Ok(piece.outer[0].start)
}

fn surface_outward(rec: &SurfaceRec, reversed: bool, at: Point3) -> Vec3 {
    let n = match rec {
        SurfaceRec::Plane { .. } => rec.frame().z_dir,
        SurfaceRec::Cylinder { .. } => {
            let f = rec.frame();
            let q = at - f.origin;
            let radial = q - f.z_dir * q.dot(f.z_dir);
            radial.normalized().unwrap_or(f.x_dir)
        }
        _ => rec.as_surface().normal(0.0, 0.0),
    };
    if reversed {
        -n
    } else {
        n
    }
}

fn nearest_same_normal(other: &Model, at: Point3, n: Vec3) -> Result<bool, KernelError> {
    let mut best = None;
    for i in 0..other.faces.len() {
        let fid = FaceId(i as u32);
        if crate::ops::boolean::classify::point_on_face(other, fid, at)? {
            let on = face_outward_normal(other, fid, at)?;
            let score = n.dot(on).abs();
            if best.map(|(s, _)| score > s).unwrap_or(true) {
                best = Some((score, same_normal(n, on)));
            }
        }
    }
    Ok(best.map(|(_, s)| s).unwrap_or(true))
}

/// Returns `Some(reverse)` if the piece is kept.
fn keep_piece(op: BoolOp, side: BodySide, cls: SolidClass, on_same: bool) -> Option<bool> {
    match (op, side, cls) {
        (BoolOp::Union, _, SolidClass::Out) => Some(false),
        (BoolOp::Union, _, SolidClass::In) => None,
        (BoolOp::Union, BodySide::A, SolidClass::On) if on_same => Some(false),
        (BoolOp::Union, BodySide::A, SolidClass::On) => None, // opposite: internal
        (BoolOp::Union, BodySide::B, SolidClass::On) => None,

        (BoolOp::Intersect, _, SolidClass::In) => Some(false),
        (BoolOp::Intersect, _, SolidClass::Out) => None,
        (BoolOp::Intersect, BodySide::A, SolidClass::On) if on_same => Some(false),
        (BoolOp::Intersect, _, SolidClass::On) => None,

        (BoolOp::Difference, BodySide::A, SolidClass::Out) => Some(false),
        (BoolOp::Difference, BodySide::A, SolidClass::In) => None,
        (BoolOp::Difference, BodySide::A, SolidClass::On) if on_same => None,
        (BoolOp::Difference, BodySide::A, SolidClass::On) => Some(false),
        (BoolOp::Difference, BodySide::B, SolidClass::In) => Some(true),
        (BoolOp::Difference, BodySide::B, SolidClass::Out) => None,
        (BoolOp::Difference, BodySide::B, SolidClass::On) => None,

        (BoolOp::Xor, BodySide::A, SolidClass::Out) => Some(false),
        (BoolOp::Xor, BodySide::B, SolidClass::Out) => Some(false),
        (BoolOp::Xor, _, SolidClass::In) => None,
        (BoolOp::Xor, BodySide::A, SolidClass::On) if !on_same => Some(false),
        (BoolOp::Xor, _, SolidClass::On) => None,
    }
}

fn reverse_loops(p: &mut FacePiece) {
    p.outer.reverse();
    for e in &mut p.outer {
        std::mem::swap(&mut e.start, &mut e.end);
        std::mem::swap(&mut e.t_start, &mut e.t_end);
    }
    for h in &mut p.holes {
        h.reverse();
        for e in h {
            std::mem::swap(&mut e.start, &mut e.end);
            std::mem::swap(&mut e.t_start, &mut e.t_end);
        }
    }
}

pub(crate) fn split_model_pub(
    model: &Model,
    tool: &Model,
    opts: &BooleanOptions,
) -> Result<Vec<FacePiece>, KernelError> {
    split_one(model, tool, opts, BodySide::A)
}

pub(crate) fn split_model_with_cuts(
    model: &Model,
    cuts: &[Vec<FaceCut>],
    side: BodySide,
    opts: &BooleanOptions,
) -> Result<Vec<FacePiece>, KernelError> {
    split_model(model, cuts, side, opts)
}
