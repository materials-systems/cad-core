//! Tessellation output types (MeshBuffers-compatible).

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::ops::mass::{face_triangles_opts, sample_edge};
use crate::provenance::EntityId;
use crate::topo::Model;

/// Triangle mesh with face groups for picking, millimetres.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct MeshBuffers {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub face_groups: Vec<FaceGroup>,
    pub edge_polylines: Vec<EdgePolyline>,
    /// Vertex positions with provenance ids (native picking).
    #[serde(default)]
    pub vertices: Vec<VertexPosition>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FaceGroup {
    pub tri_start: u32,
    pub tri_count: u32,
    pub face_id: EntityId,
    /// Set when tessellating an assembly instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<EntityId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EdgePolyline {
    pub positions: Vec<f32>,
    pub edge_id: EntityId,
    /// Set when tessellating an assembly instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<EntityId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VertexPosition {
    pub position: [f32; 3],
    pub vertex_id: EntityId,
    /// Set when tessellating an assembly instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<EntityId>,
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

/// Tessellate a B-rep. Curved faces are sampled to the chord/angle tolerances.
/// Face groups and edge polylines carry stable provenance ids.
pub fn tessellate(model: &Model, opts: TessellateOptions) -> Result<MeshBuffers, KernelError> {
    let mut mesh = MeshBuffers::default();
    for (fi, face) in model.faces.iter().enumerate() {
        let tris = face_triangles_opts(
            model,
            crate::topo::FaceId(fi as u32),
            opts.chord_tol_mm,
            opts.angle_tol_rad,
        )?;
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
            instance_id: None,
        });
    }
    for edge in &model.edges {
        let samples = sample_edge(
            model,
            edge,
            false,
            opts.chord_tol_mm,
            opts.angle_tol_rad,
        )?;
        let mut positions = Vec::new();
        for p in samples {
            push_pt(&mut positions, p);
        }
        mesh.edge_polylines.push(EdgePolyline {
            positions,
            edge_id: edge.stable_id.clone(),
            instance_id: None,
        });
    }
    for vertex in &model.vertices {
        let p = vertex.point;
        mesh.vertices.push(VertexPosition {
            position: [p[0] as f32, p[1] as f32, p[2] as f32],
            vertex_id: vertex.stable_id.clone(),
            instance_id: None,
        });
    }
    Ok(mesh)
}

fn push_pt(buf: &mut Vec<f32>, p: cad_geom_curves::Point3) {
    buf.push(p.x as f32);
    buf.push(p.y as f32);
    buf.push(p.z as f32);
}
