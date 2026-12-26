//! Faceted revolve of a polygonal profile about an axis in the sketch plane.

use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;

use cad_geom_curves::{Point2, Point3, Vec2};

use crate::api::KernelError;
use crate::geom::{RevolveRecord, StoredCurveProfile};
use crate::math::{Frame, Mat4, ANGLE_TOL_RAD, MODEL_TOL_MM};
use crate::ops::builder::ModelBuilder;
use crate::ops::profile::{curve_profile_to_poly, PolyProfile, PolyProfileDto};
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{LoopKind, Model, VertexId};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RevolveInput {
    pub feature_id: String,
    #[serde(default)]
    pub profile: Option<PolyProfileDto>,
    #[serde(default)]
    pub curve_profile: Option<crate::geom::CurveProfileDto>,
    #[serde(default)]
    pub chord_tol_mm: Option<f64>,
    /// Axis origin in sketch-plane coordinates.
    pub axis_origin: [f64; 2],
    /// Axis direction in sketch-plane coordinates.
    pub axis_direction: [f64; 2],
    /// Sweep angle in radians. `2π` (or omitted as full) is a closed solid.
    pub angle: f64,
    /// Number of planar facets around the sweep. Recorded on the body.
    pub segment_count: u32,
}

pub fn revolve_from_input(input: &RevolveInput) -> Result<Model, KernelError> {
    if input.feature_id.is_empty() {
        return Err(KernelError::invalid_input("feature_id is required"));
    }
    let (poly, stored) = resolve_revolve_profile(input)?;
    let axis_o = Point2::new(input.axis_origin[0], input.axis_origin[1]);
    let axis_d = Vec2::new(input.axis_direction[0], input.axis_direction[1]);
    let curve = stored.as_ref().map(|s| {
        s.profile
            .to_profile()
            .unwrap_or_else(|_| cad_geom_curves::CurveProfile {
                frame: poly.frame,
                outer: cad_geom_curves::ProfileLoop { segments: vec![] },
                holes: vec![],
            })
    });
    let mut model = if let Some(m) = crate::ops::analytic::try_revolve_analytic(
        &poly,
        curve.as_ref(),
        axis_o,
        axis_d,
        input.angle,
        &input.feature_id,
    )? {
        m
    } else {
        revolve(
            poly,
            axis_o,
            axis_d,
            input.angle,
            input.segment_count,
            &input.feature_id,
        )?
    };
    if let Some(s) = stored {
        model.curve_profiles.push(s);
    }
    Ok(model)
}

fn resolve_revolve_profile(
    input: &RevolveInput,
) -> Result<(PolyProfile, Option<StoredCurveProfile>), KernelError> {
    if let Some(cp) = &input.curve_profile {
        let chord = input.chord_tol_mm.unwrap_or(0.1);
        let (poly, _, chord) = curve_profile_to_poly(cp, chord)?;
        Ok((
            poly,
            Some(StoredCurveProfile {
                feature_id: input.feature_id.clone(),
                chord_tol_mm: chord,
                profile: cp.clone(),
            }),
        ))
    } else if let Some(p) = &input.profile {
        Ok((p.to_profile()?, None))
    } else {
        Err(KernelError::invalid_input(
            "revolve requires profile or curve_profile",
        ))
    }
}

pub fn revolve(
    profile: PolyProfile,
    axis_origin: Point2,
    axis_direction: Vec2,
    angle: f64,
    segment_count: u32,
    feature_id: &str,
) -> Result<Model, KernelError> {
    let profile = profile.normalize()?;
    if let Some(m) = crate::ops::analytic::try_revolve_analytic(
        &profile,
        None,
        axis_origin,
        axis_direction,
        angle,
        feature_id,
    )? {
        return Ok(m);
    }
    if segment_count < 3 {
        return Err(KernelError::invalid_input(
            "revolve segment_count must be at least 3",
        ));
    }
    if !angle.is_finite() || angle.abs() <= ANGLE_TOL_RAD {
        return Err(KernelError::invalid_input(
            "revolve angle must be non-zero and finite",
        ));
    }
    if angle.abs() > TAU + 1e-12 {
        return Err(KernelError::invalid_input(
            "revolve angle must be at most one full turn",
        ));
    }
    let axis2 = axis_direction
        .normalized()
        .map_err(|_| KernelError::invalid_input("revolve axis direction is zero"))?;
    let frame = profile.frame;
    let axis_o = frame.to_world(axis_origin);
    let axis_d = frame.vec_to_world(axis2);

    // Signed radius: 2D cross of axis_dir × (p - origin).
    let mut radii = Vec::new();
    for p in &profile.outer.points {
        let d = *p - axis_origin;
        radii.push(axis2.cross(d));
    }
    for hole in &profile.holes {
        for p in &hole.points {
            radii.push(axis2.cross(*p - axis_origin));
        }
    }
    let mut sign = 0.0_f64;
    for r in &radii {
        if r.abs() > MODEL_TOL_MM {
            if sign == 0.0 {
                sign = r.signum();
            } else if r.signum() != sign {
                return Err(KernelError::invalid_input(
                    "profile crosses the revolve axis",
                ));
            }
        }
    }

    let full = (angle.abs() - TAU).abs() <= 1e-9;
    let nseg = segment_count as usize;
    let nring = if full { nseg } else { nseg + 1 };
    let da = angle / nseg as f64;

    let mut b = ModelBuilder::new();

    // rings[loop][vertex][angle_index]
    let loops: Vec<&crate::ops::profile::PolyLoop> = std::iter::once(&profile.outer)
        .chain(profile.holes.iter())
        .collect();

    let mut verts: Vec<Vec<Vec<VertexId>>> = Vec::new(); // [loop][vert][ring]
    for loop_data in loops.iter() {
        let mut lv = Vec::new();
        for (vi, p2) in loop_data.points.iter().enumerate() {
            let p = frame.to_world(*p2);
            let r = axis2.cross(*p2 - axis_origin);
            let on_axis = r.abs() <= MODEL_TOL_MM;
            let mut ring = Vec::with_capacity(nring);
            for k in 0..nring {
                let pk = if on_axis {
                    p
                } else {
                    Mat4::rotation_about(axis_o, axis_d, da * k as f64).transform_point(p)
                };
                let vid = b.add_vertex(
                    pk,
                    Provenance::Feature {
                        feature_id: feature_id.into(),
                        source: Some(loop_data.vertex_ids[vi].clone()),
                        role: if k == 0 {
                            FeatureRole::ProfileVertex {
                                profile_vertex_id: format!("{}@{k}", loop_data.vertex_ids[vi]),
                            }
                        } else {
                            FeatureRole::ProfileVertexTop {
                                profile_vertex_id: format!("{}@{k}", loop_data.vertex_ids[vi]),
                            }
                        },
                    },
                );
                ring.push(vid);
            }
            if on_axis {
                // Collapse to a single vertex id for all k.
                let v0 = ring[0];
                for slot in ring.iter_mut() {
                    *slot = v0;
                }
            }
            lv.push(ring);
        }
        verts.push(lv);
    }

    let feat = feature_id;

    // Side faces per profile edge per segment.
    for (li, loop_data) in loops.iter().enumerate() {
        let is_hole = li > 0;
        let n = loop_data.points.len();
        for i in 0..n {
            let i1 = (i + 1) % n;
            let eid = &loop_data.edge_ids[i];
            for k in 0..nseg {
                let k1 = if full { (k + 1) % nring } else { k + 1 };
                let a = verts[li][i][k];
                let btm = verts[li][i1][k];
                let c = verts[li][i1][k1];
                let d = verts[li][i][k1];
                // Skip degenerate (all on axis).
                let uniq = unique_verts(&[a, btm, c, d]);
                if uniq.len() < 3 {
                    continue;
                }
                let pa = b.model_mut().vertex_point(a).unwrap();
                let pb = b.model_mut().vertex_point(btm).unwrap();
                let pc = b.model_mut().vertex_point(c).unwrap();
                let nrm = (pb - pa).cross(pc - pa);
                if nrm.length() <= MODEL_TOL_MM {
                    continue;
                }
                let origin = centroid3(&[pa, pb, pc]);
                let frame_s = crate::ops::builder::plane_frame_from_poly(origin, nrm, pb - pa)?;
                let mut poly = if uniq.len() == 3 {
                    let mut u = uniq;
                    u.reverse();
                    u
                } else if is_hole {
                    vec![a, btm, c, d]
                } else {
                    // Reverse of the extrude-style quad: sweep sense is
                    // right-handed about the axis, which inverts the side
                    // relative to a +Z prism.
                    vec![a, d, c, btm]
                };
                // Drop consecutive duplicates (on-axis collapse).
                poly.dedup();
                if poly.first() == poly.last() && poly.len() > 1 {
                    poly.pop();
                }
                if poly.len() < 3 {
                    continue;
                }
                b.add_polygon_face(
                    &poly,
                    frame_s,
                    Provenance::Feature {
                        feature_id: feat.into(),
                        source: Some(eid.clone()),
                        role: FeatureRole::Side {
                            profile_edge_id: eid.clone(),
                            segment: Some(k as u32),
                        },
                    },
                    |_| Provenance::Feature {
                        feature_id: feat.into(),
                        source: Some(eid.clone()),
                        role: FeatureRole::ProfileEdge {
                            profile_edge_id: format!("{eid}#{k}"),
                        },
                    },
                )?;
            }
        }
    }

    if !full {
        // Start cap (angle 0) and end cap (angle).
        add_profile_cap(&mut b, &verts, &loops, 0, frame, feat, Cap::Bottom, false)?;
        let end_frame_rot = Mat4::rotation_about(axis_o, axis_d, angle);
        let end_frame = transform_frame(frame, end_frame_rot);
        add_profile_cap(
            &mut b,
            &verts,
            &loops,
            nring - 1,
            end_frame,
            feat,
            Cap::Top,
            true,
        )?;
    }

    let mut model = b.finish_solid()?;
    model.revolve_records.push(RevolveRecord {
        feature_id: feat.into(),
        segment_count: nseg as u32,
        angle,
        axis_origin: [axis_origin.x, axis_origin.y],
        axis_direction: [axis2.x, axis2.y],
    });
    Ok(model)
}

fn unique_verts(v: &[VertexId]) -> Vec<VertexId> {
    let mut out = Vec::new();
    for &id in v {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

fn centroid3(pts: &[Point3]) -> Point3 {
    let n = pts.len() as f64;
    let mut x = 0.0;
    let mut y = 0.0;
    let mut z = 0.0;
    for p in pts {
        x += p.x;
        y += p.y;
        z += p.z;
    }
    Point3::new(x / n, y / n, z / n)
}

fn transform_frame(f: Frame, m: Mat4) -> Frame {
    let origin = m.transform_point(f.origin);
    let x = m.transform_vec(f.x_dir);
    let y = m.transform_vec(f.y_dir);
    Frame::from_origin_xy(origin, x, y).unwrap_or(Frame {
        origin,
        x_dir: x,
        y_dir: y,
        z_dir: m.transform_vec(f.z_dir),
    })
}

fn add_profile_cap(
    b: &mut ModelBuilder,
    verts: &[Vec<Vec<VertexId>>],
    loops: &[&crate::ops::profile::PolyLoop],
    ring: usize,
    frame: Frame,
    feature_id: &str,
    which: Cap,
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
    for (li, loop_data) in loops.iter().enumerate() {
        let n = loop_data.points.len();
        let mut steps = Vec::new();
        let order: Vec<usize> = if reverse {
            (0..n).rev().collect()
        } else {
            (0..n).collect()
        };
        for (idx, &i) in order.iter().enumerate() {
            let i1 = if reverse {
                order[(idx + 1) % n]
            } else {
                (i + 1) % n
            };
            let va = verts[li][i][ring];
            let vb = verts[li][i1][ring];
            if va == vb {
                continue;
            }
            let (eid, rev) = b.add_edge(
                va,
                vb,
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(loop_data.edge_ids[i].clone()),
                    role: FeatureRole::ProfileEdge {
                        profile_edge_id: format!("{}@{}", loop_data.edge_ids[i], ring),
                    },
                },
            )?;
            steps.push((eid, rev));
        }
        if steps.len() < 3 {
            continue;
        }
        let kind = if li == 0 {
            LoopKind::Outer
        } else {
            LoopKind::Inner
        };
        b.add_loop(face, kind, &steps)?;
    }
    Ok(())
}
