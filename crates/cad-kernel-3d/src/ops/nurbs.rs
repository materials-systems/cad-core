//! Phase 6: loft, sweep, pipe, patch/bridge/extend/untrim, CV edits,
//! continuity queries, and curve projection onto faces.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{
    coons_patch, curve_continuity, surface_continuity, Continuity, NurbsCurve3, NurbsSurface,
    Point2, Point3, SurfaceBoundary, Vec3,
};

use crate::api::KernelError;
use crate::geom::{Curve3Dto, CurveRec, SurfaceRec};
use crate::math::{Frame, MODEL_TOL_MM};
use crate::ops::builder::ModelBuilder;
use crate::ops::profile::{PolyProfile, PolyProfileDto};
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{EdgeId, LoopKind, Model};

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

fn curve_err(e: cad_geom_curves::CurveError) -> KernelError {
    KernelError::degenerate(e.to_string())
}

fn default_true() -> bool {
    true
}

fn place_loop(profile: &PolyProfile) -> Vec<Point3> {
    profile
        .outer
        .points
        .iter()
        .map(|p| profile.frame.to_world(*p))
        .collect()
}

fn place_holes(profile: &PolyProfile) -> Vec<Vec<Point3>> {
    profile
        .holes
        .iter()
        .map(|h| {
            h.points
                .iter()
                .map(|p| profile.frame.to_world(*p))
                .collect()
        })
        .collect()
}

fn edge_curve_of(a: Point3, b: Point3) -> Result<(CurveRec, f64, f64), KernelError> {
    let n = NurbsCurve3::from_line(a, b).map_err(curve_err)?;
    let (t0, t1) = n.param_range();
    Ok((CurveRec::nurbs(&n), t0, t1))
}

fn rail_curve(sections: &[Point3], smooth: bool) -> Result<(CurveRec, f64, f64), KernelError> {
    let n = if smooth && sections.len() >= 4 {
        NurbsCurve3::interpolate(sections).map_err(curve_err)?
    } else {
        NurbsCurve3::polyline(sections.to_vec()).map_err(curve_err)?
    };
    let (t0, t1) = n.param_range();
    Ok((CurveRec::nurbs(&n), t0, t1))
}

fn side_surface(
    sections: &[Vec<Point3>],
    i: usize,
    n: usize,
    smooth: bool,
) -> Result<NurbsSurface, KernelError> {
    let mut curves = Vec::with_capacity(sections.len());
    for ring in sections {
        let a = ring[i];
        let b = ring[(i + 1) % n];
        curves.push(NurbsCurve3::from_line(a, b).map_err(curve_err)?);
    }
    NurbsSurface::loft(&curves, smooth).map_err(curve_err)
}

fn cap_frame(ring: &[Point3], outward: Vec3) -> Result<Frame, KernelError> {
    if ring.len() < 3 {
        return Err(KernelError::degenerate("cap needs ≥3 points"));
    }
    let o = ring[0];
    let mut n = Vec3::ZERO;
    for i in 1..ring.len() - 1 {
        n = n + (ring[i] - o).cross(ring[i + 1] - o);
    }
    let n = n.normalized().unwrap_or(outward);
    let n = if n.dot(outward) < 0.0 { -n } else { n };
    let hint = ring[1] - ring[0];
    crate::ops::builder::plane_frame_from_poly(o, n, hint)
}

/// Skin corresponding point-rings into a solid (capped) or sheet.
fn skin_rings(
    sections: &[Vec<Point3>],
    hole_sections: &[Vec<Vec<Point3>>],
    smooth: bool,
    cap: bool,
    feature_id: &str,
) -> Result<Model, KernelError> {
    if sections.len() < 2 {
        return Err(KernelError::invalid_input("loft/sweep needs ≥2 sections"));
    }
    let n = sections[0].len();
    if n < 3 {
        return Err(KernelError::invalid_input("profile needs ≥3 vertices"));
    }
    for s in sections {
        if s.len() != n {
            return Err(KernelError::invalid_input(
                "loft profiles must have the same vertex count",
            ));
        }
        for p in s {
            if !p.is_finite() {
                return Err(KernelError::invalid_input("non-finite loft point"));
            }
        }
    }
    let first = &sections[0];
    let last = sections
        .last()
        .ok_or_else(|| KernelError::invalid_input("loft/sweep needs ≥2 sections"))?;
    let feat = feature_id;
    let mut b = ModelBuilder::new();

    let mut bot_vs = Vec::with_capacity(n);
    let mut top_vs = Vec::with_capacity(n);
    for i in 0..n {
        bot_vs.push(b.add_vertex(first[i], feat_vertex(feat, format!("v{i}"), false)));
        top_vs.push(b.add_vertex(last[i], feat_vertex(feat, format!("v{i}"), true)));
    }

    let mut bot_es = Vec::with_capacity(n);
    let mut top_es = Vec::with_capacity(n);
    let mut rails = Vec::with_capacity(n);
    for i in 0..n {
        let i1 = (i + 1) % n;
        let (bc, t0, t1) = edge_curve_of(first[i], first[i1])?;
        let (bot_e, _) = b.add_edge_curve(
            bot_vs[i],
            bot_vs[i1],
            Some(bc),
            t0,
            t1,
            feat_profile_edge(feat, &format!("e{i}"), false),
        )?;
        bot_es.push(bot_e);
        let (tc, t0, t1) = edge_curve_of(last[i], last[i1])?;
        let (top_e, _) = b.add_edge_curve(
            top_vs[i],
            top_vs[i1],
            Some(tc),
            t0,
            t1,
            feat_profile_edge(feat, &format!("e{i}"), true),
        )?;
        top_es.push(top_e);
        let rail_pts: Vec<Point3> = sections.iter().map(|s| s[i]).collect();
        let (rc, t0, t1) = rail_curve(&rail_pts, smooth)?;
        let (rail, _) = b.add_edge_curve(
            bot_vs[i],
            top_vs[i],
            Some(rc),
            t0,
            t1,
            feat_lateral(feat, &format!("v{i}")),
        )?;
        rails.push(rail);
    }

    if cap {
        let bot_out = (first[0] - last[0]).normalized().unwrap_or(-Vec3::Z);
        let top_out = (last[0] - first[0]).normalized().unwrap_or(Vec3::Z);
        let bot_frame = cap_frame(first, bot_out)?;
        let top_frame = cap_frame(last, top_out)?;
        let bot_face = b.begin_face(bot_frame, feat_cap(feat, Cap::Bottom));
        let top_face = b.begin_face(top_frame, feat_cap(feat, Cap::Top));
        let bot_steps: Vec<(EdgeId, bool)> = bot_es.iter().rev().map(|e| (*e, true)).collect();
        b.add_loop(bot_face, LoopKind::Outer, &bot_steps)?;
        let top_steps: Vec<(EdgeId, bool)> = top_es.iter().map(|e| (*e, false)).collect();
        b.add_loop(top_face, LoopKind::Outer, &top_steps)?;

        for (hi, holes) in hole_sections.iter().enumerate() {
            if holes.len() != sections.len() {
                return Err(KernelError::invalid_input(
                    "hole sections must match loft section count",
                ));
            }
            let hn = holes[0].len();
            let mut hb = Vec::new();
            let mut ht = Vec::new();
            for j in 0..hn {
                hb.push(b.add_vertex(
                    holes[0][j],
                    feat_vertex(feat, format!("h{hi}/v{j}"), false),
                ));
                ht.push(b.add_vertex(
                    holes[holes.len() - 1][j],
                    feat_vertex(feat, format!("h{hi}/v{j}"), true),
                ));
            }
            let mut hbot = Vec::new();
            let mut htop = Vec::new();
            let mut hrails = Vec::new();
            for j in 0..hn {
                let j1 = (j + 1) % hn;
                let (bc, t0, t1) = edge_curve_of(holes[0][j], holes[0][j1])?;
                let (e, _) = b.add_edge_curve(
                    hb[j],
                    hb[j1],
                    Some(bc),
                    t0,
                    t1,
                    feat_profile_edge(feat, &format!("h{hi}/e{j}"), false),
                )?;
                hbot.push(e);
                let last_h = holes.last().ok_or_else(|| {
                    KernelError::invalid_input("loft hole sections are empty")
                })?;
                let (tc, t0, t1) = edge_curve_of(last_h[j], last_h[j1])?;
                let (e, _) = b.add_edge_curve(
                    ht[j],
                    ht[j1],
                    Some(tc),
                    t0,
                    t1,
                    feat_profile_edge(feat, &format!("h{hi}/e{j}"), true),
                )?;
                htop.push(e);
                let rail_pts: Vec<Point3> = holes.iter().map(|s| s[j]).collect();
                let (rc, t0, t1) = rail_curve(&rail_pts, smooth)?;
                let (r, _) = b.add_edge_curve(
                    hb[j],
                    ht[j],
                    Some(rc),
                    t0,
                    t1,
                    feat_lateral(feat, &format!("h{hi}/v{j}")),
                )?;
                hrails.push(r);
            }
            // Bottom cap is reversed (outward −sweep): reverse hole edges too
            // (CW hole → CCW on the bottom). Top cap keeps profile winding
            // (outer CCW, holes CW) so planar flux subtracts the bore.
            let bot_h: Vec<(EdgeId, bool)> = hbot.iter().rev().map(|e| (*e, true)).collect();
            b.add_loop(bot_face, LoopKind::Inner, &bot_h)?;
            let top_h: Vec<(EdgeId, bool)> = htop.iter().map(|e| (*e, false)).collect();
            b.add_loop(top_face, LoopKind::Inner, &top_h)?;
            let hole_rings: Vec<Vec<Point3>> = holes.clone();
            for j in 0..hn {
                let surf = side_surface(&hole_rings, j, hn, smooth)?;
                let face = b.begin_face_surface(SurfaceRec::nurbs(surf), feat_side(feat, &format!("h{hi}/e{j}")));
                let j1 = (j + 1) % hn;
                let steps = [
                    (hbot[j], false),
                    (hrails[j1], false),
                    (htop[j], true),
                    (hrails[j], true),
                ];
                b.add_loop(face, LoopKind::Outer, &steps)?;
            }
        }
    }

    for i in 0..n {
        let surf = side_surface(sections, i, n, smooth)?;
        let face = b.begin_face_surface(SurfaceRec::nurbs(surf), feat_side(feat, &format!("e{i}")));
        let i1 = (i + 1) % n;
        let steps = [
            (bot_es[i], false),
            (rails[i1], false),
            (top_es[i], true),
            (rails[i], true),
        ];
        b.add_loop(face, LoopKind::Outer, &steps)?;
    }

    if cap {
        b.finish_solid()
    } else {
        b.finish_sheet()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LoftInput {
    pub feature_id: String,
    pub profiles: Vec<PolyProfileDto>,
    #[serde(default)]
    pub smooth: bool,
    #[serde(default = "default_true")]
    pub cap: bool,
}

pub fn loft_from_input(input: &LoftInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    if input.profiles.len() < 2 {
        return Err(KernelError::invalid_input("loft needs ≥2 profiles"));
    }
    let mut sections = Vec::new();
    let mut holes: Vec<Vec<Vec<Point3>>> = Vec::new();
    for (i, p) in input.profiles.iter().enumerate() {
        let prof = p.to_profile()?.normalize()?;
        if i == 0 {
            holes = place_holes(&prof).into_iter().map(|h| vec![h]).collect();
        } else if prof.holes.len() != holes.len() {
            return Err(KernelError::invalid_input(
                "loft profiles must have the same hole count",
            ));
        } else {
            for (hi, h) in prof.holes.iter().enumerate() {
                holes[hi].push(
                    h.points
                        .iter()
                        .map(|q| prof.frame.to_world(*q))
                        .collect(),
                );
            }
        }
        sections.push(place_loop(&prof));
    }
    skin_rings(&sections, &holes, input.smooth, input.cap, &input.feature_id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SweepInput {
    pub feature_id: String,
    pub profile: PolyProfileDto,
    pub path: Curve3Dto,
    #[serde(default)]
    pub path_range: Option<[f64; 2]>,
    #[serde(default = "default_true")]
    pub cap: bool,
}

fn path_samples(path: &NurbsCurve3, n: usize) -> Vec<(Point3, Vec3)> {
    let (t0, t1) = path.param_range();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let u = i as f64 / (n - 1) as f64;
        let t = t0 + (t1 - t0) * u;
        let p = path.eval(t);
        let d = path.deriv(t).normalized().unwrap_or(Vec3::Z);
        out.push((p, d));
    }
    out
}

/// Rotation-minimising frames (double reflection) along a sampled path.
fn rmf_frames(samples: &[(Point3, Vec3)], x0: Vec3) -> Result<Vec<Frame>, KernelError> {
    if samples.len() < 2 {
        return Err(KernelError::degenerate("path needs ≥2 samples"));
    }
    let t0 = samples[0].1;
    let mut x = {
        let p = x0 - t0 * x0.dot(t0);
        if p.length() > 1e-9 {
            p.normalized().unwrap_or(Vec3::X)
        } else if t0.cross(Vec3::X).length() > 0.1 {
            t0.cross(Vec3::X).normalized().unwrap_or(Vec3::X)
        } else {
            t0.cross(Vec3::Y).normalized().unwrap_or(Vec3::Y)
        }
    };
    let mut frames = Vec::with_capacity(samples.len());
    let y0 = t0.cross(x);
    frames.push(Frame {
        origin: samples[0].0,
        x_dir: x,
        y_dir: y0,
        z_dir: t0,
    });
    for i in 1..samples.len() {
        let p0 = samples[i - 1].0;
        let p1 = samples[i].0;
        let t1 = samples[i].1;
        let v1 = p1 - p0;
        let c1 = v1.dot(v1);
        let n_l = if c1 > 1e-18 {
            x - v1 * (2.0 * v1.dot(x) / c1)
        } else {
            x
        };
        let t_l = if c1 > 1e-18 {
            samples[i - 1].1 - v1 * (2.0 * v1.dot(samples[i - 1].1) / c1)
        } else {
            samples[i - 1].1
        };
        let v2 = t1 - t_l;
        let c2 = v2.dot(v2);
        x = if c2 > 1e-18 {
            n_l - v2 * (2.0 * v2.dot(n_l) / c2)
        } else {
            n_l
        };
        x = (x - t1 * x.dot(t1)).normalized().unwrap_or(x);
        let y = t1.cross(x);
        frames.push(Frame {
            origin: p1,
            x_dir: x,
            y_dir: y,
            z_dir: t1,
        });
    }
    Ok(frames)
}

fn transform_loop(pts: &[Point2], from: Frame, to: Frame) -> Vec<Point3> {
    pts.iter()
        .map(|p| {
            let d = from.to_world(*p) - from.origin;
            to.origin + to.x_dir * d.dot(from.x_dir) + to.y_dir * d.dot(from.y_dir)
        })
        .collect()
}

pub fn sweep_from_input(input: &SweepInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    let prof = input.profile.to_profile()?.normalize()?;
    let mut path = input.path.to_nurbs().map_err(curve_err)?;
    if let Some([a, b]) = input.path_range {
        if !a.is_finite() || !b.is_finite() || (b - a).abs() <= MODEL_TOL_MM {
            return Err(KernelError::invalid_input("invalid path_range"));
        }
        let pa = path.eval(a);
        let pb = path.eval(b);
        path = NurbsCurve3::from_line(pa, pb).map_err(curve_err)?;
    }
    let n_v = if path.degree <= 1 { 2 } else { 8.max(path.control_points.len()) };
    let samples = path_samples(&path, n_v);
    let frames = rmf_frames(&samples, prof.frame.x_dir)?;
    let mut sections = Vec::with_capacity(frames.len());
    let mut holes: Vec<Vec<Vec<Point3>>> = (0..prof.holes.len()).map(|_| Vec::new()).collect();
    for f in &frames {
        sections.push(transform_loop(&prof.outer.points, prof.frame, *f));
        for (hi, h) in prof.holes.iter().enumerate() {
            holes[hi].push(transform_loop(&h.points, prof.frame, *f));
        }
    }
    skin_rings(&sections, &holes, path.degree > 1, input.cap, &input.feature_id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PipeInput {
    pub feature_id: String,
    pub path: Curve3Dto,
    pub radius: f64,
    #[serde(default)]
    pub inner_radius: Option<f64>,
    #[serde(default = "default_true")]
    pub cap: bool,
}

pub fn pipe_from_input(input: &PipeInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    if !input.radius.is_finite() || input.radius <= 0.0 {
        return Err(KernelError::invalid_input("pipe radius must be positive"));
    }
    if let Some(inner) = input.inner_radius {
        if !inner.is_finite() || inner <= 0.0 || inner >= input.radius {
            return Err(KernelError::invalid_input(
                "inner_radius must be positive and smaller than radius",
            ));
        }
    }
    let path = input.path.to_nurbs().map_err(curve_err)?;
    let n_v = if path.degree <= 1 {
        2
    } else {
        8.max(path.control_points.len())
    };
    let samples = path_samples(&path, n_v);
    let frames = rmf_frames(&samples, Vec3::X)?;
    // 32-gon approximates a circle to <1% area; holes are CW so inner
    // side faces point into the bore (same convention as extrude).
    let n_u = 32;
    let circle = |f: Frame, r: f64, cw: bool| -> Vec<Point3> {
        (0..n_u)
            .map(|i| {
                let k = if cw { n_u - i } else { i };
                let a = std::f64::consts::TAU * (k as f64 / n_u as f64);
                f.origin + f.x_dir * (r * a.cos()) + f.y_dir * (r * a.sin())
            })
            .collect()
    };
    let sections: Vec<Vec<Point3>> = frames
        .iter()
        .map(|f| circle(*f, input.radius, false))
        .collect();
    let holes = if let Some(inner) = input.inner_radius {
        vec![frames.iter().map(|f| circle(*f, inner, true)).collect()]
    } else {
        Vec::new()
    };
    skin_rings(&sections, &holes, path.degree > 1, input.cap, &input.feature_id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PatchInput {
    pub feature_id: String,
    pub curves: Vec<Curve3Dto>,
    #[serde(default)]
    pub continuity: Option<String>,
}

pub fn patch_from_input(input: &PatchInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    if let Some(c) = &input.continuity {
        let k = c.to_ascii_lowercase();
        if k == "g1" || k == "g2" {
            return Err(KernelError::unsupported(format!(
                "patch continuity {c} is not implemented; Coons patch is G0"
            )));
        }
    }
    if input.curves.len() != 4 {
        return Err(KernelError::unsupported(
            "patch currently fills a 4-sided Coons boundary; other loops are unsupported",
        )
        .with_entities(vec!["boundary".into()]));
    }
    let c: Vec<NurbsCurve3> = input
        .curves
        .iter()
        .map(|c| c.to_nurbs().map_err(curve_err))
        .collect::<Result<_, _>>()?;
    let surf = coons_patch(&c[0], &c[1], &c[2], &c[3]).map_err(curve_err)?;
    sheet_from_surface(surf, &input.feature_id)
}

pub(crate) fn sheet_from_surface(surf: NurbsSurface, feature_id: &str) -> Result<Model, KernelError> {
    let (u0, u1) = surf.domain_u();
    let (v0, v1) = surf.domain_v();
    let p00 = surf.eval(u0, v0);
    let p10 = surf.eval(u1, v0);
    let p11 = surf.eval(u1, v1);
    let p01 = surf.eval(u0, v1);
    let mut b = ModelBuilder::new();
    let v00 = b.add_vertex(p00, feat_vertex(feature_id, "v00".into(), false));
    let v10 = b.add_vertex(p10, feat_vertex(feature_id, "v10".into(), false));
    let v11 = b.add_vertex(p11, feat_vertex(feature_id, "v11".into(), true));
    let v01 = b.add_vertex(p01, feat_vertex(feature_id, "v01".into(), true));
    let cu0 = surf.iso_v(v0).map_err(curve_err)?;
    let cu1 = surf.iso_u(u1).map_err(curve_err)?;
    let cv1 = surf.iso_v(v1).map_err(curve_err)?;
    let cv0 = surf.iso_u(u0).map_err(curve_err)?;
    let (e0, _) = b.add_edge_curve(
        v00,
        v10,
        Some(CurveRec::nurbs(&cu0)),
        u0,
        u1,
        feat_profile_edge(feature_id, "u0", false),
    )?;
    let (e1, _) = b.add_edge_curve(
        v10,
        v11,
        Some(CurveRec::nurbs(&cu1)),
        v0,
        v1,
        feat_lateral(feature_id, "u1"),
    )?;
    let (e2, _) = b.add_edge_curve(
        v11,
        v01,
        Some(CurveRec::nurbs(&cv1)),
        u1,
        u0,
        feat_profile_edge(feature_id, "u1", true),
    )?;
    let (e3, _) = b.add_edge_curve(
        v01,
        v00,
        Some(CurveRec::nurbs(&cv0)),
        v1,
        v0,
        feat_lateral(feature_id, "u0"),
    )?;
    let face = b.begin_face_surface(SurfaceRec::nurbs(surf), feat_side(feature_id, "patch"));
    b.add_loop(face, LoopKind::Outer, &[(e0, false), (e1, false), (e2, false), (e3, false)])?;
    b.finish_sheet()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BridgeInput {
    pub feature_id: String,
    pub a: Curve3Dto,
    pub b: Curve3Dto,
}

pub fn bridge_from_input(input: &BridgeInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    let a = input.a.to_nurbs().map_err(curve_err)?;
    let b = input.b.to_nurbs().map_err(curve_err)?;
    let surf = NurbsSurface::ruled(&a, &b).map_err(curve_err)?;
    sheet_from_surface(surf, &input.feature_id)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExtendSurfaceInput {
    pub model: Model,
    pub face_id: String,
    pub which: String,
    pub delta: f64,
}

pub fn extend_surface_from_input(input: &ExtendSurfaceInput) -> Result<Model, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    let s = rec.as_nurbs().ok_or_else(|| {
        KernelError::unsupported("extend_surface requires a NURBS face")
            .with_entities(vec![input.face_id.clone()])
    })?;
    let which = match input.which.to_ascii_lowercase().as_str() {
        "umin" | "u_min" | "u0" => SurfaceBoundary::UMin,
        "umax" | "u_max" | "u1" => SurfaceBoundary::UMax,
        "vmin" | "v_min" | "v0" => SurfaceBoundary::VMin,
        "vmax" | "v_max" | "v1" => SurfaceBoundary::VMax,
        other => {
            return Err(KernelError::invalid_input(format!(
                "unknown surface boundary {other}"
            )))
        }
    };
    let out = s.extend(which, input.delta).map_err(curve_err)?;
    let mut model = input.model.clone();
    if let Some(sid) = model.face(fid).and_then(|f| f.surface) {
        model.surfaces[sid.0 as usize] = SurfaceRec::nurbs(out);
    }
    Ok(model)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct UntrimFaceInput {
    pub model: Model,
    pub face_id: String,
}

pub fn untrim_face_from_input(input: &UntrimFaceInput) -> Result<Model, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .cloned()
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    match rec {
        SurfaceRec::Nurbs { .. } => {
            let s = rec.as_nurbs().ok_or_else(|| {
                KernelError::degenerate("invalid NURBS on untrim")
            })?;
            sheet_from_surface(s, "untrim")
        }
        SurfaceRec::Plane { .. } => {
            let f = rec.frame();
            let p00 = f.to_world(Point2::new(-1.0, -1.0));
            let p10 = f.to_world(Point2::new(1.0, -1.0));
            let p01 = f.to_world(Point2::new(-1.0, 1.0));
            let p11 = f.to_world(Point2::new(1.0, 1.0));
            let s = NurbsSurface::bilinear(p00, p10, p01, p11).map_err(curve_err)?;
            sheet_from_surface(s, "untrim")
        }
        _ => Err(KernelError::unsupported(
            "untrim_face of this analytic surface is not implemented",
        )
        .with_entities(vec![input.face_id.clone()])),
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MoveControlPointInput {
    pub model: Model,
    #[serde(default)]
    pub face_id: Option<String>,
    #[serde(default)]
    pub edge_id: Option<String>,
    pub i: u32,
    #[serde(default)]
    pub j: Option<u32>,
    pub point: [f64; 3],
}

pub fn move_control_point_from_input(
    input: &MoveControlPointInput,
) -> Result<Model, KernelError> {
    let p = Point3::new(input.point[0], input.point[1], input.point[2]);
    let mut model = input.model.clone();
    if let Some(fid) = &input.face_id {
        let id = model.find_face(fid).ok_or_else(|| {
            KernelError::invalid_input(format!("unknown face {fid}")).with_entities(vec![fid.clone()])
        })?;
        let rec = model
            .surface_rec(id)
            .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
        let s = rec.as_nurbs().ok_or_else(|| {
            KernelError::unsupported("move_control_point on a face requires NURBS")
                .with_entities(vec![fid.clone()])
        })?;
        let j = input.j.ok_or_else(|| {
            KernelError::invalid_input("surface CV move requires i (u) and j (v)")
        })?;
        let out = s
            .move_control_point(input.i as usize, j as usize, p)
            .map_err(curve_err)?;
        if let Some(sid) = model.face(id).and_then(|f| f.surface) {
            model.surfaces[sid.0 as usize] = SurfaceRec::nurbs(out);
        }
        return Ok(model);
    }
    if let Some(eid) = &input.edge_id {
        let id = model.find_edge(eid).ok_or_else(|| {
            KernelError::invalid_input(format!("unknown edge {eid}")).with_entities(vec![eid.clone()])
        })?;
        let e = model
            .edge(id)
            .ok_or_else(|| KernelError::invalid_input("missing edge"))?;
        let cid = e
            .curve
            .ok_or_else(|| KernelError::unsupported("edge has no curve"))?;
        let c = model
            .curves
            .get(cid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("missing curve"))?;
        let n = c.as_nurbs().ok_or_else(|| {
            KernelError::unsupported("move_control_point on an edge requires NURBS")
                .with_entities(vec![eid.clone()])
        })?;
        let out = n
            .move_control_point(input.i as usize, p)
            .map_err(curve_err)?;
        model.curves[cid.0 as usize] = CurveRec::nurbs(&out);
        return Ok(model);
    }
    Err(KernelError::invalid_input(
        "move_control_point requires face_id or edge_id",
    ))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InsertKnotInput {
    pub model: Model,
    pub face_id: String,
    pub direction: String,
    pub t: f64,
    #[serde(default = "one")]
    pub times: u32,
}

fn one() -> u32 {
    1
}

pub fn insert_knot_from_input(input: &InsertKnotInput) -> Result<Model, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    let s = rec.as_nurbs().ok_or_else(|| {
        KernelError::unsupported("insert_knot requires a NURBS face")
            .with_entities(vec![input.face_id.clone()])
    })?;
    let times = input.times.max(1) as usize;
    let out = match input.direction.to_ascii_lowercase().as_str() {
        "u" => s.insert_knot_u(input.t, times).map_err(curve_err)?,
        "v" => s.insert_knot_v(input.t, times).map_err(curve_err)?,
        other => {
            return Err(KernelError::invalid_input(format!(
                "insert_knot direction must be u or v, not {other}"
            )))
        }
    };
    let mut model = input.model.clone();
    if let Some(sid) = model.face(fid).and_then(|f| f.surface) {
        model.surfaces[sid.0 as usize] = SurfaceRec::nurbs(out);
    }
    Ok(model)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RaiseDegreeInput {
    pub model: Model,
    pub face_id: String,
    pub direction: String,
    #[serde(default = "one")]
    pub times: u32,
}

pub fn raise_degree_from_input(input: &RaiseDegreeInput) -> Result<Model, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    let s = rec.as_nurbs().ok_or_else(|| {
        KernelError::unsupported("raise_degree requires a NURBS face")
            .with_entities(vec![input.face_id.clone()])
    })?;
    let times = input.times.max(1) as usize;
    let out = match input.direction.to_ascii_lowercase().as_str() {
        "u" => s.raise_degree_u(times).map_err(curve_err)?,
        "v" => s.raise_degree_v(times).map_err(curve_err)?,
        other => {
            return Err(KernelError::invalid_input(format!(
                "raise_degree direction must be u or v, not {other}"
            )))
        }
    };
    let mut model = input.model.clone();
    if let Some(sid) = model.face(fid).and_then(|f| f.surface) {
        model.surfaces[sid.0 as usize] = SurfaceRec::nurbs(out);
    }
    Ok(model)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RebuildInput {
    pub model: Model,
    pub face_id: String,
    #[serde(default)]
    pub samples_u: Option<u32>,
    #[serde(default)]
    pub samples_v: Option<u32>,
}

pub fn rebuild_from_input(input: &RebuildInput) -> Result<Model, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    let s = rec.as_nurbs().ok_or_else(|| {
        KernelError::unsupported("rebuild requires a NURBS face")
            .with_entities(vec![input.face_id.clone()])
    })?;
    let nu = input.samples_u.unwrap_or(s.nu() as u32).max(2) as usize;
    let nv = input.samples_v.unwrap_or(s.nv() as u32).max(2) as usize;
    let (u0, u1) = s.domain_u();
    let (v0, v1) = s.domain_v();
    let mut rows = Vec::with_capacity(nv);
    for j in 0..nv {
        let v = v0 + (v1 - v0) * (j as f64 / (nv - 1) as f64);
        let mut pts = Vec::with_capacity(nu);
        for i in 0..nu {
            let u = u0 + (u1 - u0) * (i as f64 / (nu - 1) as f64);
            pts.push(s.eval(u, v));
        }
        rows.push(NurbsCurve3::interpolate(&pts).map_err(curve_err)?);
    }
    let out = NurbsSurface::loft(&rows, true).map_err(curve_err)?;
    let mut model = input.model.clone();
    if let Some(sid) = model.face(fid).and_then(|f| f.surface) {
        model.surfaces[sid.0 as usize] = SurfaceRec::nurbs(out);
    }
    Ok(model)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ContinuityInput {
    Curves {
        a: Curve3Dto,
        ta: f64,
        b: Curve3Dto,
        tb: f64,
        #[serde(default)]
        pos_tol: Option<f64>,
        #[serde(default)]
        ang_tol: Option<f64>,
        #[serde(default)]
        curv_tol: Option<f64>,
    },
    Faces {
        model: Model,
        face_a: String,
        ua: f64,
        va: f64,
        face_b: String,
        ub: f64,
        vb: f64,
        #[serde(default)]
        pos_tol: Option<f64>,
        #[serde(default)]
        ang_tol: Option<f64>,
        #[serde(default)]
        curv_tol: Option<f64>,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ContinuityReport {
    pub g0: bool,
    pub g1: bool,
    pub g2: bool,
    pub position_err: f64,
    pub tangent_err: f64,
    pub curvature_err: f64,
}

impl From<Continuity> for ContinuityReport {
    fn from(c: Continuity) -> Self {
        Self {
            g0: c.g0,
            g1: c.g1,
            g2: c.g2,
            position_err: c.position_err,
            tangent_err: c.tangent_err,
            curvature_err: c.curvature_err,
        }
    }
}

pub fn continuity_from_input(input: &ContinuityInput) -> Result<ContinuityReport, KernelError> {
    match input {
        ContinuityInput::Curves {
            a,
            ta,
            b,
            tb,
            pos_tol,
            ang_tol,
            curv_tol,
        } => {
            let ca = a.to_nurbs().map_err(curve_err)?;
            let cb = b.to_nurbs().map_err(curve_err)?;
            Ok(curve_continuity(
                &ca,
                *ta,
                &cb,
                *tb,
                pos_tol.unwrap_or(MODEL_TOL_MM),
                ang_tol.unwrap_or(1e-3),
                curv_tol.unwrap_or(1e-3),
            )
            .into())
        }
        ContinuityInput::Faces {
            model,
            face_a,
            ua,
            va,
            face_b,
            ub,
            vb,
            pos_tol,
            ang_tol,
            curv_tol,
        } => {
            let fa = model.find_face(face_a).ok_or_else(|| {
                KernelError::invalid_input(format!("unknown face {face_a}"))
                    .with_entities(vec![face_a.clone()])
            })?;
            let fb = model.find_face(face_b).ok_or_else(|| {
                KernelError::invalid_input(format!("unknown face {face_b}"))
                    .with_entities(vec![face_b.clone()])
            })?;
            let sa = model
                .surface_rec(fa)
                .and_then(|s| s.as_nurbs())
                .ok_or_else(|| {
                    KernelError::unsupported("face continuity requires NURBS faces")
                        .with_entities(vec![face_a.clone()])
                })?;
            let sb = model
                .surface_rec(fb)
                .and_then(|s| s.as_nurbs())
                .ok_or_else(|| {
                    KernelError::unsupported("face continuity requires NURBS faces")
                        .with_entities(vec![face_b.clone()])
                })?;
            Ok(surface_continuity(
                &sa,
                *ua,
                *va,
                &sb,
                *ub,
                *vb,
                pos_tol.unwrap_or(MODEL_TOL_MM),
                ang_tol.unwrap_or(1e-3),
                curv_tol.unwrap_or(1e-3),
            )
            .into())
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProjectCurveInput {
    pub model: Model,
    pub face_id: String,
    pub curve: Curve3Dto,
}

pub fn project_curve_from_input(input: &ProjectCurveInput) -> Result<CurveRec, KernelError> {
    let fid = input.model.find_face(&input.face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {}", input.face_id))
            .with_entities(vec![input.face_id.clone()])
    })?;
    let rec = input
        .model
        .surface_rec(fid)
        .cloned()
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    let curve = input.curve.to_nurbs().map_err(curve_err)?;
    let (t0, t1) = curve.param_range();
    let n = 16.max(curve.control_points.len());
    let mut pts = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let t = t0 + (t1 - t0) * (i as f64 / n as f64);
        let p = curve.eval(t);
        pts.push(project_point(&rec, p).map_err(|e| {
            e.with_entities(vec![input.face_id.clone()])
        })?);
    }
    pts.dedup_by(|a, b| a.distance(*b) <= MODEL_TOL_MM * 10.0);
    if pts.len() < 2 {
        return Err(KernelError::unsupported(
            "project_curve collapsed to a point (degenerate / non-convergent)",
        )
        .with_entities(vec![input.face_id.clone()]));
    }
    let out = NurbsCurve3::interpolate(&pts).map_err(|_| {
        KernelError::unsupported("project_curve could not fit a NURBS through the projected samples")
            .with_entities(vec![input.face_id.clone()])
    })?;
    Ok(CurveRec::nurbs(&out))
}

fn project_point(rec: &SurfaceRec, p: Point3) -> Result<Point3, KernelError> {
    match rec {
        SurfaceRec::Plane { .. } => {
            let f = rec.frame();
            let d = p - f.origin;
            Ok(f.origin + f.x_dir * d.dot(f.x_dir) + f.y_dir * d.dot(f.y_dir))
        }
        SurfaceRec::Cylinder { radius, .. } => {
            let f = rec.frame();
            let d = p - f.origin;
            let z = d.dot(f.z_dir);
            let radial = d - f.z_dir * z;
            let n = radial.normalized().map_err(|_| {
                KernelError::unsupported("projection onto cylinder axis is degenerate")
            })?;
            Ok(f.origin + n * *radius + f.z_dir * z)
        }
        SurfaceRec::Nurbs { .. } => {
            let s = rec.as_nurbs().ok_or_else(|| {
                KernelError::unsupported("invalid NURBS face for projection")
            })?;
            newton_nurbs(&s, p)
        }
        _ => Err(KernelError::unsupported(
            "project_curve onto this analytic surface is not implemented",
        )),
    }
}

fn newton_nurbs(s: &NurbsSurface, p: Point3) -> Result<Point3, KernelError> {
    let (u0, u1) = s.domain_u();
    let (v0, v1) = s.domain_v();
    let mut best_u = 0.5 * (u0 + u1);
    let mut best_v = 0.5 * (v0 + v1);
    let mut best_d = f64::INFINITY;
    for i in 0..=6 {
        for j in 0..=6 {
            let u = u0 + (u1 - u0) * (i as f64 / 6.0);
            let v = v0 + (v1 - v0) * (j as f64 / 6.0);
            let d = s.eval(u, v).distance(p);
            if d < best_d {
                best_d = d;
                best_u = u;
                best_v = v;
            }
        }
    }
    let mut u = best_u;
    let mut v = best_v;
    for _ in 0..16 {
        let d = s.eval_ders(u, v, 1);
        let r = d.p - p;
        if r.length() <= MODEL_TOL_MM * 20.0 {
            return Ok(d.p);
        }
        let a11 = d.du.dot(d.du);
        let a12 = d.du.dot(d.dv);
        let a22 = d.dv.dot(d.dv);
        let b1 = -r.dot(d.du);
        let b2 = -r.dot(d.dv);
        let det = a11 * a22 - a12 * a12;
        if det.abs() < 1e-18 {
            break;
        }
        let du = (b1 * a22 - b2 * a12) / det;
        let dv = (a11 * b2 - a12 * b1) / det;
        u = (u + du).clamp(u0, u1);
        v = (v + dv).clamp(v0, v1);
        if du.abs() + dv.abs() < 1e-12 {
            return Ok(s.eval(u, v));
        }
    }
    let q = s.eval(u, v);
    if q.distance(p) <= MODEL_TOL_MM * 200.0 {
        Ok(q)
    } else {
        Err(KernelError::unsupported(
            "project_curve did not converge onto the NURBS face",
        ))
    }
}
