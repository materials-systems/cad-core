//! Tessellation output types (MeshBuffers-compatible).

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::ops::mass::face_triangles;
use crate::provenance::EntityId;
use crate::topo::Model;

/// Triangle mesh with face groups for picking, millimetres.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct MeshBuffers {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub face_groups: Vec<FaceGroup>,
    pub edge_polylines: Vec<EdgePolyline>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FaceGroup {
    pub tri_start: u32,
    pub tri_count: u32,
    pub face_id: EntityId,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EdgePolyline {
    pub positions: Vec<f32>,
    pub edge_id: EntityId,
}

/// Chord and angle options for tessellation.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct TessellateOptions {
    pub chord_tol_mm: f64,
    pub angle_tol_rad: f64,
}

impl Default for TessellateOptions {
    fn default() -> Self {
        Self {
            chord_tol_mm: 0.1,
            angle_tol_rad: 0.1,
        }
    }
}

/// Tessellate a planar B-rep. Face groups and edge polylines carry stable ids.
/// `chord_tol_mm` / `angle_tol_rad` are recorded for Phase 2 curved faces;
/// Phase 1 faces are already planar so they do not subdivide further.
pub fn tessellate(model: &Model, opts: TessellateOptions) -> Result<MeshBuffers, KernelError> {
    let mut mesh = MeshBuffers::default();
    let _ = (opts.chord_tol_mm, opts.angle_tol_rad);
    for (fi, face) in model.faces.iter().enumerate() {
        let tris = face_triangles(model, crate::topo::FaceId(fi as u32))?;
        let tri_start = (mesh.indices.len() / 3) as u32;
        for [a, b, c] in &tris {
            let ia = (mesh.positions.len() / 3) as u32;
            push_pt(&mut mesh.positions, *a);
            push_pt(&mut mesh.positions, *b);
            push_pt(&mut mesh.positions, *c);
            mesh.indices.extend_from_slice(&[ia, ia + 1, ia + 2]);
        }
        mesh.face_groups.push(FaceGroup {
            tri_start,
            tri_count: tris.len() as u32,
            face_id: face.stable_id.clone(),
        });
    }
    for edge in &model.edges {
        let a = model
            .vertex_point(edge.start)
            .ok_or_else(|| KernelError::invalid_input("missing edge start"))?;
        let b = model
            .vertex_point(edge.end)
            .ok_or_else(|| KernelError::invalid_input("missing edge end"))?;
        let mut positions = Vec::new();
        push_pt(&mut positions, a);
        push_pt(&mut positions, b);
        mesh.edge_polylines.push(EdgePolyline {
            positions,
            edge_id: edge.stable_id.clone(),
        });
    }
    Ok(mesh)
}

fn push_pt(buf: &mut Vec<f32>, p: cad_geom_curves::Point3) {
    buf.push(p.x as f32);
    buf.push(p.y as f32);
    buf.push(p.z as f32);
}
