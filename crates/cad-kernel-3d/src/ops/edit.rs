//! Planar direct edits: offset_face, move_face, move_edge, plus face-frame query.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::SurfaceRec;
use crate::math::{parallel, Frame, MODEL_TOL_MM};
use crate::ops::mass::walk_loop_points;
use crate::provenance::{DirectEditRole, EntityId, Provenance};
use crate::topo::{FaceId, LoopKind, Model, VertexId};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct IdMap {
    pub faces: Vec<(String, String)>,
    pub edges: Vec<(String, String)>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EditResult {
    pub model: Model,
    pub id_map: IdMap,
}

fn require_planar_neighborhood(model: &Model, face: FaceId) -> Result<(), KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("unknown face"))?;
    if f.surface.is_none() {
        return Err(KernelError::unsupported("face has no surface"));
    }
    Ok(())
}

fn is_cylinder(model: &Model, face: FaceId) -> bool {
    matches!(
        model.surface_rec(face),
        Some(crate::geom::SurfaceRec::Cylinder { .. })
    )
}

fn adjacent_faces(model: &Model, face: FaceId) -> Result<Vec<FaceId>, KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("unknown face"))?;
    let mut out = Vec::new();
    for lid in &f.loops {
        let loop_ = &model.loops[lid.0 as usize];
        let mut cur = loop_.first;
        let start = cur;
        loop {
            let c = &model.coedges[cur.0 as usize];
            if let Some(m) = c.mate {
                let mf = model.coedges[m.0 as usize].loop_id;
                let of = model.loops[mf.0 as usize].face;
                if of != face && !out.contains(&of) {
                    out.push(of);
                }
            }
            cur = c.next;
            if cur == start {
                break;
            }
        }
    }
    Ok(out)
}

fn face_curve_ids(model: &Model, face: FaceId) -> Vec<crate::topo::CurveId> {
    let mut out = Vec::new();
    let Some(f) = model.face(face) else {
        return out;
    };
    for lid in &f.loops {
        let Some(loop_) = model.loops.get(lid.0 as usize) else {
            continue;
        };
        let mut cur = loop_.first;
        let start = cur;
        loop {
            let c = &model.coedges[cur.0 as usize];
            let e = &model.edges[c.edge.0 as usize];
            if let Some(cid) = e.curve {
                if !out.contains(&cid) {
                    out.push(cid);
                }
            }
            cur = c.next;
            if cur == start {
                break;
            }
        }
    }
    out
}

fn face_vertices(model: &Model, face: FaceId) -> Result<Vec<VertexId>, KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("unknown face"))?;
    let mut out = Vec::new();
    for lid in &f.loops {
        let loop_ = &model.loops[lid.0 as usize];
        let mut cur = loop_.first;
        let start = cur;
        loop {
            let c = &model.coedges[cur.0 as usize];
            let e = &model.edges[c.edge.0 as usize];
            let v = if c.reversed { e.end } else { e.start };
            if !out.contains(&v) {
                out.push(v);
            }
            cur = c.next;
            if cur == start {
                break;
            }
        }
    }
    Ok(out)
}

fn faces_of_vertex(model: &Model, v: VertexId) -> Vec<FaceId> {
    let mut faces = Vec::new();
    for (ei, e) in model.edges.iter().enumerate() {
        if e.start != v && e.end != v {
            continue;
        }
        for c in &model.coedges {
            if c.edge.0 as usize != ei {
                continue;
            }
            let f = model.loops[c.loop_id.0 as usize].face;
            if !faces.contains(&f) {
                faces.push(f);
            }
        }
    }
    faces
}

fn plane_of_face(model: &Model, face: FaceId) -> Result<(Point3, Vec3), KernelError> {
    let f = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::unsupported("face is not planar"))?;
    Ok((f.origin, f.z_dir))
}

fn intersect_three_planes(
    p1: Point3,
    n1: Vec3,
    p2: Point3,
    n2: Vec3,
    p3: Point3,
    n3: Vec3,
) -> Result<Point3, KernelError> {
    // Solve n_i · x = n_i · p_i
    let n1n2 = n1.cross(n2);
    let det = n3.dot(n1n2);
    if det.abs() <= 1e-12 {
        return Err(KernelError::unsupported(
            "could not intersect three planes at a vertex",
        ));
    }
    let d1 = n1.dot(p1.to_vec());
    let d2 = n2.dot(p2.to_vec());
    let d3 = n3.dot(p3.to_vec());
    let x = (n2.cross(n3) * d1 + n3.cross(n1) * d2 + n1.cross(n2) * d3) / det;
    Ok(Point3::new(x.x, x.y, x.z))
}

pub(crate) fn identity_id_map(model: &Model) -> IdMap {
    IdMap {
        faces: model
            .faces
            .iter()
            .map(|f| (f.stable_id.0.clone(), f.stable_id.0.clone()))
            .collect(),
        edges: model
            .edges
            .iter()
            .map(|e| (e.stable_id.0.clone(), e.stable_id.0.clone()))
            .collect(),
    }
}

fn apply_offset_ids(model: &mut Model, edit_id: &str, source_face: &EntityId) {
    let new_id = crate::provenance::face_id_edit_offset(edit_id, source_face);
    for f in &mut model.faces {
        if f.stable_id.as_str() == source_face.as_str() {
            f.provenance = Provenance::DirectEdit {
                edit_id: edit_id.into(),
                sources: vec![source_face.0.clone()],
                role: DirectEditRole::Offset {
                    source_face: source_face.0.clone(),
                },
            };
            f.stable_id = new_id.clone();
            break;
        }
    }
}

pub fn offset_face(
    model: &Model,
    face_id: &str,
    distance: f64,
    edit_id: &str,
) -> Result<EditResult, KernelError> {
    if !distance.is_finite() {
        return Err(KernelError::invalid_input("offset distance must be finite"));
    }
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    require_planar_neighborhood(model, fid)?;
    if is_cylinder(model, fid) {
        return offset_cylinder(model, fid, distance, edit_id, face_id);
    }
    let (origin, normal) = plane_of_face(model, fid)?;
    let new_origin = origin + normal * distance;
    let mut out = model.clone();
    move_face_plane(&mut out, fid, new_origin, normal)?;
    let src = EntityId(face_id.into());
    let mut map = identity_id_map(&out);
    apply_offset_ids(&mut out, edit_id, &src);
    // Update map for the edited face.
    if let Some(pair) = map.faces.iter_mut().find(|(o, _)| o == face_id) {
        pair.1 = crate::provenance::face_id_edit_offset(edit_id, &src)
            .0
            .clone();
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

pub fn move_face(
    model: &Model,
    face_id: &str,
    translation: Vec3,
    edit_id: &str,
) -> Result<EditResult, KernelError> {
    if !translation.is_finite() {
        return Err(KernelError::invalid_input("translation must be finite"));
    }
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    require_planar_neighborhood(model, fid)?;
    if is_cylinder(model, fid) {
        let rec = model.surface_rec(fid).unwrap();
        let n = rec.as_surface().normal(0.0, 0.0);
        let distance = translation.dot(n);
        return offset_cylinder(model, fid, distance, edit_id, face_id);
    }
    let (origin, normal) = plane_of_face(model, fid)?;
    let new_origin = origin + translation;
    let mut out = model.clone();
    move_face_plane(&mut out, fid, new_origin, normal)?;
    let src = EntityId(face_id.into());
    apply_offset_ids(&mut out, edit_id, &src);
    let mut map = identity_id_map(&out);
    if let Some(pair) = map.faces.iter_mut().find(|(o, _)| o == face_id) {
        pair.1 = crate::provenance::face_id_edit_offset(edit_id, &src)
            .0
            .clone();
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn move_face_plane(
    model: &mut Model,
    face: FaceId,
    new_origin: Point3,
    normal: Vec3,
) -> Result<(), KernelError> {
    let old_origin = model
        .surface_frame(face)
        .map(|f| f.origin)
        .unwrap_or(new_origin);
    let delta = normal * ((new_origin - old_origin).dot(normal));
    let curve_ids = face_curve_ids(model, face);
    let verts = face_vertices(model, face)?;
    for v in verts {
        let incident = faces_of_vertex(model, v);
        let mut planes: Vec<(Point3, Vec3)> = Vec::new();
        for f in &incident {
            let (o, n) = plane_of_face(model, *f)?;
            if *f == face {
                planes.push((new_origin, normal));
            } else {
                planes.push((o, n));
            }
        }
        let pnew = if planes.len() >= 3 {
            // Use this face's new plane + two others that are not parallel to it.
            let mut others = Vec::new();
            for (o, n) in &planes {
                if parallel(*n, normal) && (*o - new_origin).dot(normal).abs() < 1e-6 {
                    continue;
                }
                if !parallel(*n, normal) {
                    others.push((*o, *n));
                }
            }
            if others.len() < 2 {
                // Slide along normal.
                let old = model.vertex_point(v).unwrap();
                old + normal * ((new_origin - old).dot(normal))
            } else {
                intersect_three_planes(
                    new_origin,
                    normal,
                    others[0].0,
                    others[0].1,
                    others[1].0,
                    others[1].1,
                )?
            }
        } else if planes.len() == 2 {
            let old = model.vertex_point(v).unwrap();
            old + normal * ((new_origin - old).dot(normal))
        } else {
            let old = model.vertex_point(v).unwrap();
            old + normal * ((new_origin - old).dot(normal))
        };
        model.vertices[v.0 as usize].point = [pnew.x, pnew.y, pnew.z];
    }
    // Update the moved face's stored plane origin; keep axes.
    if let Some(sid) = model.faces[face.0 as usize].surface {
        let mut f = model.surfaces[sid.0 as usize].frame();
        f.origin = new_origin;
        model.surfaces[sid.0 as usize] = SurfaceRec::from_frame(f);
    }
    // Slide circular edges that live on this plane (cylinder caps).
    for cid in curve_ids {
        let Some(c) = model.curves.get(cid.0 as usize) else {
            continue;
        };
        let Some(mut cf) = c.frame() else {
            continue;
        };
        cf.origin = cf.origin + delta;
        let updated = match c {
            crate::geom::CurveRec::Circle { radius, .. } => {
                crate::geom::CurveRec::circle(cf, *radius)
            }
            crate::geom::CurveRec::Arc {
                radius,
                start_angle,
                sweep,
                ..
            } => crate::geom::CurveRec::arc(cf, *radius, *start_angle, *sweep),
            crate::geom::CurveRec::Ellipse {
                x_radius,
                y_radius,
                ..
            } => crate::geom::CurveRec::ellipse(cf, *x_radius, *y_radius),
            crate::geom::CurveRec::Line { .. } | crate::geom::CurveRec::Nurbs { .. } => continue,
        };
        model.curves[cid.0 as usize] = updated;
    }
    // Refresh adjacent face frames from their vertices.
    for af in adjacent_faces(model, face)? {
        refresh_face_frame(model, af)?;
    }
    refresh_face_frame(model, face)?;
    Ok(())
}

fn offset_cylinder(
    model: &Model,
    face: FaceId,
    distance: f64,
    edit_id: &str,
    face_id: &str,
) -> Result<EditResult, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::unsupported("face has no cylinder"))?;
    let crate::geom::SurfaceRec::Cylinder { radius, .. } = rec else {
        return Err(KernelError::unsupported("face is not a cylinder"));
    };
    let new_r = radius + distance;
    if !(new_r > MODEL_TOL_MM) {
        return Err(KernelError::invalid_input(
            "offset would collapse the cylinder",
        ));
    }
    let frame = rec.frame();
    let mut out = model.clone();
    // Update the cylinder surface radius.
    if let Some(sid) = out.faces[face.0 as usize].surface {
        out.surfaces[sid.0 as usize] = crate::geom::SurfaceRec::cylinder(frame, new_r);
    }
    // Scale circular edges sharing this face about the axis, and move vertices radially.
    let verts = face_vertices(&out, face)?;
    for v in verts {
        let p = out.vertex_point(v).unwrap();
        let d = p - frame.origin;
        let axial = frame.z_dir * d.dot(frame.z_dir);
        let radial = d - axial;
        let rl = radial.length();
        if rl > MODEL_TOL_MM {
            let nrad = radial / rl;
            let q = frame.origin + axial + nrad * new_r;
            out.vertices[v.0 as usize].point = [q.x, q.y, q.z];
        }
    }
    let curve_ids = face_curve_ids(&out, face);
    for cid in curve_ids {
        let Some(c) = out.curves.get(cid.0 as usize) else {
            continue;
        };
        let Some(cf) = c.frame() else {
            continue;
        };
        let ax = cf.z_dir.cross(frame.z_dir).length();
        let off = (cf.origin - frame.origin).cross(frame.z_dir).length();
        if ax > 1e-8 || off > 1e-6 {
            continue;
        }
        if let Some(c) = out.curves.get_mut(cid.0 as usize) {
            match c {
                crate::geom::CurveRec::Circle { radius, .. }
                | crate::geom::CurveRec::Arc { radius, .. } => {
                    *radius = new_r;
                }
                _ => {}
            }
        }
    }
    let src = EntityId(face_id.into());
    let mut map = identity_id_map(&out);
    apply_offset_ids(&mut out, edit_id, &src);
    if let Some(pair) = map.faces.iter_mut().find(|(o, _)| o == face_id) {
        pair.1 = crate::provenance::face_id_edit_offset(edit_id, &src)
            .0
            .clone();
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn refresh_face_frame(model: &mut Model, face: FaceId) -> Result<(), KernelError> {
    if !model
        .surface_rec(face)
        .map(|s| s.is_planar())
        .unwrap_or(true)
    {
        return Ok(());
    }
    let pts = {
        let f = &model.faces[face.0 as usize];
        let outer = f
            .loops
            .iter()
            .find(|lid| model.loops[lid.0 as usize].kind == LoopKind::Outer)
            .copied();
        let Some(lid) = outer else {
            return Ok(());
        };
        walk_loop_points(model, lid)?
    };
    if pts.len() < 3 {
        return Ok(());
    }
    let n = (pts[1] - pts[0]).cross(pts[2] - pts[0]);
    if n.length() <= MODEL_TOL_MM {
        return Ok(());
    }
    let origin = pts[0];
    let hint = pts[1] - pts[0];
    let frame = crate::ops::builder::plane_frame_from_poly(origin, n, hint)?;
    if let Some(sid) = model.faces[face.0 as usize].surface {
        model.surfaces[sid.0 as usize] = SurfaceRec::from_frame(frame);
    }
    Ok(())
}

pub fn move_edge(
    model: &Model,
    edge_id: &str,
    translation: Vec3,
    edit_id: &str,
) -> Result<EditResult, KernelError> {
    if !translation.is_finite() {
        return Err(KernelError::invalid_input("translation must be finite"));
    }
    let eid = model.find_edge(edge_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown edge {edge_id}"))
            .with_entities(vec![edge_id.into()])
    })?;
    let e = model.edges[eid.0 as usize].clone();
    let mut incident_faces = Vec::new();
    for c in &model.coedges {
        if c.edge == eid {
            let f = model.loops[c.loop_id.0 as usize].face;
            if !incident_faces.contains(&f) {
                incident_faces.push(f);
            }
        }
    }
    for f in &incident_faces {
        require_planar_neighborhood(model, *f)?;
    }

    // Circular edge: radial component changes cylinder/circle radius; axial
    // component slides the circle along a cylinder axis.
    if let Some(curve) = model.edge_curve(eid) {
        if matches!(
            curve,
            crate::geom::CurveRec::Circle { .. } | crate::geom::CurveRec::Arc { .. }
        ) {
            return move_circular_edge(model, eid, edge_id, translation, edit_id, &incident_faces);
        }
    }

    let mut out = model.clone();
    for vid in [e.start, e.end] {
        let p = out.vertex_point(vid).unwrap();
        let q = p + translation;
        out.vertices[vid.0 as usize].point = [q.x, q.y, q.z];
    }
    // Adjacent faces must remain planar.
    let mut check_faces = incident_faces.clone();
    for vid in [e.start, e.end] {
        for f in faces_of_vertex(&out, vid) {
            if !check_faces.contains(&f) {
                check_faces.push(f);
            }
        }
    }
    for f in &check_faces {
        if !face_is_planar(&out, *f) {
            return Err(KernelError::unsupported(
                "move_edge would make an adjacent face non-planar",
            ));
        }
        refresh_face_frame(&mut out, *f)?;
    }
    let mut map = identity_id_map(&out);
    let src = EntityId(edge_id.into());
    let new_e = crate::provenance::edge_id_edit_moved(edit_id, &src);
    if let Some(edge) = out.edges.get_mut(eid.0 as usize) {
        edge.provenance = Provenance::DirectEdit {
            edit_id: edit_id.into(),
            sources: vec![edge_id.into()],
            role: crate::provenance::DirectEditRole::Moved,
        };
        edge.stable_id = new_e.clone();
    }
    if let Some(pair) = map.edges.iter_mut().find(|(o, _)| o == edge_id) {
        pair.1 = new_e.0.clone();
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn move_circular_edge(
    model: &Model,
    eid: crate::topo::EdgeId,
    edge_id: &str,
    translation: Vec3,
    edit_id: &str,
    incident_faces: &[FaceId],
) -> Result<EditResult, KernelError> {
    let curve = model
        .edge_curve(eid)
        .ok_or_else(|| KernelError::unsupported("edge has no curve"))?
        .clone();
    let frame = curve
        .frame()
        .ok_or_else(|| KernelError::unsupported("circular edge has no frame"))?;
    let radial_dir = {
        let p = model.vertex_point(model.edges[eid.0 as usize].start).unwrap();
        let d = p - frame.origin;
        let ax = frame.z_dir * d.dot(frame.z_dir);
        let rad = d - ax;
        rad.normalized().unwrap_or(frame.x_dir)
    };
    let dr = translation.dot(radial_dir);
    let dz = translation.dot(frame.z_dir);
    // Prefer a cylindrical neighbour for radius edits.
    if dr.abs() > MODEL_TOL_MM {
        if let Some(&cyl) = incident_faces.iter().find(|f| is_cylinder(model, **f)) {
            let face_id = model.faces[cyl.0 as usize].stable_id.0.clone();
            return offset_cylinder(model, cyl, dr, edit_id, &face_id);
        }
    }
    if dz.abs() <= MODEL_TOL_MM && dr.abs() <= MODEL_TOL_MM {
        // No-op translation still returns an id map with the moved edge.
        let mut out = model.clone();
        let mut map = identity_id_map(&out);
        let src = EntityId(edge_id.into());
        let new_e = crate::provenance::edge_id_edit_moved(edit_id, &src);
        if let Some(edge) = out.edges.get_mut(eid.0 as usize) {
            edge.provenance = Provenance::DirectEdit {
                edit_id: edit_id.into(),
                sources: vec![edge_id.into()],
                role: crate::provenance::DirectEditRole::Moved,
            };
            edge.stable_id = new_e.clone();
        }
        if let Some(pair) = map.edges.iter_mut().find(|(o, _)| o == edge_id) {
            pair.1 = new_e.0.clone();
        }
        return Ok(EditResult {
            model: out,
            id_map: map,
        });
    }
    // Axial slide: move the supporting plane of a cap along the axis.
    if let Some(&cap) = incident_faces.iter().find(|f| {
        model
            .surface_rec(**f)
            .map(|s| s.is_planar())
            .unwrap_or(false)
    }) {
        let face_id = model.faces[cap.0 as usize].stable_id.0.clone();
        return move_face(model, &face_id, frame.z_dir * dz, edit_id);
    }
    Err(KernelError::unsupported(
        "move_edge on this circular edge is not analytic",
    ))
}

fn face_is_planar(model: &Model, face: FaceId) -> bool {
    if let Some(s) = model.surface_rec(face) {
        if !s.is_planar() {
            return true; // cylindrical faces stay cylindrical; skip the planar test
        }
    }
    let Ok((outer, holes)) = crate::ops::mass::face_loop_points(model, face) else {
        return false;
    };
    let mut pts = outer;
    for h in holes {
        pts.extend(h);
    }
    if pts.len() < 3 {
        return false;
    }
    let n = (pts[1] - pts[0]).cross(pts[2] - pts[0]);
    if n.length() <= MODEL_TOL_MM {
        return false;
    }
    let nn = n.normalized().unwrap();
    pts.iter()
        .all(|p| (*p - pts[0]).dot(nn).abs() <= 1e-6_f64.max(MODEL_TOL_MM * 10.0))
}

pub fn face_frame(model: &Model, face_id: &str) -> Result<Frame, KernelError> {
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let mut frame = model
        .surface_frame(fid)
        .ok_or_else(|| KernelError::unsupported("face has no surface"))?;
    if let Ok((outer, _)) = crate::ops::mass::face_loop_points(model, fid) {
        if !outer.is_empty() {
            let mut c = Vec3::ZERO;
            for p in &outer {
                c += p.to_vec();
            }
            c = c / (outer.len() as f64);
            if model
                .surface_rec(fid)
                .map(|s| s.is_planar())
                .unwrap_or(true)
            {
                frame.origin = Point3::new(c.x, c.y, c.z);
            }
        }
    }
    Ok(frame)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OffsetFaceInput {
    pub model: Model,
    pub face_id: String,
    pub distance: f64,
    pub edit_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MoveFaceInput {
    pub model: Model,
    pub face_id: String,
    pub translation: [f64; 3],
    pub edit_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MoveEdgeInput {
    pub model: Model,
    pub edge_id: String,
    pub translation: [f64; 3],
    pub edit_id: String,
}
