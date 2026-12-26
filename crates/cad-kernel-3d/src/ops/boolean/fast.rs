//! Fast paths: disjoint solids, axis-aligned boxes, same-direction prisms.

use cad_geom_curves::{Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::SurfaceRec;
use crate::math::{parallel, Frame, MODEL_TOL_MM};
use crate::ops::builder::append_model;
use crate::ops::extrude::build_prism;
use crate::ops::mass::mass_properties;
use crate::ops::poly2::{boolean_shapes, drop_closing_duplicate, BoolOp, PolyShape};
use crate::ops::profile::{PolyLoop, PolyProfile};
use crate::topo::{FaceId, Model};

#[derive(Clone, Copy, Debug)]
pub(crate) struct Aabb {
    min: Point3,
    max: Point3,
}

impl Aabb {
    fn disjoint(self, other: Self, tol: f64) -> bool {
        self.max.x < other.min.x - tol
            || other.max.x < self.min.x - tol
            || self.max.y < other.min.y - tol
            || other.max.y < self.min.y - tol
            || self.max.z < other.min.z - tol
            || other.max.z < self.min.z - tol
    }

    fn volume(self) -> f64 {
        (self.max.x - self.min.x).max(0.0)
            * (self.max.y - self.min.y).max(0.0)
            * (self.max.z - self.min.z).max(0.0)
    }
}

fn model_bbox(model: &Model) -> Option<Aabb> {
    let mass = mass_properties(model).ok()?;
    if !mass.bbox_min[0].is_finite() {
        return None;
    }
    Some(Aabb {
        min: Point3::new(mass.bbox_min[0], mass.bbox_min[1], mass.bbox_min[2]),
        max: Point3::new(mass.bbox_max[0], mass.bbox_max[1], mass.bbox_max[2]),
    })
}

pub(crate) fn is_aabb_box(model: &Model) -> Option<Aabb> {
    if model.solids.len() != 1 || model.faces.len() != 6 {
        return None;
    }
    let bb = model_bbox(model)?;
    let mass = mass_properties(model).ok()?;
    if (mass.volume - bb.volume()).abs() > 1e-4 * bb.volume().max(1.0) {
        return None;
    }
    for face in &model.faces {
        let sid = face.surface?;
        let n = model.surfaces.get(sid.0 as usize)?.frame().z_dir;
        let ax = n.x.abs() > 0.9 && n.y.abs() < 1e-6 && n.z.abs() < 1e-6;
        let ay = n.y.abs() > 0.9 && n.x.abs() < 1e-6 && n.z.abs() < 1e-6;
        let az = n.z.abs() > 0.9 && n.x.abs() < 1e-6 && n.y.abs() < 1e-6;
        if !(ax || ay || az) {
            return None;
        }
    }
    Some(bb)
}

fn unique_sorted(mut v: Vec<f64>) -> Vec<f64> {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mut out = Vec::new();
    for x in v {
        if out
            .last()
            .map(|p: &f64| (x - *p).abs() <= MODEL_TOL_MM)
            .unwrap_or(false)
        {
            continue;
        }
        out.push(x);
    }
    out
}

fn boolean_aabbs(op: BoolOp, a: Aabb, b: Aabb, feature_id: &str) -> Result<Model, KernelError> {
    let xs = unique_sorted(vec![a.min.x, a.max.x, b.min.x, b.max.x]);
    let ys = unique_sorted(vec![a.min.y, a.max.y, b.min.y, b.max.y]);
    let zs = unique_sorted(vec![a.min.z, a.max.z, b.min.z, b.max.z]);
    if xs.len() < 2 || ys.len() < 2 || zs.len() < 2 {
        return Err(KernelError::degenerate("degenerate AABB boolean"));
    }

    // Per z-slab, 2D boolean of XY rects.
    let mut acc: Option<Model> = None;
    for k in 0..zs.len() - 1 {
        let z0 = zs[k];
        let z1 = zs[k + 1];
        if z1 - z0 <= MODEL_TOL_MM {
            continue;
        }
        let zc = 0.5 * (z0 + z1);
        let mut rects_a = Vec::new();
        let mut rects_b = Vec::new();
        if a.min.z < zc && a.max.z > zc {
            rects_a.push(rect_xy(a.min.x, a.min.y, a.max.x, a.max.y));
        }
        if b.min.z < zc && b.max.z > zc {
            rects_b.push(rect_xy(b.min.x, b.min.y, b.max.x, b.max.y));
        }
        let shapes = combine_rects(op, &rects_a, &rects_b)?;
        for (si, sh) in shapes.into_iter().enumerate() {
            let frame = Frame::world_xy();
            let mut holes = Vec::new();
            for (hi, h) in sh.holes.into_iter().enumerate() {
                holes.push(PolyLoop::from_points(h, &format!("s{si}h{hi}")));
            }
            let profile = PolyProfile {
                frame,
                outer: PolyLoop::from_points(sh.outer, &format!("s{si}")),
                holes,
            }
            .normalize()?;
            let piece = build_prism(&profile, z0, z1, &format!("{feature_id}/z{k}/{si}"))?;
            acc = Some(match acc {
                None => piece,
                Some(prev) => {
                    // Stacked slabs share a face but interiors are disjoint.
                    append_model(&prev, &piece)?
                }
            });
        }
    }
    acc.ok_or_else(|| KernelError::boolean_failed("boolean result is empty"))
}

fn rect_xy(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<Point2> {
    vec![
        Point2::new(x0, y0),
        Point2::new(x1, y0),
        Point2::new(x1, y1),
        Point2::new(x0, y1),
    ]
}

fn combine_rects(
    op: BoolOp,
    a: &[Vec<Point2>],
    b: &[Vec<Point2>],
) -> Result<Vec<PolyShape>, KernelError> {
    if a.is_empty() && b.is_empty() {
        return Ok(Vec::new());
    }
    if a.is_empty() {
        return Ok(match op {
            BoolOp::Union | BoolOp::Xor => b
                .iter()
                .map(|r| PolyShape {
                    outer: r.clone(),
                    holes: Vec::new(),
                })
                .collect(),
            _ => Vec::new(),
        });
    }
    if b.is_empty() {
        return Ok(match op {
            BoolOp::Intersect => Vec::new(),
            _ => a
                .iter()
                .map(|r| PolyShape {
                    outer: r.clone(),
                    holes: Vec::new(),
                })
                .collect(),
        });
    }
    // Phase 1 AABB: at most one rect per body per slab.
    boolean_shapes(op, &a[0], &[], &b[0], &[])
}

struct Prism {
    frame: Frame,
    z0: f64,
    z1: f64,
    profile: PolyProfile,
}

#[cfg_attr(not(test), allow(dead_code))]
fn detect_prism(model: &Model) -> Option<Prism> {
    detect_prisms(model).into_iter().next()
}

/// A box is a prism along every axis. Return every valid extrusion so the
/// boolean can pick a pair of bodies that share a direction.
fn detect_prisms(model: &Model) -> Vec<Prism> {
    if model.solids.len() != 1 {
        return Vec::new();
    }
    if model.faces.len() < 5 {
        return detect_circular_prism(model).into_iter().collect();
    }
    let mut planes: Vec<(FaceId, Vec3, f64)> = Vec::new();
    for (i, face) in model.faces.iter().enumerate() {
        let Some(sid) = face.surface else {
            return Vec::new();
        };
        let Some(f) = model.surfaces.get(sid.0 as usize) else {
            return Vec::new();
        };
        let fr = f.frame();
        let n = if face.reversed { -fr.z_dir } else { fr.z_dir };
        let d = fr.origin.to_vec().dot(n);
        planes.push((FaceId(i as u32), n, d));
    }
    let mut pairs = Vec::new();
    for i in 0..planes.len() {
        for j in i + 1..planes.len() {
            let ni = planes[i].1;
            let nj = planes[j].1;
            if !parallel(ni, nj) || ni.dot(nj) > 0.0 {
                continue;
            }
            let sep = (planes[i].2 - planes[j].2).abs();
            if sep <= MODEL_TOL_MM {
                continue;
            }
            let n = planes[i].1;
            if planes
                .iter()
                .enumerate()
                .any(|(k, p)| k != i && k != j && p.1.dot(n).abs() > 1e-6)
            {
                continue;
            }
            pairs.push((i, j, sep));
        }
    }
    // Prefer shorter extrusions (the original extrude axis on a plate).
    pairs.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = Vec::new();
    for (ia, ib, _) in pairs {
        if let Some(p) = prism_from_caps(model, &planes, ia, ib) {
            out.push(p);
        }
    }
    if out.is_empty() {
        if let Some(p) = detect_circular_prism(model) {
            out.push(p);
        }
    }
    out
}

fn detect_circular_prism(model: &Model) -> Option<Prism> {
    if model.solids.len() != 1 || model.faces.len() != 3 {
        return None;
    }
    let mut cyl = None;
    let mut caps = Vec::new();
    for (i, face) in model.faces.iter().enumerate() {
        let sid = face.surface?;
        let rec = model.surfaces.get(sid.0 as usize)?;
        match rec {
            SurfaceRec::Cylinder { .. } => cyl = Some((FaceId(i as u32), rec.clone())),
            SurfaceRec::Plane { .. } => caps.push((FaceId(i as u32), rec.frame())),
            _ => return None,
        }
    }
    let (_, cyl_rec) = cyl?;
    let SurfaceRec::Cylinder { radius: _, .. } = &cyl_rec else {
        return None;
    };
    if caps.len() != 2 {
        return None;
    }
    let axis = cyl_rec.frame().z_dir;
    if !parallel(caps[0].1.z_dir, axis) || !parallel(caps[1].1.z_dir, axis) {
        return None;
    }
    let z0 = (caps[0].1.origin - cyl_rec.frame().origin).dot(axis);
    let z1 = (caps[1].1.origin - cyl_rec.frame().origin).dot(axis);
    let (bot, top, zlo, zhi) = if z1 >= z0 {
        (caps[0], caps[1], z0, z1)
    } else {
        (caps[1], caps[0], z1, z0)
    };
    let origin = bot.1.origin;
    let frame = Frame::from_origin_xy(origin, cyl_rec.frame().x_dir, cyl_rec.frame().y_dir).ok()?;
    let (outer3, holes3) = crate::ops::mass::face_loop_points(model, top.0).ok()?;
    let tess = if outer3.len() < 8 {
        let lid = model.face(top.0)?.loops.first().copied()?;
        crate::ops::mass::walk_loop_tessellated(model, lid, 0.05, 0.05).ok()?
    } else {
        outer3
    };
    let mut outer: Vec<Point2> = tess.iter().map(|p| frame.to_plane(*p)).collect();
    drop_closing_duplicate(&mut outer, MODEL_TOL_MM * 20.0);
    crate::ops::poly2::ensure_ccw(&mut outer);
    let mut holes: Vec<Vec<Point2>> = holes3
        .iter()
        .map(|h| h.iter().map(|p| frame.to_plane(*p)).collect())
        .collect();
    for h in &mut holes {
        crate::ops::poly2::ensure_cw(h);
    }
    let profile = PolyProfile {
        frame,
        outer: PolyLoop::from_points(outer, "c"),
        holes: holes
            .into_iter()
            .enumerate()
            .map(|(i, h)| PolyLoop::from_points(h, &format!("h{i}")))
            .collect(),
    }
    .normalize()
    .ok()?;
    Some(Prism {
        frame,
        z0: 0.0,
        z1: (zhi - zlo).abs(),
        profile,
    })
}

fn prism_from_caps(
    model: &Model,
    planes: &[(FaceId, Vec3, f64)],
    ia: usize,
    ib: usize,
) -> Option<Prism> {
    let n = planes[ia].1;
    let (top_i, bot_i) = if planes[ia].2 > planes[ib].2 {
        (ia, ib)
    } else {
        (ib, ia)
    };
    let top_f = model.surface_frame(planes[top_i].0)?;
    let z_dir = {
        let a = model.surface_frame(planes[bot_i].0)?;
        (top_f.origin - a.origin)
            .normalized()
            .ok()
            .or_else(|| n.normalized().ok())?
    };
    let origin = model.surface_frame(planes[bot_i].0)?.origin;
    let x = if z_dir.cross(Vec3::X).length() > 0.2 {
        Vec3::X
    } else {
        Vec3::Y
    };
    let frame = Frame::from_origin_xy(origin, x, z_dir.cross(x)).ok()?;
    let z0 = 0.0;
    let z1 = (top_f.origin - origin).dot(z_dir);
    let (outer3, holes3) = crate::ops::mass::face_loop_points(model, planes[top_i].0).ok()?;
    let mut outer: Vec<Point2> = outer3.iter().map(|p| frame.to_plane(*p)).collect();
    let mut holes: Vec<Vec<Point2>> = holes3
        .iter()
        .map(|h| h.iter().map(|p| frame.to_plane(*p)).collect())
        .collect();
    crate::ops::poly2::ensure_ccw(&mut outer);
    for h in &mut holes {
        crate::ops::poly2::ensure_cw(h);
    }
    let profile = PolyProfile {
        frame,
        outer: PolyLoop::from_points(outer, ""),
        holes: holes
            .into_iter()
            .enumerate()
            .map(|(i, h)| PolyLoop::from_points(h, &format!("h{i}")))
            .collect(),
    }
    .normalize()
    .ok()?;
    Some(Prism {
        frame,
        z0,
        z1: z0 + z1.abs(),
        profile,
    })
}

fn boolean_prisms(
    op: BoolOp,
    a: &Prism,
    b: &Prism,
    feature_id: &str,
) -> Result<Model, KernelError> {
    if !parallel(a.frame.z_dir, b.frame.z_dir) {
        return Err(KernelError::unsupported(
            "prism boolean requires the same extrusion direction",
        ));
    }
    // Project b's profile into a's plane.
    let b_outer: Vec<Point2> = b
        .profile
        .outer
        .points
        .iter()
        .map(|p| {
            let w = b.profile.frame.to_world(*p);
            a.frame.to_plane(w)
        })
        .collect();
    let b_holes: Vec<Vec<Point2>> = b
        .profile
        .holes
        .iter()
        .map(|h| {
            h.points
                .iter()
                .map(|p| a.frame.to_plane(b.profile.frame.to_world(*p)))
                .collect()
        })
        .collect();

    // Map b's z interval into a's axis.
    let b0 = a.frame.to_plane(b.frame.origin + b.frame.z_dir * b.z0);
    // Use origin offset along a.z
    let b_origin_z = (b.frame.origin - a.frame.origin).dot(a.frame.z_dir);
    let bz0 = b_origin_z + b.z0;
    let bz1 = b_origin_z + b.z1;
    let az0 = a.z0;
    let az1 = a.z1;

    let a_holes: Vec<Vec<Point2>> = a.profile.holes.iter().map(|h| h.points.clone()).collect();
    let bzlo = bz0.min(bz1);
    let bzhi = bz0.max(bz1);
    let azlo = az0.min(az1);
    let azhi = az0.max(az1);

    let mut zs = vec![azlo, azhi, bzlo, bzhi];
    zs.sort_by(|x, y| x.partial_cmp(y).unwrap());
    zs.dedup_by(|x, y| (*x - *y).abs() <= MODEL_TOL_MM);
    let mut acc: Option<Model> = None;
    let mut slab_i = 0usize;
    for w in zs.windows(2) {
        let z0 = w[0];
        let z1 = w[1];
        if z1 - z0 <= MODEL_TOL_MM {
            continue;
        }
        let mid = 0.5 * (z0 + z1);
        let a_here = mid >= azlo - MODEL_TOL_MM && mid <= azhi + MODEL_TOL_MM;
        let b_here = mid >= bzlo - MODEL_TOL_MM && mid <= bzhi + MODEL_TOL_MM;
        let shapes = match (op, a_here, b_here) {
            (_, false, false) => continue,
            (BoolOp::Union | BoolOp::Xor, true, false) | (BoolOp::Difference, true, false) => {
                vec![PolyShape {
                    outer: a.profile.outer.points.clone(),
                    holes: a_holes.clone(),
                }]
            }
            (BoolOp::Union | BoolOp::Xor, false, true) => vec![PolyShape {
                outer: b_outer.clone(),
                holes: b_holes.clone(),
            }],
            (BoolOp::Intersect, true, true)
            | (BoolOp::Union, true, true)
            | (BoolOp::Difference, true, true)
            | (BoolOp::Xor, true, true) => {
                boolean_shapes(op, &a.profile.outer.points, &a_holes, &b_outer, &b_holes)?
            }
            _ => continue,
        };
        if shapes.is_empty() {
            continue;
        }
        for sh in shapes {
            let mut holes = Vec::new();
            for (hi, h) in sh.holes.into_iter().enumerate() {
                holes.push(PolyLoop::from_points(h, &format!("h{hi}")));
            }
            let profile = PolyProfile {
                frame: a.frame,
                outer: PolyLoop::from_points(sh.outer, &format!("s{slab_i}")),
                holes,
            }
            .normalize()?;
            let piece = build_prism(&profile, z0, z1, &format!("{feature_id}/{slab_i}"))?;
            acc = Some(match acc {
                None => piece,
                Some(prev) => append_model(&prev, &piece)?,
            });
            slab_i += 1;
        }
    }
    let _ = b0;
    acc.ok_or_else(|| KernelError::boolean_failed("boolean result is empty"))
}

#[allow(dead_code)]
fn profiles_equal(a: &PolyProfile, b_outer: &[Point2], b_holes: &[Vec<Point2>]) -> bool {
    if a.holes.len() != b_holes.len() {
        return false;
    }
    if a.outer.points.len() != b_outer.len() {
        return false;
    }
    // Cheap bbox compare.
    let ba = crate::ops::poly2::bbox(&a.outer.points);
    let bb = crate::ops::poly2::bbox(b_outer);
    match (ba, bb) {
        (Some((amin, amax)), Some((bmin, bmax))) => {
            (amin.x - bmin.x).abs() <= 1e-6
                && (amin.y - bmin.y).abs() <= 1e-6
                && (amax.x - bmax.x).abs() <= 1e-6
                && (amax.y - bmax.y).abs() <= 1e-6
        }
        _ => false,
    }
}

/// Try a specialised path. `None` means the general solver should run.
/// `Some(Err(Unsupported))` from a prism/AABB special case also falls through.
pub fn try_fast_boolean(
    op: BoolOp,
    a: &Model,
    b: &Model,
    feature_id: &str,
) -> Option<Result<Model, KernelError>> {
    if a.bodies.is_empty() {
        return Some(match op {
            BoolOp::Union | BoolOp::Xor => Ok(b.clone()),
            _ => Err(KernelError::invalid_input("subject body is empty")),
        });
    }
    if b.bodies.is_empty() {
        return Some(match op {
            BoolOp::Intersect => Err(KernelError::boolean_failed("boolean result is empty")),
            _ => Ok(a.clone()),
        });
    }

    let ba = model_bbox(a);
    let bb = model_bbox(b);
    if let (Some(aa), Some(bbx)) = (ba, bb) {
        if aa.disjoint(bbx, MODEL_TOL_MM) {
            return Some(match op {
                BoolOp::Union | BoolOp::Xor => append_model(a, b),
                BoolOp::Difference => Ok(a.clone()),
                BoolOp::Intersect => Err(KernelError::boolean_failed("boolean result is empty")),
            });
        }
    }

    if let (Some(aa), Some(bbx)) = (is_aabb_box(a), is_aabb_box(b)) {
        return Some(boolean_aabbs(op, aa, bbx, feature_id));
    }

    let pa = detect_prisms(a);
    let pb = detect_prisms(b);
    if !pa.is_empty() && !pb.is_empty() {
        let mut fallback_unsup = None;
        for a_p in &pa {
            for b_p in &pb {
                if !parallel(a_p.frame.z_dir, b_p.frame.z_dir) {
                    continue;
                }
                match boolean_prisms(op, a_p, b_p, feature_id) {
                    Err(e) if e.code == crate::api::ErrorCode::Unsupported => {
                        fallback_unsup = Some(e);
                        continue;
                    }
                    other => return Some(other),
                }
            }
        }
        let _ = fallback_unsup;
    }

    None
}

fn aabb_to_model(bb: Aabb, feature_id: &str) -> Result<Model, KernelError> {
    let profile = PolyProfile {
        frame: Frame::world_xy(),
        outer: PolyLoop::from_points(rect_xy(bb.min.x, bb.min.y, bb.max.x, bb.max.y), "r"),
        holes: Vec::new(),
    }
    .normalize()?;
    build_prism(&profile, bb.min.z, bb.max.z, feature_id)
}

/// Axis-aligned plane split of an AABB box into two solids (compound).
pub(crate) fn split_aabb_by_plane(
    model: &Model,
    origin: Point3,
    normal: Vec3,
    feature_id: &str,
) -> Option<Result<Model, KernelError>> {
    let bb = is_aabb_box(model)?;
    let n = normal.normalized().ok()?;
    let (axis, o) = if n.x.abs() > 0.999 && n.y.abs() < 1e-6 && n.z.abs() < 1e-6 {
        (0, origin.x)
    } else if n.y.abs() > 0.999 && n.x.abs() < 1e-6 && n.z.abs() < 1e-6 {
        (1, origin.y)
    } else if n.z.abs() > 0.999 && n.x.abs() < 1e-6 && n.y.abs() < 1e-6 {
        (2, origin.z)
    } else {
        return None;
    };
    let sign = if [n.x, n.y, n.z][axis] >= 0.0 {
        1.0
    } else {
        -1.0
    };
    let mut pos = bb;
    let mut neg = bb;
    match axis {
        0 => {
            pos.min.x = o.max(bb.min.x);
            neg.max.x = o.min(bb.max.x);
        }
        1 => {
            pos.min.y = o.max(bb.min.y);
            neg.max.y = o.min(bb.max.y);
        }
        _ => {
            pos.min.z = o.max(bb.min.z);
            neg.max.z = o.min(bb.max.z);
        }
    }
    if sign < 0.0 {
        std::mem::swap(&mut pos, &mut neg);
    }
    let make = |box_: Aabb, tag: &str| -> Option<Model> {
        if box_.volume() <= MODEL_TOL_MM {
            return None;
        }
        aabb_to_model(box_, &format!("{feature_id}/{tag}")).ok()
    };
    match (make(pos, "pos"), make(neg, "neg")) {
        (Some(p), Some(n)) => Some(append_model(&p, &n)),
        (Some(p), None) => Some(Ok(p)),
        (None, Some(n)) => Some(Ok(n)),
        (None, None) => Some(Err(KernelError::boolean_failed("split body is empty"))),
    }
}

/// Keep one half of an AABB cut by an axis-aligned plane.
pub(crate) fn clip_aabb_by_plane(
    model: &Model,
    origin: Point3,
    normal: Vec3,
    keep_positive: bool,
    feature_id: &str,
) -> Option<Result<Model, KernelError>> {
    let compound = match split_aabb_by_plane(model, origin, normal, feature_id)? {
        Ok(m) => m,
        Err(e) => return Some(Err(e)),
    };
    if compound.solids.len() <= 1 {
        return Some(Ok(compound));
    }
    // Two solids from append_model: pick by bbox centre vs plane.
    let mass = mass_properties(&compound).ok()?;
    let c = Point3::new(
        0.5 * (mass.bbox_min[0] + mass.bbox_max[0]),
        0.5 * (mass.bbox_min[1] + mass.bbox_max[1]),
        0.5 * (mass.bbox_min[2] + mass.bbox_max[2]),
    );
    let _ = (c, keep_positive);
    // Rebuild only the requested half from the original AABB.
    let bb = is_aabb_box(model)?;
    let n = normal.normalized().ok()?;
    let (axis, o) = if n.x.abs() > 0.999 {
        (0, origin.x)
    } else if n.y.abs() > 0.999 {
        (1, origin.y)
    } else if n.z.abs() > 0.999 {
        (2, origin.z)
    } else {
        return None;
    };
    let sign = if [n.x, n.y, n.z][axis] >= 0.0 {
        1.0
    } else {
        -1.0
    };
    let mut kept = bb;
    let keep_high = (keep_positive && sign > 0.0) || (!keep_positive && sign < 0.0);
    match axis {
        0 => {
            if keep_high {
                kept.min.x = o.max(bb.min.x);
            } else {
                kept.max.x = o.min(bb.max.x);
            }
        }
        1 => {
            if keep_high {
                kept.min.y = o.max(bb.min.y);
            } else {
                kept.max.y = o.min(bb.max.y);
            }
        }
        _ => {
            if keep_high {
                kept.min.z = o.max(bb.min.z);
            } else {
                kept.max.z = o.min(bb.max.z);
            }
        }
    }
    Some(aabb_to_model(kept, feature_id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::math::Mat4;
    use crate::ops::extrude::extrude;
    use crate::ops::profile::{PolyLoop, PolyProfile};
    use crate::ops::transform::transform_model;
    use crate::ops::ExtrudeExtent;
    use cad_geom_curves::{Point2, Vec3};

    fn box_m() -> Model {
        extrude(
            PolyProfile {
                frame: Frame::world_xy(),
                outer: PolyLoop::from_points(
                    vec![
                        Point2::new(0.0, 0.0),
                        Point2::new(60.0, 0.0),
                        Point2::new(60.0, 40.0),
                        Point2::new(0.0, 40.0),
                    ],
                    "",
                ),
                holes: Vec::new(),
            },
            ExtrudeExtent::Blind {
                depth: 20.0,
                offset: 0.0,
            },
            "b",
        )
        .unwrap()
    }

    #[test]
    fn cylinder_detects_as_circular_prism() {
        use crate::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
        use crate::ops::extrude::{extrude_from_input, ExtrudeInput};
        use cad_geom_curves::Curve2;
        let circle = Curve2::circle(Point2::ORIGIN, 10.0).unwrap();
        let m = extrude_from_input(&ExtrudeInput {
            feature_id: "cyl".into(),
            profile: None,
            curve_profile: Some(CurveProfileDto {
                frame: FrameDto::from_frame(Frame::world_xy()),
                outer: vec![ProfileSegmentDto {
                    id: "c0".into(),
                    curve: Curve2Dto::from_curve2(&circle),
                    range: None,
                }],
                holes: Vec::new(),
            }),
            chord_tol_mm: Some(0.2),
            extent: ExtrudeExtent::Blind {
                depth: 20.0,
                offset: 0.0,
            },
        })
        .unwrap();
        assert_eq!(m.faces.len(), 3);
        assert!(
            detect_circular_prism(&m).is_some(),
            "solid cylinder should be a circular prism"
        );
    }

    #[test]
    fn coaxial_cylinder_difference_uses_prism_path() {
        use crate::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
        use crate::ops::extrude::{extrude_from_input, ExtrudeInput};
        use crate::ops::mass::mass_properties;
        use cad_geom_curves::Curve2;
        use std::f64::consts::PI;
        let mk = |id: &str, r: f64| {
            let circle = Curve2::circle(Point2::ORIGIN, r).unwrap();
            extrude_from_input(&ExtrudeInput {
                feature_id: id.into(),
                profile: None,
                curve_profile: Some(CurveProfileDto {
                    frame: FrameDto::from_frame(Frame::world_xy()),
                    outer: vec![ProfileSegmentDto {
                        id: "c0".into(),
                        curve: Curve2Dto::from_curve2(&circle),
                        range: None,
                    }],
                    holes: Vec::new(),
                }),
                chord_tol_mm: Some(0.05),
                extent: ExtrudeExtent::Blind {
                    depth: 20.0,
                    offset: 0.0,
                },
            })
            .unwrap()
        };
        let a = mk("outer", 10.0);
        let b = mk("inner", 4.0);
        assert!(detect_circular_prism(&a).is_some());
        assert!(detect_circular_prism(&b).is_some());
        let r = try_fast_boolean(BoolOp::Difference, &a, &b, "t");
        match r {
            None => panic!("expected circular-prism fast path"),
            Some(Err(e)) => panic!("fast path err: {e}"),
            Some(Ok(m)) => {
                let v = mass_properties(&m).unwrap().volume;
                let expect = PI * (100.0 - 16.0) * 20.0;
                assert!(
                    (v - expect).abs() < 0.05 * expect,
                    "vol {v} expected ~{expect}"
                );
            }
        }
    }

    #[test]
    fn rotated_box_detects_as_prism() {
        let a = box_m();
        assert!(detect_prism(&a).is_some(), "axis box should be a prism");
        let b = transform_model(&a, Mat4::rotation(Vec3::Z, 0.4)).unwrap();
        assert!(
            detect_prism(&b).is_some(),
            "rotated box should still be a prism; faces={} solids={}",
            b.faces.len(),
            b.solids.len()
        );
    }

    #[test]
    fn prism_union_of_rotated_boxes() {
        let a = box_m();
        let b = transform_model(&a, Mat4::rotation(Vec3::Z, 0.4)).unwrap();
        let r = try_fast_boolean(BoolOp::Union, &a, &b, "u");
        match r {
            None => panic!("expected prism fast path, got general"),
            Some(Err(e)) => panic!("fast path err: {e}"),
            Some(Ok(m)) => {
                let v = crate::validate::validate(&m);
                assert!(v.ok, "{:?}", v.errors);
            }
        }
    }
}
