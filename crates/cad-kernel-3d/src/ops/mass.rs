//! Mass properties: volume, surface area, axis-aligned bounding box.

use serde::{Deserialize, Serialize};

use cad_geom_curves::Point3;

use crate::api::KernelError;
use crate::math::MODEL_TOL_MM;
use crate::ops::poly2::triangulate;
use crate::topo::{FaceId, LoopKind, Model, VertexId};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MassProperties {
    pub volume: f64,
    pub surface_area: f64,
    pub bbox_min: [f64; 3],
    pub bbox_max: [f64; 3],
}

pub fn mass_properties(model: &Model) -> Result<MassProperties, KernelError> {
    if model.vertices.is_empty() {
        return Ok(MassProperties {
            volume: 0.0,
            surface_area: 0.0,
            bbox_min: [0.0, 0.0, 0.0],
            bbox_max: [0.0, 0.0, 0.0],
        });
    }
    let mut bbox_min = [f64::INFINITY; 3];
    let mut bbox_max = [f64::NEG_INFINITY; 3];
    for v in &model.vertices {
        for i in 0..3 {
            bbox_min[i] = bbox_min[i].min(v.point[i]);
            bbox_max[i] = bbox_max[i].max(v.point[i]);
        }
    }
    let mut volume = 0.0;
    let mut area = 0.0;
    for (fi, _) in model.faces.iter().enumerate() {
        let tris = face_triangles(model, FaceId(fi as u32))?;
        for [a, b, c] in tris {
            let ab = b - a;
            let ac = c - a;
            area += 0.5 * ab.cross(ac).length();
            volume += a.to_vec().dot(ab.cross(ac)) / 6.0;
        }
    }
    if volume.abs() < MODEL_TOL_MM * MODEL_TOL_MM * MODEL_TOL_MM && !model.solids.is_empty() {
        // Degenerate but keep the sign-free zero.
        volume = 0.0;
    }
    Ok(MassProperties {
        volume,
        surface_area: area,
        bbox_min,
        bbox_max,
    })
}

pub fn face_loop_points(
    model: &Model,
    face: FaceId,
) -> Result<(Vec<Point3>, Vec<Vec<Point3>>), KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    let mut outer = Vec::new();
    let mut holes = Vec::new();
    for lid in &f.loops {
        let loop_ = model
            .loops
            .get(lid.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("missing loop"))?;
        let pts = walk_loop_points(model, *lid)?;
        match loop_.kind {
            LoopKind::Outer => outer = pts,
            LoopKind::Inner => holes.push(pts),
        }
    }
    if outer.is_empty() {
        return Err(KernelError::degenerate("face has no outer loop"));
    }
    Ok((outer, holes))
}

pub fn walk_loop_points(
    model: &Model,
    loop_id: crate::topo::LoopId,
) -> Result<Vec<Point3>, KernelError> {
    let loop_ = model
        .loops
        .get(loop_id.0 as usize)
        .ok_or_else(|| KernelError::invalid_input("missing loop"))?;
    let mut pts = Vec::new();
    let mut cur = loop_.first;
    let start = cur;
    loop {
        let c = model
            .coedges
            .get(cur.0 as usize)
            .ok_or_else(|| KernelError::invalid_input("missing coedge"))?;
        let e = model
            .edge(c.edge)
            .ok_or_else(|| KernelError::invalid_input("missing edge"))?;
        let vid: VertexId = if c.reversed { e.end } else { e.start };
        let p = model
            .vertex_point(vid)
            .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
        pts.push(p);
        cur = c.next;
        if cur == start {
            break;
        }
        if pts.len() > model.coedges.len() {
            return Err(KernelError::degenerate("loop does not close"));
        }
    }
    Ok(pts)
}

pub fn face_triangles(model: &Model, face: FaceId) -> Result<Vec<[Point3; 3]>, KernelError> {
    let (outer3, holes3) = face_loop_points(model, face)?;
    let frame = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::invalid_input("face has no plane"))?;
    let outer2: Vec<_> = outer3.iter().map(|p| frame.to_plane(*p)).collect();
    let holes2: Vec<Vec<_>> = holes3
        .iter()
        .map(|h| h.iter().map(|p| frame.to_plane(*p)).collect())
        .collect();
    let tris2 = triangulate(&outer2, &holes2)?;
    let mut out = Vec::with_capacity(tris2.len());
    for t in tris2 {
        out.push([
            frame.to_world(t[0]),
            frame.to_world(t[1]),
            frame.to_world(t[2]),
        ]);
    }
    Ok(out)
}
