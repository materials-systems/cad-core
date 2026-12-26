//! Fast machine-readable per-operation geometry check.

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::ops::mass::mass_properties;
use crate::topo::Model;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GeometryCheckReport {
    pub watertight: bool,
    pub closed: bool,
    pub open_edges: Vec<String>,
    pub volume: f64,
    pub bbox_min: [f64; 3],
    pub bbox_max: [f64; 3],
    pub face_count: u32,
    pub edge_count: u32,
    pub solid_count: u32,
}

pub fn geometry_check(model: &Model) -> Result<GeometryCheckReport, KernelError> {
    let mut uses = vec![0u32; model.edges.len()];
    for c in &model.coedges {
        if (c.edge.0 as usize) < uses.len() {
            uses[c.edge.0 as usize] += 1;
        }
    }
    let mut open_edges = Vec::new();
    for (i, count) in uses.iter().enumerate() {
        if *count != 2 {
            open_edges.push(model.edges[i].stable_id.0.clone());
        }
    }
    let closed = model.shells.iter().all(|s| s.closed) && !model.shells.is_empty();
    let watertight = open_edges.is_empty() && closed;
    let mass = mass_properties(model)?;
    Ok(GeometryCheckReport {
        watertight,
        closed,
        open_edges,
        volume: mass.volume,
        bbox_min: mass.bbox_min,
        bbox_max: mass.bbox_max,
        face_count: model.faces.len() as u32,
        edge_count: model.edges.len() as u32,
        solid_count: model.solids.len() as u32,
    })
}
