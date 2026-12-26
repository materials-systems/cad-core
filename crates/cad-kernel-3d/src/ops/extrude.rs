//! Extrude a planar polygonal profile (with holes) to a solid.

use serde::{Deserialize, Serialize};

use cad_geom_curves::Point3;

use crate::api::KernelError;
use crate::geom::StoredCurveProfile;
use crate::math::{Frame, MODEL_TOL_MM};
use crate::ops::builder::ModelBuilder;
use crate::ops::profile::{curve_profile_to_poly, PolyLoop, PolyProfile, PolyProfileDto};
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{LoopKind, Model, VertexId};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ExtrudeExtent {
    /// From sketch plane + `offset` along +normal by `depth`.
    Blind {
        depth: f64,
        #[serde(default)]
        offset: f64,
    },
    /// Symmetric about sketch plane + `offset`.
    Midplane {
        depth: f64,
        #[serde(default)]
        offset: f64,
    },
    /// +normal by `positive`, −normal by `negative`.
    TwoDirection {
        positive: f64,
        negative: f64,
        #[serde(default)]
        offset: f64,
    },
}

impl ExtrudeExtent {
    pub fn interval(self) -> Result<(f64, f64), KernelError> {
        let (z0, z1) = match self {
            ExtrudeExtent::Blind { depth, offset } => {
                if !(depth.is_finite() && depth > 0.0) {
                    return Err(KernelError::invalid_input(
                        "extrude depth must be positive and finite",
                    ));
                }
                (offset, offset + depth)
            }
            ExtrudeExtent::Midplane { depth, offset } => {
                if !(depth.is_finite() && depth > 0.0) {
                    return Err(KernelError::invalid_input(
                        "extrude depth must be positive and finite",
                    ));
                }
                (offset - 0.5 * depth, offset + 0.5 * depth)
            }
            ExtrudeExtent::TwoDirection {
                positive,
                negative,
                offset,
            } => {
                if !positive.is_finite()
                    || !negative.is_finite()
                    || positive < 0.0
                    || negative < 0.0
                    || positive + negative <= 0.0
                {
                    return Err(KernelError::invalid_input(
                        "two-direction extents must be non-negative with positive total",
                    ));
                }
                (offset - negative, offset + positive)
            }
        };
        if !z0.is_finite() || !z1.is_finite() {
            return Err(KernelError::invalid_input("non-finite extrude offset"));
        }
        if (z1 - z0).abs() <= MODEL_TOL_MM {
            return Err(KernelError::degenerate("zero extrude thickness"));
        }
        Ok((z0, z1))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ExtrudeInput {
    pub feature_id: String,
    #[serde(default)]
    pub profile: Option<PolyProfileDto>,
    #[serde(default)]
    pub curve_profile: Option<crate::geom::CurveProfileDto>,
    #[serde(default)]
    pub chord_tol_mm: Option<f64>,
    pub extent: ExtrudeExtent,
}

pub fn extrude(
    profile: PolyProfile,
    extent: ExtrudeExtent,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let profile = profile.normalize()?;
    let (z0, z1) = extent.interval()?;
    build_prism(&profile, z0, z1, feature_id)
}

pub fn extrude_from_input(input: &ExtrudeInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    if let Some(cp) = &input.curve_profile {
        let (z0, z1) = input.extent.interval()?;
        let profile = cp
            .to_profile()
            .map_err(|e| KernelError::invalid_input(e.to_string()))?;
        let mut model =
            crate::ops::analytic::extrude_curve_profile(&profile, z0, z1, &input.feature_id)?;
        let chord = input.chord_tol_mm.unwrap_or(0.1);
        model.curve_profiles.push(StoredCurveProfile {
            feature_id: input.feature_id.clone(),
            chord_tol_mm: chord,
            profile: cp.clone(),
        });
        return Ok(model);
    }
    let (poly, stored) = resolve_profile(input)?;
    let mut model = extrude(poly, input.extent, &input.feature_id)?;
    if let Some(s) = stored {
        model.curve_profiles.push(s);
    }
    Ok(model)
}

pub(crate) fn resolve_profile(
    input: &ExtrudeInput,
) -> Result<(PolyProfile, Option<StoredCurveProfile>), KernelError> {
    if let Some(cp) = &input.curve_profile {
        let chord = input.chord_tol_mm.unwrap_or(0.1);
        let (poly, _src, chord) = curve_profile_to_poly(cp, chord)?;
        let stored = StoredCurveProfile {
            feature_id: input.feature_id.clone(),
            chord_tol_mm: chord,
            profile: cp.clone(),
        };
        Ok((poly, Some(stored)))
    } else if let Some(p) = &input.profile {
        Ok((p.to_profile()?, None))
    } else {
        Err(KernelError::invalid_input(
            "extrude requires profile or curve_profile",
        ))
    }
}

struct RingGeom {
    bottom: Vec<VertexId>,
    top: Vec<VertexId>,
    is_hole: bool,
    loop_data: PolyLoop,
}

pub fn build_prism(
    profile: &PolyProfile,
    z0: f64,
    z1: f64,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let frame = profile.frame;
    let z_dir = frame.z_dir;
    let mut b = ModelBuilder::new();

    let mut rings = Vec::new();
    let all_loops: Vec<(&PolyLoop, bool)> = std::iter::once((&profile.outer, false))
        .chain(profile.holes.iter().map(|h| (h, true)))
        .collect();

    for (loop_data, is_hole) in all_loops {
        let mut bottom = Vec::with_capacity(loop_data.points.len());
        let mut top = Vec::with_capacity(loop_data.points.len());
        for (i, p2) in loop_data.points.iter().enumerate() {
            let p = frame.to_world(*p2);
            let pb = p + z_dir * z0;
            let pt = p + z_dir * z1;
            let vid = &loop_data.vertex_ids[i];
            let vb = b.add_vertex(
                pb,
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(vid.clone()),
                    role: FeatureRole::ProfileVertex {
                        profile_vertex_id: vid.clone(),
                    },
                },
            );
            let vt = b.add_vertex(
                pt,
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(vid.clone()),
                    role: FeatureRole::ProfileVertexTop {
                        profile_vertex_id: vid.clone(),
                    },
                },
            );
            bottom.push(vb);
            top.push(vt);
        }
        rings.push(RingGeom {
            bottom,
            top,
            is_hole,
            loop_data: loop_data.clone(),
        });
    }

    // Pre-create edges with provenance.
    for ring in &rings {
        let n = ring.bottom.len();
        for i in 0..n {
            let eid = &ring.loop_data.edge_ids[i];
            let vid = &ring.loop_data.vertex_ids[i];
            let _ = b.add_edge(
                ring.bottom[i],
                ring.bottom[(i + 1) % n],
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(eid.clone()),
                    role: FeatureRole::ProfileEdge {
                        profile_edge_id: eid.clone(),
                    },
                },
            )?;
            let _ = b.add_edge(
                ring.top[i],
                ring.top[(i + 1) % n],
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(eid.clone()),
                    role: FeatureRole::ProfileEdgeTop {
                        profile_edge_id: eid.clone(),
                    },
                },
            )?;
            let _ = b.add_edge(
                ring.bottom[i],
                ring.top[i],
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(vid.clone()),
                    role: FeatureRole::LateralEdge {
                        profile_vertex_id: vid.clone(),
                    },
                },
            )?;
        }
    }

    // Bottom cap: outward −z. Reverse all loops.
    let bot_origin = frame.origin + z_dir * z0;
    let bot_frame = Frame::from_origin_xy(bot_origin, frame.x_dir, -frame.y_dir)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let bot_face = b.begin_face(
        bot_frame,
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: None,
            role: FeatureRole::Cap { which: Cap::Bottom },
        },
    );
    for ring in &rings {
        let n = ring.bottom.len();
        let mut steps = Vec::with_capacity(n);
        for k in 0..n {
            let i = n - 1 - k;
            let (eid, rev) = b.add_edge(
                ring.bottom[(i + 1) % n],
                ring.bottom[i],
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: None,
                    role: FeatureRole::ProfileEdge {
                        profile_edge_id: ring.loop_data.edge_ids[i].clone(),
                    },
                },
            )?;
            steps.push((eid, rev));
        }
        let kind = if ring.is_hole {
            LoopKind::Inner
        } else {
            LoopKind::Outer
        };
        b.add_loop(bot_face, kind, &steps)?;
    }

    // Top cap: outward +z. Same winding as profile (outer CCW, holes CW).
    let top_origin = frame.origin + z_dir * z1;
    let top_frame = Frame::from_origin_xy(top_origin, frame.x_dir, frame.y_dir)
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let top_face = b.begin_face(
        top_frame,
        Provenance::Feature {
            feature_id: feature_id.into(),
            source: None,
            role: FeatureRole::Cap { which: Cap::Top },
        },
    );
    for ring in &rings {
        let n = ring.top.len();
        let mut steps = Vec::with_capacity(n);
        for i in 0..n {
            let (eid, rev) = b.add_edge(
                ring.top[i],
                ring.top[(i + 1) % n],
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: None,
                    role: FeatureRole::ProfileEdgeTop {
                        profile_edge_id: ring.loop_data.edge_ids[i].clone(),
                    },
                },
            )?;
            steps.push((eid, rev));
        }
        let kind = if ring.is_hole {
            LoopKind::Inner
        } else {
            LoopKind::Outer
        };
        b.add_loop(top_face, kind, &steps)?;
    }

    // Side faces.
    for ring in &rings {
        let n = ring.bottom.len();
        for i in 0..n {
            let i1 = (i + 1) % n;
            let eid = &ring.loop_data.edge_ids[i];
            let pa = b.model_mut().vertex_point(ring.bottom[i]).unwrap();
            let pb = b.model_mut().vertex_point(ring.bottom[i1]).unwrap();
            let edge = pb - pa;
            // Outer CCW and hole CW both have solid to the left when walking
            // the profile, so outward is to the right: edge × +z.
            let outward = (edge.cross(z_dir))
                .normalized()
                .map_err(|_| KernelError::degenerate("degenerate side face"))?;
            let origin = Point3::new(
                0.25 * (pa.x + pb.x + (pa + z_dir * (z1 - z0)).x + (pb + z_dir * (z1 - z0)).x),
                0.25 * (pa.y + pb.y + (pa + z_dir * (z1 - z0)).y + (pb + z_dir * (z1 - z0)).y),
                0.25 * (pa.z + pb.z + (pa + z_dir * (z1 - z0)).z + (pb + z_dir * (z1 - z0)).z),
            );
            let side_frame = Frame::from_origin_xy(origin, edge, z_dir)
                .or_else(|_| Frame::from_origin_xy(origin, -edge, z_dir))
                .map_err(|e| KernelError::degenerate(e.to_string()))?;
            // Ensure z_dir of frame matches outward.
            let side_frame = if side_frame.z_dir.dot(outward) < 0.0 {
                Frame::from_origin_xy(origin, -edge, z_dir)
                    .map_err(|e| KernelError::degenerate(e.to_string()))?
            } else {
                side_frame
            };

            let verts = vec![ring.bottom[i], ring.bottom[i1], ring.top[i1], ring.top[i]];
            let _ = b.add_polygon_face(
                &verts,
                side_frame,
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(eid.clone()),
                    role: FeatureRole::Side {
                        profile_edge_id: eid.clone(),
                        segment: segment_of(eid),
                    },
                },
                |_| Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(eid.clone()),
                    role: FeatureRole::ProfileEdge {
                        profile_edge_id: eid.clone(),
                    },
                },
            )?;
        }
    }

    b.finish_solid()
}

fn segment_of(edge_id: &str) -> Option<u32> {
    edge_id.rsplit_once('#').and_then(|(_, s)| s.parse().ok())
}
