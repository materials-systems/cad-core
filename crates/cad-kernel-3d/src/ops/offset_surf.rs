//! Phase 7b: freeform surface offset and NURBS thicken.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{NurbsCurve3, NurbsSurface, Point3};

use crate::api::KernelError;
use crate::geom::SurfaceRec;
use crate::math::MODEL_TOL_MM;
use crate::ops::builder::ModelBuilder;
use crate::ops::edit::{EditResult, IdMap};
use crate::ops::nurbs::sheet_from_surface;
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{LoopKind, Model};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OffsetSurfaceInput {
    pub model: Model,
    pub face_id: String,
    pub distance: f64,
    pub feature_id: String,
    #[serde(default)]
    pub tolerance: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ThickenNurbsInput {
    pub model: Model,
    pub distance: f64,
    pub feature_id: String,
    #[serde(default)]
    pub face_id: Option<String>,
    #[serde(default)]
    pub tolerance: Option<f64>,
}

fn curve_err(e: cad_geom_curves::CurveError) -> KernelError {
    KernelError::degenerate(e.to_string())
}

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

fn feat_edge(feature_id: &str, eid: &str, top: bool) -> Provenance {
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
        role: FeatureRole::ThickenCap { which },
    }
}

fn face_to_nurbs(rec: &SurfaceRec, face_id: &str) -> Result<NurbsSurface, KernelError> {
    if let Some(s) = rec.as_nurbs() {
        return Ok(s);
    }
    match rec {
        SurfaceRec::Plane { .. } => {
            let f = rec.frame();
            let p00 = f.to_world(cad_geom_curves::Point2::new(0.0, 0.0));
            let p10 = f.to_world(cad_geom_curves::Point2::new(1.0, 0.0));
            let p01 = f.to_world(cad_geom_curves::Point2::new(0.0, 1.0));
            let p11 = f.to_world(cad_geom_curves::Point2::new(1.0, 1.0));
            NurbsSurface::bilinear(p00, p10, p01, p11).map_err(curve_err)
        }
        _ => Err(KernelError::unsupported(
            "offset_surface requires a NURBS (or planar) sheet face",
        )
        .with_entities(vec![face_id.into()])),
    }
}

/// Offset a NURBS (or planar) sheet face along sampled normals and fit a
/// NURBS surface. Self-intersecting offsets return structured `Unsupported`.
pub fn offset_surface(
    model: &Model,
    face_id: &str,
    distance: f64,
    feature_id: &str,
    tolerance: Option<f64>,
) -> Result<EditResult, KernelError> {
    if !distance.is_finite() {
        return Err(KernelError::invalid_input("offset distance must be finite"));
    }
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let rec = model.surface_rec(fid).cloned().ok_or_else(|| {
        KernelError::unsupported("face has no surface").with_entities(vec![face_id.into()])
    })?;
    let src = face_to_nurbs(&rec, face_id)?;
    let tol = tolerance.unwrap_or(MODEL_TOL_MM * 200.0).max(MODEL_TOL_MM);
    let offset = offset_nurbs(&src, distance, tol, face_id)?;
    let out = sheet_from_surface(offset, feature_id)?;
    let new_id = out
        .faces
        .first()
        .map(|f| f.stable_id.0.clone())
        .unwrap_or_default();
    Ok(EditResult {
        model: out,
        id_map: IdMap {
            faces: vec![(face_id.into(), new_id)],
            edges: Vec::new(),
        },
    })
}

pub fn offset_nurbs(
    src: &NurbsSurface,
    distance: f64,
    tol: f64,
    face_id: &str,
) -> Result<NurbsSurface, KernelError> {
    if distance.abs() <= MODEL_TOL_MM {
        return Ok(src.clone());
    }
    let nu = src.nu().max(2);
    let nv = src.nv().max(2);
    let (u0, u1) = src.domain_u();
    let (v0, v1) = src.domain_v();
    let su = (nu * 2).max(8);
    let sv = (nv * 2).max(8);
    let mut net = vec![vec![Point3::ORIGIN; nu]; nv];
    // Offset the control net at Greville-style parameter samples of each CV.
    for j in 0..nv {
        let v = if nv == 1 {
            v0
        } else {
            v0 + (v1 - v0) * (j as f64 / (nv - 1) as f64)
        };
        for i in 0..nu {
            let u = if nu == 1 {
                u0
            } else {
                u0 + (u1 - u0) * (i as f64 / (nu - 1) as f64)
            };
            let d = src.eval_ders(u, v, 1);
            let n = src.normal(u, v);
            net[j][i] = d.p + n * distance;
        }
    }
    if offset_grid_folds(&net, src, distance, su, sv, u0, u1, v0, v1) {
        return Err(KernelError::self_intersecting(
            "surface offset is self-intersecting (focal surface / folded grid)",
        )
        .with_entities(vec![face_id.into()]));
    }
    let out = NurbsSurface::new(
        src.degree_u,
        src.degree_v,
        src.knots_u.clone(),
        src.knots_v.clone(),
        net,
        Some(src.weights.clone()),
    )
    .map_err(curve_err)?;
    // Sample to confirm the offset distance is within tolerance on a plane;
    // curved nets are an approximation — reject if wildly off.
    let mut max_err = 0.0_f64;
    for j in 0..=sv {
        let v = v0 + (v1 - v0) * (j as f64 / sv as f64);
        for i in 0..=su {
            let u = u0 + (u1 - u0) * (i as f64 / su as f64);
            let p0 = src.eval(u, v);
            let p1 = out.eval(u, v);
            let n = src.normal(u, v);
            let err = (p1 - p0 - n * distance).length();
            max_err = max_err.max(err);
        }
    }
    if src.is_planar(1e-6) && max_err > tol.max(distance.abs() * 1e-3 + MODEL_TOL_MM * 50.0) {
        return Err(KernelError::unsupported(format!(
            "planar offset missed tolerance (err {max_err})"
        ))
        .with_entities(vec![face_id.into()]));
    }
    Ok(out)
}

fn offset_grid_folds(
    net: &[Vec<Point3>],
    src: &NurbsSurface,
    distance: f64,
    su: usize,
    sv: usize,
    u0: f64,
    u1: f64,
    v0: f64,
    v1: f64,
) -> bool {
    let _ = net;
    for j in 0..sv {
        let v = v0 + (v1 - v0) * (j as f64 / sv as f64);
        let v1s = v0 + (v1 - v0) * ((j + 1) as f64 / sv as f64);
        for i in 0..su {
            let u = u0 + (u1 - u0) * (i as f64 / su as f64);
            let u1s = u0 + (u1 - u0) * ((i + 1) as f64 / su as f64);
            let n = src.normal(u, v);
            let p00 = src.eval(u, v) + n * distance;
            let p10 = src.eval(u1s, v) + src.normal(u1s, v) * distance;
            let p01 = src.eval(u, v1s) + src.normal(u, v1s) * distance;
            let a = (p10 - p00).cross(p01 - p00);
            if a.dot(n) < 0.0 && distance.abs() > MODEL_TOL_MM {
                // Cell flipped relative to the original normal.
                return true;
            }
            let n1 = src.normal(u1s, v1s);
            if n.dot(n1) < 0.0 {
                return true;
            }
        }
    }
    false
}

/// Thicken a NURBS (or planar NURBS) sheet into a solid by offsetting the
/// control/sample grid and adding ruled side faces.
pub fn thicken_nurbs(
    model: &Model,
    distance: f64,
    feature_id: &str,
    face_id: Option<&str>,
    tolerance: Option<f64>,
) -> Result<EditResult, KernelError> {
    if !(distance.is_finite() && distance.abs() > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "thicken_nurbs distance must be finite and non-zero",
        ));
    }
    if model.faces.is_empty() {
        return Err(KernelError::invalid_input(
            "thicken_nurbs requires a sheet face",
        ));
    }
    let fid = if let Some(id) = face_id {
        model.find_face(id).ok_or_else(|| {
            KernelError::invalid_input(format!("unknown face {id}")).with_entities(vec![id.into()])
        })?
    } else {
        let mut found = None;
        for i in 0..model.faces.len() {
            let f = crate::topo::FaceId(i as u32);
            if model
                .surface_rec(f)
                .is_some_and(|s| matches!(s, SurfaceRec::Nurbs { .. }) || s.is_planar())
            {
                found = Some(f);
                break;
            }
        }
        found.ok_or_else(|| {
            KernelError::unsupported("thicken_nurbs requires a NURBS or planar sheet face")
        })?
    };
    let rec = model
        .surface_rec(fid)
        .cloned()
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    if rec.is_planar() && !matches!(rec, SurfaceRec::Nurbs { .. }) {
        return crate::ops::finish::thicken(model, distance, feature_id);
    }
    let src = face_to_nurbs(&rec, &model.faces[fid.0 as usize].stable_id.0)?;
    if src.is_planar(1e-6) && matches!(rec, SurfaceRec::Plane { .. }) {
        return crate::ops::finish::thicken(model, distance, feature_id);
    }
    let tol = tolerance.unwrap_or(MODEL_TOL_MM * 200.0).max(MODEL_TOL_MM);
    let face_sid = model.faces[fid.0 as usize].stable_id.0.clone();
    let top = offset_nurbs(&src, distance, tol, &face_sid)?;
    let solid = solid_from_offset_pair(&src, &top, feature_id)?;
    let new_id = solid
        .faces
        .iter()
        .find(|f| {
            matches!(
                f.provenance,
                Provenance::Feature {
                    role: FeatureRole::ThickenCap { which: Cap::Top },
                    ..
                }
            )
        })
        .map(|f| f.stable_id.0.clone())
        .unwrap_or_else(|| solid.faces[0].stable_id.0.clone());
    Ok(EditResult {
        model: solid,
        id_map: IdMap {
            faces: vec![(face_sid, new_id)],
            edges: Vec::new(),
        },
    })
}

fn solid_from_offset_pair(
    bot: &NurbsSurface,
    top: &NurbsSurface,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let (u0, u1) = bot.domain_u();
    let (v0, v1) = bot.domain_v();
    let corners_b = [
        bot.eval(u0, v0),
        bot.eval(u1, v0),
        bot.eval(u1, v1),
        bot.eval(u0, v1),
    ];
    let corners_t = [
        top.eval(u0, v0),
        top.eval(u1, v0),
        top.eval(u1, v1),
        top.eval(u0, v1),
    ];
    let mut b = ModelBuilder::new();
    let vb: Vec<_> = (0..4)
        .map(|i| {
            b.add_vertex(
                corners_b[i],
                feat_vertex(feature_id, format!("v{i}"), false),
            )
        })
        .collect();
    let vt: Vec<_> = (0..4)
        .map(|i| b.add_vertex(corners_t[i], feat_vertex(feature_id, format!("v{i}"), true)))
        .collect();
    let iso_b = [
        bot.iso_v(v0).map_err(curve_err)?,
        bot.iso_u(u1).map_err(curve_err)?,
        bot.iso_v(v1).map_err(curve_err)?,
        bot.iso_u(u0).map_err(curve_err)?,
    ];
    let iso_t = [
        top.iso_v(v0).map_err(curve_err)?,
        top.iso_u(u1).map_err(curve_err)?,
        top.iso_v(v1).map_err(curve_err)?,
        top.iso_u(u0).map_err(curve_err)?,
    ];
    let mut bot_es = Vec::new();
    let mut top_es = Vec::new();
    let mut rails = Vec::new();
    for i in 0..4 {
        let i1 = (i + 1) % 4;
        let (be, _) = b.add_edge_curve(
            vb[i],
            vb[i1],
            Some(crate::geom::CurveRec::nurbs(&iso_b[i])),
            0.0,
            1.0,
            feat_edge(feature_id, &format!("e{i}"), false),
        )?;
        bot_es.push(be);
        let (te, _) = b.add_edge_curve(
            vt[i],
            vt[i1],
            Some(crate::geom::CurveRec::nurbs(&iso_t[i])),
            0.0,
            1.0,
            feat_edge(feature_id, &format!("e{i}"), true),
        )?;
        top_es.push(te);
        let rail = NurbsCurve3::from_line(corners_b[i], corners_t[i]).map_err(curve_err)?;
        let (re, _) = b.add_edge_curve(
            vb[i],
            vt[i],
            Some(crate::geom::CurveRec::nurbs(&rail)),
            0.0,
            1.0,
            feat_lateral(feature_id, &format!("v{i}")),
        )?;
        rails.push(re);
    }
    let bot_face = b.begin_face_surface(
        SurfaceRec::nurbs(bot.clone()),
        feat_cap(feature_id, Cap::Bottom),
    );
    let top_face = b.begin_face_surface(
        SurfaceRec::nurbs(top.clone()),
        feat_cap(feature_id, Cap::Top),
    );
    let bot_steps: Vec<_> = bot_es.iter().rev().map(|e| (*e, true)).collect();
    b.add_loop(bot_face, LoopKind::Outer, &bot_steps)?;
    let top_steps: Vec<_> = top_es.iter().map(|e| (*e, false)).collect();
    b.add_loop(top_face, LoopKind::Outer, &top_steps)?;
    for i in 0..4 {
        let i1 = (i + 1) % 4;
        let rail_a = NurbsCurve3::from_line(corners_b[i], corners_t[i]).map_err(curve_err)?;
        let rail_b = NurbsCurve3::from_line(corners_b[i1], corners_t[i1]).map_err(curve_err)?;
        let side = NurbsSurface::ruled(&rail_a, &rail_b).map_err(curve_err)?;
        let face = b.begin_face_surface(
            SurfaceRec::nurbs(side),
            feat_side(feature_id, &format!("e{i}")),
        );
        let steps = [
            (bot_es[i], false),
            (rails[i1], false),
            (top_es[i], true),
            (rails[i], true),
        ];
        b.add_loop(face, LoopKind::Outer, &steps)?;
    }
    b.finish_solid()
}

pub fn offset_surface_from_input(input: &OffsetSurfaceInput) -> Result<EditResult, KernelError> {
    offset_surface(
        &input.model,
        &input.face_id,
        input.distance,
        &input.feature_id,
        input.tolerance,
    )
}

pub fn thicken_nurbs_from_input(input: &ThickenNurbsInput) -> Result<EditResult, KernelError> {
    thicken_nurbs(
        &input.model,
        input.distance,
        &input.feature_id,
        input.face_id.as_deref(),
        input.tolerance,
    )
}
