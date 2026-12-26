//! Simple booleans: disjoint solids, axis-aligned boxes, same-direction prisms.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::math::{parallel, Frame, MODEL_TOL_MM};
use crate::ops::builder::append_model;
use crate::ops::extrude::build_prism;
use crate::ops::mass::mass_properties;
use crate::ops::poly2::{boolean_shapes, BoolOp, PolyShape};
use crate::ops::profile::{PolyLoop, PolyProfile};
use crate::topo::{FaceId, Model};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BooleanInput {
    pub op: String,
    pub a: Model,
    pub b: Model,
}

#[derive(Clone, Copy, Debug)]
struct Aabb {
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
    if model.vertices.is_empty() {
        return None;
    }
    let mut min = Point3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut max = Point3::new(f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for v in &model.vertices {
        min.x = min.x.min(v.point[0]);
        min.y = min.y.min(v.point[1]);
        min.z = min.z.min(v.point[2]);
        max.x = max.x.max(v.point[0]);
        max.y = max.y.max(v.point[1]);
        max.z = max.z.max(v.point[2]);
    }
    Some(Aabb { min, max })
}

fn is_aabb_box(model: &Model) -> Option<Aabb> {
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
        let shapes = match op {
            BoolOp::Union => union_rects(&rects_a, &rects_b)?,
            BoolOp::Intersect => intersect_rects(&rects_a, &rects_b)?,
            BoolOp::Difference => difference_rects(&rects_a, &rects_b)?,
        };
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

fn union_rects(a: &[Vec<Point2>], b: &[Vec<Point2>]) -> Result<Vec<PolyShape>, KernelError> {
    combine_rects(BoolOp::Union, a, b)
}
fn intersect_rects(a: &[Vec<Point2>], b: &[Vec<Point2>]) -> Result<Vec<PolyShape>, KernelError> {
    combine_rects(BoolOp::Intersect, a, b)
}
fn difference_rects(a: &[Vec<Point2>], b: &[Vec<Point2>]) -> Result<Vec<PolyShape>, KernelError> {
    combine_rects(BoolOp::Difference, a, b)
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
            BoolOp::Union => b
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

fn detect_prism(model: &Model) -> Option<Prism> {
    if model.solids.len() != 1 || model.faces.len() < 5 {
        return None;
    }
    // Find a pair of parallel opposite cap faces with the largest area.
    let mut planes: Vec<(FaceId, Vec3, f64)> = Vec::new();
    for (i, face) in model.faces.iter().enumerate() {
        let sid = face.surface?;
        let f = model.surfaces.get(sid.0 as usize)?.frame();
        let n = f.z_dir;
        let d = f.origin.to_vec().dot(n);
        planes.push((FaceId(i as u32), n, d));
    }
    let mut best: Option<(usize, usize, f64)> = None;
    for i in 0..planes.len() {
        for j in i + 1..planes.len() {
            let ni = planes[i].1;
            let nj = planes[j].1;
            if !parallel(ni, nj) {
                continue;
            }
            if ni.dot(nj) > 0.0 {
                continue; // same orientation, not opposite caps
            }
            let sep = (planes[i].2 - planes[j].2).abs();
            if sep <= MODEL_TOL_MM {
                continue;
            }
            let score = sep;
            if best.map(|b| score > b.2).unwrap_or(true) {
                best = Some((i, j, score));
            }
        }
    }
    let (ia, ib, _) = best?;
    // Remaining faces must be perpendicular to cap normal.
    let n = planes[ia].1;
    for (k, p) in planes.iter().enumerate() {
        if k == ia || k == ib {
            continue;
        }
        if p.1.dot(n).abs() > 1e-6 {
            return None;
        }
    }
    // Top is the cap whose outward is +n if n is planes[ia].1
    let (top_i, bot_i) = if planes[ia].2 > planes[ib].2 {
        (ia, ib)
    } else {
        (ib, ia)
    };
    let top_f = model.surface_frame(planes[top_i].0)?;
    // Use a frame with z = extrusion dir (from bottom to top).
    let z_dir = {
        let a = model.surface_frame(planes[bot_i].0)?;
        let b = top_f;
        (b.origin - a.origin)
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

    let (z0, z1) = match op {
        BoolOp::Intersect => {
            let z0 = az0.max(bz0.min(bz1));
            let z1 = az1.min(bz0.max(bz1));
            if z1 - z0 <= MODEL_TOL_MM {
                return Err(KernelError::boolean_failed("boolean result is empty"));
            }
            (z0, z1)
        }
        BoolOp::Union => {
            if (az0 - bz0.min(bz1)).abs() <= 1e-6 && (az1 - bz0.max(bz1)).abs() <= 1e-6 {
                (az0, az1)
            } else if profiles_equal(&a.profile, &b_outer, &b_holes) {
                (az0.min(bz0.min(bz1)), az1.max(bz0.max(bz1)))
            } else {
                return Err(KernelError::unsupported(
                    "union of prisms with different heights is not supported in Phase 1",
                ));
            }
        }
        BoolOp::Difference => {
            // Through-all in Z: clip covers subject height.
            if bz0.min(bz1) <= az0 + 1e-6 && bz0.max(bz1) >= az1 - 1e-6 {
                (az0, az1)
            } else {
                return Err(KernelError::unsupported(
                    "subtract requires the tool to cover the subject height (through cut)",
                ));
            }
        }
    };

    let shapes = boolean_shapes(
        op,
        &a.profile.outer.points,
        &a.profile
            .holes
            .iter()
            .map(|h| h.points.clone())
            .collect::<Vec<_>>(),
        &b_outer,
        &b_holes,
    )?;
    if shapes.is_empty() {
        return Err(KernelError::boolean_failed("boolean result is empty"));
    }
    let mut acc: Option<Model> = None;
    for (si, sh) in shapes.into_iter().enumerate() {
        let mut holes = Vec::new();
        for (hi, h) in sh.holes.into_iter().enumerate() {
            holes.push(PolyLoop::from_points(h, &format!("h{hi}")));
        }
        let profile = PolyProfile {
            frame: a.frame,
            outer: PolyLoop::from_points(sh.outer, &format!("s{si}")),
            holes,
        }
        .normalize()?;
        let piece = build_prism(&profile, z0, z1, &format!("{feature_id}/{si}"))?;
        acc = Some(match acc {
            None => piece,
            Some(prev) => append_model(&prev, &piece)?,
        });
    }
    let _ = b0;
    acc.ok_or_else(|| KernelError::boolean_failed("boolean result is empty"))
}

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

pub fn boolean_models(op_s: &str, a: &Model, b: &Model) -> Result<Model, KernelError> {
    let op = BoolOp::parse(op_s)?;
    if a.bodies.is_empty() {
        return match op {
            BoolOp::Union => Ok(b.clone()),
            _ => Err(KernelError::invalid_input("subject body is empty")),
        };
    }
    if b.bodies.is_empty() {
        return match op {
            BoolOp::Intersect => Err(KernelError::boolean_failed("boolean result is empty")),
            _ => Ok(a.clone()),
        };
    }

    let ba = model_bbox(a);
    let bb = model_bbox(b);
    if let (Some(aa), Some(bbx)) = (ba, bb) {
        if aa.disjoint(bbx, MODEL_TOL_MM) {
            return match op {
                BoolOp::Union => append_model(a, b),
                BoolOp::Difference => Ok(a.clone()),
                BoolOp::Intersect => Err(KernelError::boolean_failed("boolean result is empty")),
            };
        }
    }

    if let (Some(aa), Some(bbx)) = (is_aabb_box(a), is_aabb_box(b)) {
        return boolean_aabbs(op, aa, bbx, "boolean");
    }

    if let (Some(pa), Some(pb)) = (detect_prism(a), detect_prism(b)) {
        return boolean_prisms(op, &pa, &pb, "boolean");
    }

    Err(KernelError::unsupported(
        "boolean is only supported for disjoint solids, axis-aligned boxes, and same-direction prisms",
    ))
}

pub fn boolean_from_input(input: &BooleanInput) -> Result<Model, KernelError> {
    boolean_models(&input.op, &input.a, &input.b)
}
