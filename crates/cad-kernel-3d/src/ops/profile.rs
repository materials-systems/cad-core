//! Polygonal and curve profiles for extrude / revolve.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{CurveProfile, Point2, TessellatedProfile};

use crate::api::KernelError;
use crate::geom::{CurveProfileDto, FrameDto};
use crate::math::{Frame, MODEL_TOL_MM};
use crate::ops::poly2::{
    drop_closing_duplicate, edge_len_ok, ensure_ccw, ensure_cw, reverse_closed, signed_area,
};

#[derive(Clone, Debug, PartialEq)]
pub struct PolyLoop {
    pub points: Vec<Point2>,
    pub edge_ids: Vec<String>,
    pub vertex_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PolyProfile {
    pub frame: Frame,
    pub outer: PolyLoop,
    pub holes: Vec<PolyLoop>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PolyLoopDto {
    pub points: Vec<[f64; 2]>,
    #[serde(default)]
    pub edge_ids: Vec<String>,
    #[serde(default)]
    pub vertex_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PolyProfileDto {
    pub frame: FrameDto,
    pub outer: PolyLoopDto,
    #[serde(default)]
    pub holes: Vec<PolyLoopDto>,
}

impl PolyLoopDto {
    pub fn to_loop(&self) -> Result<PolyLoop, KernelError> {
        let mut points: Vec<Point2> = self
            .points
            .iter()
            .map(|p| Point2::new(p[0], p[1]))
            .collect();
        drop_closing_duplicate(&mut points, MODEL_TOL_MM);
        if points.len() < 3 {
            return Err(KernelError::invalid_input(
                "profile loop needs at least 3 points",
            ));
        }
        for p in &points {
            if !p.is_finite() {
                return Err(KernelError::invalid_input("non-finite profile point"));
            }
        }
        let n = points.len();
        let mut edge_ids = self.edge_ids.clone();
        if edge_ids.is_empty() {
            edge_ids = (0..n).map(|i| format!("e{i}")).collect();
        }
        if edge_ids.len() != n {
            return Err(KernelError::invalid_input(
                "edge_ids length must match point count",
            ));
        }
        let mut vertex_ids = self.vertex_ids.clone();
        if vertex_ids.is_empty() {
            vertex_ids = (0..n).map(|i| format!("v{i}")).collect();
        }
        if vertex_ids.len() != n {
            return Err(KernelError::invalid_input(
                "vertex_ids length must match point count",
            ));
        }
        Ok(PolyLoop {
            points,
            edge_ids,
            vertex_ids,
        })
    }
}

impl PolyProfileDto {
    pub fn to_profile(&self) -> Result<PolyProfile, KernelError> {
        Ok(PolyProfile {
            frame: self.frame.to_frame(),
            outer: self.outer.to_loop()?,
            holes: self
                .holes
                .iter()
                .map(PolyLoopDto::to_loop)
                .collect::<Result<_, _>>()?,
        })
    }
}

impl PolyLoop {
    pub fn reverse(&mut self) {
        if self.points.len() < 2 {
            return;
        }
        reverse_closed(&mut self.points);
        self.edge_ids.reverse();
        if self.vertex_ids.len() > 1 {
            self.vertex_ids[1..].reverse();
        }
    }

    pub fn from_points(points: Vec<Point2>, prefix: &str) -> Self {
        let n = points.len();
        Self {
            points,
            edge_ids: (0..n).map(|i| format!("{prefix}e{i}")).collect(),
            vertex_ids: (0..n).map(|i| format!("{prefix}v{i}")).collect(),
        }
    }
}

impl PolyProfile {
    pub fn normalize(mut self) -> Result<Self, KernelError> {
        edge_len_ok(&self.outer.points, MODEL_TOL_MM)?;
        if signed_area(&self.outer.points) < 0.0 {
            self.outer.reverse();
        }
        ensure_ccw(&mut self.outer.points);
        for (hi, hole) in self.holes.iter_mut().enumerate() {
            edge_len_ok(&hole.points, MODEL_TOL_MM)?;
            if signed_area(&hole.points) > 0.0 {
                hole.reverse();
            }
            ensure_cw(&mut hole.points);
            // Hole must lie inside the outer loop (centroid test).
            let c = crate::ops::poly2::centroid(&hole.points);
            if !crate::ops::poly2::point_in_polygon(c, &self.outer.points) {
                return Err(KernelError::invalid_input(format!(
                    "hole {hi} is not inside the outer loop"
                )));
            }
        }
        Ok(self)
    }

    pub fn from_tessellated(tess: &TessellatedProfile) -> Result<Self, KernelError> {
        fn loop_from_edges(
            edges: &[cad_geom_curves::TessEdge],
            prefix: &str,
        ) -> Result<PolyLoop, KernelError> {
            if edges.len() < 3 {
                return Err(KernelError::degenerate("tessellated loop too small"));
            }
            let mut points = Vec::with_capacity(edges.len());
            let mut edge_ids = Vec::with_capacity(edges.len());
            let mut vertex_ids = Vec::with_capacity(edges.len());
            let multi = {
                let id0 = &edges[0].source_id;
                edges.iter().filter(|e| e.source_id == *id0).count() > 1
                    || edges.iter().any(|e| e.source_seg > 0)
            };
            for e in edges {
                points.push(e.start);
                let eid = if multi {
                    format!("{}#{}", e.source_id, e.source_seg)
                } else {
                    e.source_id.clone()
                };
                edge_ids.push(eid);
                vertex_ids.push(format!("{prefix}{}#{}", e.source_id, e.source_seg));
            }
            Ok(PolyLoop {
                points,
                edge_ids,
                vertex_ids,
            })
        }
        let profile = PolyProfile {
            frame: tess.frame,
            outer: loop_from_edges(&tess.outer, "")?,
            holes: tess
                .holes
                .iter()
                .enumerate()
                .map(|(i, h)| loop_from_edges(h, &format!("h{i}/")))
                .collect::<Result<_, _>>()?,
        };
        profile.normalize()
    }
}

pub fn curve_profile_to_poly(
    dto: &CurveProfileDto,
    chord_tol_mm: f64,
) -> Result<(PolyProfile, CurveProfile, f64), KernelError> {
    if !chord_tol_mm.is_finite() || chord_tol_mm <= 0.0 {
        return Err(KernelError::invalid_input(
            "chord_tol_mm must be positive and finite",
        ));
    }
    let profile = dto
        .to_profile()
        .map_err(|e| KernelError::invalid_input(e.to_string()))?;
    let tess = profile
        .tessellate(chord_tol_mm)
        .map_err(|e| KernelError::invalid_input(e.to_string()))?;
    let poly = PolyProfile::from_tessellated(&tess)?;
    Ok((poly, profile, chord_tol_mm))
}
