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

/// Watertight / manifold report for a triangle mesh.
///
/// Vertices are quantized to `snap_mm` so tessellations that duplicate
/// triangle corners still count as sharing an edge.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MeshManifoldReport {
    pub triangle_count: u32,
    pub watertight: bool,
    pub boundary_edges: u32,
    pub non_manifold_edges: u32,
}

/// Count quantized undirected edges. A closed manifold has every edge used
/// exactly twice. Boundary edges appear once; non-manifold edges more than twice.
pub fn mesh_manifold(mesh: &MeshBuffers, snap_mm: f64) -> MeshManifoldReport {
    mesh_manifold_from_buffers(&mesh.positions, &mesh.indices, snap_mm)
}

pub fn mesh_manifold_from_buffers(
    positions: &[f32],
    indices: &[u32],
    snap_mm: f64,
) -> MeshManifoldReport {
    let snap = snap_mm.max(1e-9);
    let q = |c: f32| -> i64 { (f64::from(c) / snap).round() as i64 };
    let mut uses: std::collections::BTreeMap<(i64, i64, i64, i64, i64, i64), u32> =
        std::collections::BTreeMap::new();
    let ntri = indices.len() / 3;
    for t in 0..ntri {
        let ia = indices[t * 3] as usize;
        let ib = indices[t * 3 + 1] as usize;
        let ic = indices[t * 3 + 2] as usize;
        let pts = [ia, ib, ic];
        for k in 0..3 {
            let a = pts[k];
            let b = pts[(k + 1) % 3];
            if a.saturating_mul(3) + 2 >= positions.len()
                || b.saturating_mul(3) + 2 >= positions.len()
            {
                continue;
            }
            let ax = q(positions[a * 3]);
            let ay = q(positions[a * 3 + 1]);
            let az = q(positions[a * 3 + 2]);
            let bx = q(positions[b * 3]);
            let by = q(positions[b * 3 + 1]);
            let bz = q(positions[b * 3 + 2]);
            let key = if (ax, ay, az) <= (bx, by, bz) {
                (ax, ay, az, bx, by, bz)
            } else {
                (bx, by, bz, ax, ay, az)
            };
            *uses.entry(key).or_insert(0) += 1;
        }
    }
    let mut boundary = 0u32;
    let mut non_manifold = 0u32;
    for count in uses.values() {
        if *count == 1 {
            boundary += 1;
        } else if *count > 2 {
            non_manifold += 1;
        }
    }
    MeshManifoldReport {
        triangle_count: ntri as u32,
        watertight: boundary == 0 && non_manifold == 0 && ntri > 0,
        boundary_edges: boundary,
        non_manifold_edges: non_manifold,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closed_box_mesh_is_watertight() {
        // Two triangles making a tetrahedron (closed).
        let positions = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let indices = vec![0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2];
        let r = mesh_manifold_from_buffers(&positions, &indices, 1e-4);
        assert!(r.watertight, "{r:?}");
        assert_eq!(r.triangle_count, 4);
    }

    #[test]
    fn open_triangle_has_boundary_edges() {
        let positions = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        let indices = vec![0, 1, 2];
        let r = mesh_manifold_from_buffers(&positions, &indices, 1e-4);
        assert!(!r.watertight);
        assert_eq!(r.boundary_edges, 3);
    }
}
