//! Exact extrude and revolve of analytic profile segments (circles, arcs, lines).

use std::f64::consts::TAU;

use cad_geom_curves::{Curve2, CurveProfile, Frame, Point2, ProfileLoop, ProfileSegment, Vec2};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{Mat4, MODEL_TOL_MM};
use crate::ops::builder::ModelBuilder;
use crate::ops::profile::PolyProfile;
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{EdgeId, LoopKind, Model, VertexId};

pub use crate::geom::curve_steps;

fn feat_vertex(feature_id: &str, source: String, top: bool) -> Provenance {
    if top {
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(source.clone()),
            role: FeatureRole::ProfileVertexTop {
                profile_vertex_id: source,
            },
        }
    } else {
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(source.clone()),
            role: FeatureRole::ProfileVertex {
                profile_vertex_id: source,
            },
        }
    }
}

fn feat_profile_edge(feature_id: &str, eid: &str, top: bool) -> Provenance {
    if top {
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(eid.into()),
            role: FeatureRole::ProfileEdgeTop {
                profile_edge_id: eid.into(),
            },
        }
    } else {
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: Some(eid.into()),
            role: FeatureRole::ProfileEdge {
                profile_edge_id: eid.into(),
            },
        }
    }
}

fn feat_lateral(feature_id: &str, vid: &str) -> Provenance {
    Provenance::Feature {
        feature_id: feature_id.into(),
        source: Some(vid.into()),
        role: FeatureRole::LateralEdge {
            profile_vertex_id: vid.into(),
        },
    }
}

fn feat_side(feature_id: &str, eid: &str) -> Provenance {
    Provenance::Feature {
        feature_id: feature_id.into(),
        source: Some(eid.into()),
        role: FeatureRole::Side {
            profile_edge_id: eid.into(),
            segment: None,
        },
    }
}

fn feat_cap(feature_id: &str, which: Cap) -> Provenance {
    Provenance::Feature {
        feature_id: feature_id.into(),
        source: None,
        role: FeatureRole::Cap { which },
    }
}

fn is_full_circle(seg: &ProfileSegment) -> Option<(Point2, f64)> {
    match &seg.curve {
        Curve2::Circle(c) => Some((c.center, c.radius)),
        Curve2::Arc(a) if a.sweep.abs() >= TAU - 1e-12 => Some((a.center, a.radius)),
        _ => None,
    }
}

fn circle_on_plane(sketch: Frame, center2: Point2, z: f64) -> Frame {
    Frame {
        origin: sketch.to_world(center2) + sketch.z_dir * z,
        x_dir: sketch.x_dir,
        y_dir: sketch.y_dir,
        z_dir: sketch.z_dir,
    }
}

/// Extrude a curve profile keeping circles/arcs as exact cylindrical faces.
pub fn extrude_curve_profile(
    profile: &CurveProfile,
    z0: f64,
    z1: f64,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let sketch = profile.frame;
    let z_dir = sketch.z_dir;
    let mut b = ModelBuilder::new();
    let feat = feature_id;

    struct Ring {
        is_hole: bool,
        segs: Vec<Seg>,
    }
    struct Seg {
        id: String,
        curve: Curve2,
        range: Option<(f64, f64)>,
        bot_e: crate::topo::EdgeId,
        top_e: crate::topo::EdgeId,
        lat_a: crate::topo::EdgeId,
    }

    let mut rings = Vec::new();
    let all: Vec<(&ProfileLoop, bool)> = std::iter::once((&profile.outer, false))
        .chain(profile.holes.iter().map(|h| (h, true)))
        .collect();

    for (loop_data, is_hole) in all {
        if loop_data.segments.is_empty() {
            return Err(KernelError::invalid_input("profile loop has no segments"));
        }
        let full = loop_data.segments.len() == 1 && is_full_circle(&loop_data.segments[0]).is_some();
        let mut segs = Vec::new();
        let n = loop_data.segments.len();

        // Create vertices first.
        let mut bot_vs = Vec::with_capacity(n);
        let mut top_vs = Vec::with_capacity(n);
        for (i, seg) in loop_data.segments.iter().enumerate() {
            let (p0, _) = seg
                .curve
                .endpoints(seg.range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            let vid = format!("{}/{}", seg.id, i);
            let pb = sketch.to_world(p0) + z_dir * z0;
            let pt = sketch.to_world(p0) + z_dir * z1;
            bot_vs.push(b.add_vertex(pb, feat_vertex(feat, vid.clone(), false)));
            top_vs.push(b.add_vertex(pt, feat_vertex(feat, vid, true)));
        }

        for i in 0..n {
            let seg = &loop_data.segments[i];
            let i1 = (i + 1) % n;
            let bot_a = bot_vs[i];
            let bot_b = if full { bot_vs[i] } else { bot_vs[i1] };
            let top_a = top_vs[i];
            let top_b = if full { top_vs[i] } else { top_vs[i1] };

            let (bot_curve, top_curve, t0, t1) = edge_curves(sketch, seg, z0, z1)?;
            let (bot_e, _) = b.add_edge_curve(
                bot_a,
                bot_b,
                bot_curve,
                t0,
                t1,
                feat_profile_edge(feat, &seg.id, false),
            )?;
            let (top_e, _) = b.add_edge_curve(
                top_a,
                top_b,
                top_curve,
                t0,
                t1,
                feat_profile_edge(feat, &seg.id, true),
            )?;
            let lat_src = format!("{}/{}", seg.id, i);
            let (lat_a, _) = b.add_edge(bot_a, top_a, feat_lateral(feat, &lat_src))?;
            segs.push(Seg {
                id: seg.id.clone(),
                curve: seg.curve.clone(),
                range: seg.range,
                bot_e,
                top_e,
                lat_a,
            });
        }
        // Lateral at last vertex of an open (non-full-circle) ring is created as
        // lat_a of the next segment. For a full circle there is a single seam.
        rings.push(Ring { is_hole, segs });
    }

    // Caps.
    let bot_origin = sketch.origin + z_dir * z0;
    let bot_frame = Frame::from_origin_xy(bot_origin, sketch.x_dir, -sketch.y_dir)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let bot_face = b.begin_face(bot_frame, feat_cap(feat, Cap::Bottom));
    let top_origin = sketch.origin + z_dir * z1;
    let top_frame = Frame::from_origin_xy(top_origin, sketch.x_dir, sketch.y_dir)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let top_face = b.begin_face(top_frame, feat_cap(feat, Cap::Top));

    for ring in &rings {
        let kind = if ring.is_hole {
            LoopKind::Inner
        } else {
            LoopKind::Outer
        };
        // Bottom: reverse winding (outward −z). Holes stay opposite the outer.
        let mut bot_steps = Vec::new();
        for seg in ring.segs.iter().rev() {
            bot_steps.push((seg.bot_e, true));
        }
        b.add_loop(bot_face, kind, &bot_steps)?;
        // Top: outer CCW, holes CW so signed area subtracts the hole.
        let mut top_steps = Vec::new();
        if ring.is_hole {
            for seg in ring.segs.iter().rev() {
                top_steps.push((seg.top_e, true));
            }
        } else {
            for seg in &ring.segs {
                top_steps.push((seg.top_e, false));
            }
        }
        b.add_loop(top_face, kind, &top_steps)?;
    }

    // Side faces.
    for ring in &rings {
        let n = ring.segs.len();
        for (i, seg) in ring.segs.iter().enumerate() {
            let i1 = (i + 1) % n;
            let lat_b = ring.segs[i1].lat_a;
            let (surf, reversed) =
                side_surface_of(sketch, &seg.curve, seg.range, z0, z1, ring.is_hole)?;
            let face = b.begin_face_surface(surf, feat_side(feat, &seg.id));
            b.set_face_reversed(face, reversed);
            // Loop: bottom, generator at end, top reversed, generator at start reversed.
            let steps = [
                (seg.bot_e, false),
                (lat_b, false),
                (seg.top_e, true),
                (seg.lat_a, true),
            ];
            b.add_loop(face, LoopKind::Outer, &steps)?;
        }
    }

    b.finish_solid()
}

fn edge_curves(
    sketch: Frame,
    seg: &ProfileSegment,
    z0: f64,
    z1: f64,
) -> Result<(Option<CurveRec>, Option<CurveRec>, f64, f64), KernelError> {
    match &seg.curve {
        Curve2::Line(_) => {
            let (t0, t1) = seg
                .curve
                .param_range(seg.range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            Ok((None, None, t0, t1))
        }
        Curve2::Circle(c) => {
            let fb = circle_on_plane(sketch, c.center, z0);
            let ft = circle_on_plane(sketch, c.center, z1);
            Ok((
                Some(CurveRec::circle(fb, c.radius)),
                Some(CurveRec::circle(ft, c.radius)),
                0.0,
                TAU,
            ))
        }
        Curve2::Arc(a) => {
            let fb = circle_on_plane(sketch, a.center, z0);
            let ft = circle_on_plane(sketch, a.center, z1);
            Ok((
                Some(CurveRec::arc(fb, a.radius, a.start_angle, a.sweep)),
                Some(CurveRec::arc(ft, a.radius, a.start_angle, a.sweep)),
                a.start_angle,
                a.start_angle + a.sweep,
            ))
        }
        Curve2::Ellipse(e) => {
            let fb = circle_on_plane(sketch, e.center, z0);
            let ft = circle_on_plane(sketch, e.center, z1);
            Ok((
                Some(CurveRec::ellipse(fb, e.x_radius, e.y_radius)),
                Some(CurveRec::ellipse(ft, e.x_radius, e.y_radius)),
                0.0,
                TAU,
            ))
        }
        Curve2::Nurbs(n) => {
            let bot = place_nurbs2(sketch, n, z0)?;
            let top = place_nurbs2(sketch, n, z1)?;
            let (t0, t1) = n.param_range();
            Ok((Some(CurveRec::nurbs(&bot)), Some(CurveRec::nurbs(&top)), t0, t1))
        }
    }
}

fn place_nurbs2(
    sketch: Frame,
    n: &cad_geom_curves::NurbsCurve2,
    z: f64,
) -> Result<cad_geom_curves::NurbsCurve3, KernelError> {
    let pts = n
        .control_points
        .iter()
        .map(|p| sketch.to_world(*p) + sketch.z_dir * z)
        .collect();
    cad_geom_curves::NurbsCurve3::new(n.degree, n.knots.clone(), pts, Some(n.weights.clone()))
        .map_err(|e| KernelError::invalid_input(e.to_string()))
}

fn side_surface_of(
    sketch: Frame,
    curve: &Curve2,
    range: Option<(f64, f64)>,
    z0: f64,
    z1: f64,
    is_hole: bool,
) -> Result<(SurfaceRec, bool), KernelError> {
    match curve {
        Curve2::Line(l) => {
            let (t0, t1) = curve
                .param_range(range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            let a2 = l.eval(t0);
            let b2 = l.eval(t1);
            let pa = sketch.to_world(a2) + sketch.z_dir * z0;
            let pb = sketch.to_world(b2) + sketch.z_dir * z0;
            let edge = pb - pa;
            let outward = edge
                .cross(sketch.z_dir)
                .normalized()
                .map_err(|_| KernelError::degenerate("degenerate side face"))?;
            let origin = pa + (pb - pa) * 0.5 + sketch.z_dir * (0.5 * (z1 - z0));
            let mut frame = Frame::from_origin_xy(origin, edge, sketch.z_dir)
                .or_else(|_| Frame::from_origin_xy(origin, -edge, sketch.z_dir))
                .map_err(|e| KernelError::degenerate(e.to_string()))?;
            if frame.z_dir.dot(outward) < 0.0 {
                frame = Frame::from_origin_xy(origin, -edge, sketch.z_dir)
                    .map_err(|e| KernelError::degenerate(e.to_string()))?;
            }
            Ok((SurfaceRec::from_frame(frame), false))
        }
        Curve2::Circle(c) => {
            let frame = circle_on_plane(sketch, c.center, z0);
            Ok((SurfaceRec::cylinder(frame, c.radius), is_hole))
        }
        Curve2::Arc(a) => {
            let frame = circle_on_plane(sketch, a.center, z0);
            Ok((SurfaceRec::cylinder(frame, a.radius), is_hole))
        }
        Curve2::Ellipse(_) => {
            let (p0, p1) = curve
                .endpoints(range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            let pa = sketch.to_world(p0) + sketch.z_dir * z0;
            let pb = sketch.to_world(p1) + sketch.z_dir * z0;
            let edge = pb - pa;
            let origin = pa;
            let frame = Frame::from_origin_xy(origin, edge, sketch.z_dir)
                .or_else(|_| Frame::from_origin_xy(origin, sketch.x_dir, sketch.z_dir))
                .map_err(|e| KernelError::degenerate(e.to_string()))?;
            Ok((SurfaceRec::from_frame(frame), false))
        }
        Curve2::Nurbs(n) => {
            let bot = place_nurbs2(sketch, n, z0)?;
            let top = place_nurbs2(sketch, n, z1)?;
            let s = cad_geom_curves::NurbsSurface::ruled(&bot, &top)
                .map_err(|e| KernelError::degenerate(e.to_string()))?;
            Ok((SurfaceRec::nurbs(s), is_hole))
        }
    }
}

// ---------------------------------------------------------------------------
// Revolve
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
enum GenKind {
    Plane,
    Cylinder { radius: f64 },
    Cone { radius0: f64, semi_angle: f64 },
    Sphere { radius: f64, center_on_axis: Point2 },
    Torus {
        major: f64,
        minor: f64,
        tube_center: Point2,
    },
}

struct LoopBuild {
    is_hole: bool,
    n: usize,
    kinds: Vec<GenKind>,
    ids: Vec<String>,
    pts: Vec<Point2>,
    verts: Vec<Vec<VertexId>>,
    circles: Vec<Option<EdgeId>>,
    gens: Vec<Vec<Option<EdgeId>>>,
}

fn dist_to_axis(p: Point2, axis_o: Point2, axis_d: Vec2) -> f64 {
    axis_d.cross(p - axis_o)
}

fn classify_segment(
    seg: &ProfileSegment,
    axis_o: Point2,
    axis_d: Vec2,
) -> Result<GenKind, KernelError> {
    match &seg.curve {
        Curve2::Line(l) => {
            let (t0, t1) = seg
                .curve
                .param_range(seg.range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            let p0 = l.eval(t0);
            let p1 = l.eval(t1);
            classify_line(p0, p1, axis_o, axis_d)
        }
        Curve2::Arc(a) => classify_arc(a.center, a.radius, axis_o, axis_d),
        Curve2::Circle(c) => classify_arc(c.center, c.radius, axis_o, axis_d),
        Curve2::Ellipse(_) => Err(KernelError::unsupported(
            "revolving an ellipse is not analytic in Phase 2",
        )),
        Curve2::Nurbs(_) => Err(KernelError::unsupported(
            "revolving a NURBS generator is not analytic; use sweep",
        )),
    }
}

fn classify_line(
    p0: Point2,
    p1: Point2,
    axis_o: Point2,
    axis_d: Vec2,
) -> Result<GenKind, KernelError> {
    let d = p1 - p0;
    let len = d.length();
    if len <= MODEL_TOL_MM {
        return Err(KernelError::degenerate("zero-length revolve generator"));
    }
    let dir = d / len;
    let par = dir.dot(axis_d).abs();
    let r0 = dist_to_axis(p0, axis_o, axis_d).abs();
    let r1 = dist_to_axis(p1, axis_o, axis_d).abs();
    if par >= 1.0 - 1e-8 {
        let r = 0.5 * (r0 + r1);
        if r <= MODEL_TOL_MM {
            return Err(KernelError::degenerate("generator lies on the revolve axis"));
        }
        Ok(GenKind::Cylinder { radius: r })
    } else if par <= 1e-8 {
        Ok(GenKind::Plane)
    } else {
        // Cone: radius varies linearly along the axis.
        let semi = ((r1 - r0) / ((p1 - p0).dot(axis_d))).atan();
        if !semi.is_finite() {
            return Err(KernelError::degenerate("degenerate cone generator"));
        }
        Ok(GenKind::Cone {
            radius0: r0,
            semi_angle: semi,
        })
    }
}

fn classify_arc(
    center: Point2,
    radius: f64,
    axis_o: Point2,
    axis_d: Vec2,
) -> Result<GenKind, KernelError> {
    let d = dist_to_axis(center, axis_o, axis_d).abs();
    if d <= MODEL_TOL_MM {
        Ok(GenKind::Sphere {
            radius,
            center_on_axis: Point2::new(
                axis_o.x + axis_d.x * (center - axis_o).dot(axis_d),
                axis_o.y + axis_d.y * (center - axis_o).dot(axis_d),
            ),
        })
    } else {
        Ok(GenKind::Torus {
            major: d,
            minor: radius,
            tube_center: center,
        })
    }
}

fn poly_to_curve_profile(p: &PolyProfile) -> Result<CurveProfile, KernelError> {
    fn loop_of(l: &crate::ops::profile::PolyLoop) -> Result<ProfileLoop, KernelError> {
        let n = l.points.len();
        let mut segments = Vec::with_capacity(n);
        for i in 0..n {
            let a = l.points[i];
            let b = l.points[(i + 1) % n];
            let curve = Curve2::line_from_points(a, b)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            let len = a.distance(b);
            segments.push(ProfileSegment {
                id: l.edge_ids[i].clone(),
                curve,
                range: Some((0.0, len)),
            });
        }
        Ok(ProfileLoop { segments })
    }
    Ok(CurveProfile {
        frame: p.frame,
        outer: loop_of(&p.outer)?,
        holes: p.holes.iter().map(loop_of).collect::<Result<_, _>>()?,
    })
}

/// Try an analytic revolve. Returns `None` when a generator is not cylinder /
/// cone / plane / sphere / torus (caller falls back to the faceted path).
pub fn try_revolve_analytic(
    profile: &PolyProfile,
    curve: Option<&CurveProfile>,
    axis_origin: Point2,
    axis_direction: Vec2,
    angle: f64,
    feature_id: &str,
) -> Result<Option<Model>, KernelError> {
    let axis2 = axis_direction
        .normalized()
        .map_err(|_| KernelError::invalid_input("revolve axis direction is zero"))?;
    let src = if let Some(c) = curve {
        c.clone()
    } else {
        poly_to_curve_profile(profile)?
    };
    let loops: Vec<&ProfileLoop> = std::iter::once(&src.outer)
        .chain(src.holes.iter())
        .collect();
    for loop_ in &loops {
        for seg in &loop_.segments {
            match classify_segment(seg, axis_origin, axis2) {
                Ok(_) => {}
                Err(e) if e.code == crate::api::ErrorCode::Unsupported => return Ok(None),
                Err(e) => return Err(e),
            }
        }
    }
    Ok(Some(revolve_analytic(
        &src,
        axis_origin,
        axis2,
        angle,
        feature_id,
    )?))
}

fn revolve_analytic(
    profile: &CurveProfile,
    axis_origin: Point2,
    axis2: Vec2,
    angle: f64,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let sketch = profile.frame;
    let axis_o = sketch.to_world(axis_origin);
    let axis_d = sketch.vec_to_world(axis2);
    let full = (angle.abs() - TAU).abs() <= 1e-9;
    let feat = feature_id;
    let mut b = ModelBuilder::new();

    // Axis-aligned frame: z along the revolve axis, x from axis toward +sketch.x
    // projected off-axis.
    let x_hint = if axis_d.cross(sketch.x_dir).length() > 0.1 {
        sketch.x_dir
    } else {
        sketch.y_dir
    };
    let cyl_x = (x_hint - axis_d * x_hint.dot(axis_d))
        .normalized()
        .map_err(|_| KernelError::degenerate("revolve axis frame"))?;
    let cyl_y = axis_d.cross(cyl_x);
    let axis_frame = Frame {
        origin: axis_o,
        x_dir: cyl_x,
        y_dir: cyl_y,
        z_dir: axis_d,
    };

    let loops: Vec<(&ProfileLoop, bool)> = std::iter::once((&profile.outer, false))
        .chain(profile.holes.iter().map(|h| (h, true)))
        .collect();

    let n_ang = if full { 1 } else { 2 };
    let mut built = Vec::new();

    for (loop_data, is_hole) in &loops {
        let n = loop_data.segments.len();
        if n == 0 {
            return Err(KernelError::invalid_input("profile loop has no segments"));
        }
        let mut kinds = Vec::with_capacity(n);
        let mut ids = Vec::with_capacity(n);
        let mut pts = Vec::with_capacity(n);
        for seg in &loop_data.segments {
            kinds.push(classify_segment(seg, axis_origin, axis2)?);
            ids.push(seg.id.clone());
            let (p0, _) = seg
                .curve
                .endpoints(seg.range)
                .map_err(|e| KernelError::invalid_input(e.to_string()))?;
            pts.push(p0);
        }
        let mut verts = vec![Vec::with_capacity(n_ang); n];
        for i in 0..n {
            for k in 0..n_ang {
                let ang = if full { 0.0 } else { angle * k as f64 };
                let rot = Mat4::rotation_about(axis_o, axis_d, ang);
                let w = rot.transform_point(sketch.to_world(pts[i]));
                verts[i].push(b.add_vertex(
                    w,
                    feat_vertex(feat, format!("{}@{k}", ids[i]), k > 0),
                ));
            }
        }
        built.push(LoopBuild {
            is_hole: *is_hole,
            n,
            kinds,
            ids,
            pts,
            verts,
            circles: vec![None; n],
            gens: vec![vec![None; n_ang]; n],
        });
    }

    for lb in &mut built {
        for i in 0..lb.n {
            let r = dist_to_axis(lb.pts[i], axis_origin, axis2).abs();
            if r <= MODEL_TOL_MM {
                continue;
            }
            let (c, t0, t1) =
                swept_circle(axis_frame, sketch, lb.pts[i], axis_origin, axis2, angle, full);
            let v0 = lb.verts[i][0];
            let v1 = if full { v0 } else { lb.verts[i][1] };
            let (eid, _) = b.add_edge_curve(
                v0,
                v1,
                Some(c),
                t0,
                t1,
                feat_profile_edge(feat, &format!("{}@circ", lb.ids[i]), false),
            )?;
            lb.circles[i] = Some(eid);
        }
        for i in 0..lb.n {
            let i1 = (i + 1) % lb.n;
            for k in 0..n_ang {
                let a = lb.verts[i][k];
                let c = lb.verts[i1][k];
                if a == c {
                    continue;
                }
                let (eid, _) = b.add_edge(
                    a,
                    c,
                    feat_lateral(feat, &format!("{}@{k}", lb.ids[i])),
                )?;
                lb.gens[i][k] = Some(eid);
            }
        }
    }

    for lb in &built {
        for i in 0..lb.n {
            let i1 = (i + 1) % lb.n;
            let surf = generator_surface(
                axis_frame,
                sketch,
                lb.kinds[i],
                lb.pts[i],
                lb.pts[i1],
                axis_origin,
                axis2,
            )?;
            let face = b.begin_face_surface(surf, feat_side(feat, &lb.ids[i]));
            let rev = generator_reversed(lb.kinds[i], lb.pts[i], lb.pts[i1], axis_origin, axis2)
                ^ lb.is_hole;
            b.set_face_reversed(face, rev);
            let mut steps = Vec::new();
            if let Some(e) = lb.circles[i] {
                steps.push((e, false));
            }
            let k_end = if full { 0 } else { 1 };
            if let Some(e) = lb.gens[i].get(k_end).copied().flatten() {
                steps.push((e, false));
            }
            if let Some(e) = lb.circles[i1] {
                steps.push((e, true));
            }
            if let Some(e) = lb.gens[i][0] {
                steps.push((e, true));
            }
            if !steps.is_empty() {
                b.add_loop(face, LoopKind::Outer, &steps)?;
            }
        }
    }

    if !full {
        let rot = Mat4::rotation_about(axis_o, axis_d, angle);
        let end_origin = rot.transform_point(sketch.origin);
        let end_x = rot.transform_vec(sketch.x_dir);
        let end_y = rot.transform_vec(sketch.y_dir);
        let end_frame = Frame::from_origin_xy(end_origin, end_x, end_y).unwrap_or(sketch);
        add_revolve_caps(&mut b, &built, sketch, end_frame, feat)?;
    }

    let mut model = b.finish_solid()?;
    model.revolve_records.push(crate::geom::RevolveRecord {
        feature_id: feat.into(),
        segment_count: 0, // exact: not faceted
        angle,
        axis_origin: [axis_origin.x, axis_origin.y],
        axis_direction: [axis2.x, axis2.y],
    });
    Ok(model)
}

fn add_revolve_caps(
    b: &mut ModelBuilder,
    built: &[LoopBuild],
    start_frame: Frame,
    end_frame: Frame,
    feature_id: &str,
) -> Result<(), KernelError> {
    fn add_one(
        b: &mut ModelBuilder,
        built: &[LoopBuild],
        frame: Frame,
        feature_id: &str,
        which: Cap,
        ring: usize,
        reverse: bool,
    ) -> Result<(), KernelError> {
        let face = b.begin_face(
            if reverse {
                Frame::from_origin_xy(frame.origin, frame.x_dir, -frame.y_dir).unwrap_or(frame)
            } else {
                frame
            },
            Provenance::Feature {
                feature_id: feature_id.into(),
                source: None,
                role: FeatureRole::SweepCap { which },
            },
        );
        for lb in built {
            let mut steps = Vec::new();
            let order: Vec<usize> = if reverse {
                (0..lb.n).rev().collect()
            } else {
                (0..lb.n).collect()
            };
            for i in order {
                if let Some(e) = lb.gens[i].get(ring).copied().flatten() {
                    steps.push((e, reverse));
                }
            }
            if steps.is_empty() {
                continue;
            }
            let kind = if lb.is_hole {
                LoopKind::Inner
            } else {
                LoopKind::Outer
            };
            b.add_loop(face, kind, &steps)?;
        }
        Ok(())
    }
    add_one(b, built, start_frame, feature_id, Cap::Bottom, 0, false)?;
    add_one(b, built, end_frame, feature_id, Cap::Top, 1, true)?;
    Ok(())
}

fn swept_circle(
    axis_frame: Frame,
    sketch: Frame,
    p: Point2,
    axis_o: Point2,
    axis2: Vec2,
    angle: f64,
    full: bool,
) -> (CurveRec, f64, f64) {
    let along = (p - axis_o).dot(axis2);
    let origin = axis_frame.origin + axis_frame.z_dir * along;
    let w = sketch.to_world(p);
    let d = w - origin;
    let radial = (d - axis_frame.z_dir * d.dot(axis_frame.z_dir))
        .normalized()
        .unwrap_or(axis_frame.x_dir);
    let y = axis_frame.z_dir.cross(radial);
    let f = Frame {
        origin,
        x_dir: radial,
        y_dir: y,
        z_dir: axis_frame.z_dir,
    };
    let r = dist_to_axis(p, axis_o, axis2).abs();
    if full {
        (CurveRec::circle(f, r), 0.0, TAU)
    } else {
        (CurveRec::arc(f, r, 0.0, angle), 0.0, angle)
    }
}

/// Reverse when the profile interior lies on the +radial side of a cylinder
/// or cone (inner wall of a tube). Planes/spheres/tori keep the loop winding.
fn generator_reversed(
    kind: GenKind,
    p0: Point2,
    p1: Point2,
    axis_o: Point2,
    axis2: Vec2,
) -> bool {
    match kind {
        GenKind::Cylinder { .. } | GenKind::Cone { .. } => {
            let edge = p1 - p0;
            let left = Vec2::new(-edge.y, edge.x);
            let mid = Point2::new(0.5 * (p0.x + p1.x), 0.5 * (p0.y + p1.y));
            let d = mid - axis_o;
            let radial = d - axis2 * d.dot(axis2);
            left.dot(radial) > 0.0
        }
        _ => false,
    }
}

fn generator_surface(
    axis_frame: Frame,
    _sketch: Frame,
    kind: GenKind,
    p0: Point2,
    p1: Point2,
    axis_o: Point2,
    axis2: Vec2,
) -> Result<SurfaceRec, KernelError> {
    let along0 = (p0 - axis_o).dot(axis2);
    match kind {
        GenKind::Cylinder { radius } => {
            let mut f = axis_frame;
            f.origin = axis_frame.origin + axis_frame.z_dir * along0;
            Ok(SurfaceRec::cylinder(f, radius))
        }
        GenKind::Plane => {
            let along = along0;
            let origin = axis_frame.origin + axis_frame.z_dir * along;
            // Plane perpendicular to the axis.
            Frame::from_origin_xy(origin, axis_frame.x_dir, axis_frame.y_dir)
                .map(SurfaceRec::from_frame)
                .map_err(|e| KernelError::degenerate(e.to_string()))
        }
        GenKind::Cone {
            radius0,
            semi_angle,
        } => {
            let mut f = axis_frame;
            f.origin = axis_frame.origin + axis_frame.z_dir * along0;
            Ok(SurfaceRec::cone(f, radius0, semi_angle))
        }
        GenKind::Sphere {
            radius,
            center_on_axis,
        } => {
            let along = (center_on_axis - axis_o).dot(axis2);
            let c = axis_frame.origin + axis_frame.z_dir * along;
            let mut f = axis_frame;
            f.origin = c;
            Ok(SurfaceRec::sphere(c, radius, f))
        }
        GenKind::Torus {
            major,
            minor,
            tube_center,
        } => {
            let along = (tube_center - axis_o).dot(axis2);
            let mut f = axis_frame;
            let _ = p1;
            f.origin = axis_frame.origin + axis_frame.z_dir * along;
            Ok(SurfaceRec::torus(f, major, minor))
        }
    }
}
