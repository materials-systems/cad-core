//! Phase 5 direct-edit cleanup: draft, delete-face, redundant-edge merge,
//! and planar offset of edges / face loops.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point2, Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{parallel, points_equal, MODEL_TOL_MM};
use crate::ops::boolean::{EdgeSpec, FacePiece};
use crate::ops::builder::{plane_frame_from_poly, ModelBuilder};
use crate::ops::edit::{EditResult, IdMap};
use crate::ops::pieces::{
    build_id_map, face_outward, model_to_pieces, plane_of_face, rebuild_sheet, rebuild_solid,
    same_plane, same_surface, share_edge, snap_tol,
};
use crate::ops::poly2::{offset_closed, offset_open, signed_area};
use crate::provenance::{DirectEditRole, FeatureRole, Provenance};
use crate::topo::{FaceId, Model};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DraftFaceInput {
    pub model: Model,
    pub face_id: String,
    pub neutral_origin: [f64; 3],
    pub neutral_normal: [f64; 3],
    pub pull_direction: [f64; 3],
    pub angle_deg: f64,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DeleteFaceInput {
    pub model: Model,
    pub face_id: String,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RemoveRedundantInput {
    pub model: Model,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OffsetEdgeInput {
    pub model: Model,
    pub edge_id: String,
    pub distance: f64,
    pub feature_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OffsetFaceLoopInput {
    pub model: Model,
    pub face_id: String,
    pub distance: f64,
    pub feature_id: String,
}

pub fn draft_face(
    model: &Model,
    face_id: &str,
    neutral_origin: Point3,
    neutral_normal: Vec3,
    pull: Vec3,
    angle_deg: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !angle_deg.is_finite() {
        return Err(KernelError::invalid_input("draft angle must be finite"));
    }
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let rec = model.surface_rec(fid).cloned();
    let is_planar = rec.as_ref().map(|s| s.is_planar()).unwrap_or(false);
    let is_cyl = matches!(rec, Some(SurfaceRec::Cylinder { .. }));
    let is_cone = matches!(rec, Some(SurfaceRec::Cone { .. }));
    let is_ruled = rec
        .as_ref()
        .and_then(|s| s.as_nurbs())
        .is_some_and(|n| n.degree_u == 1 || n.degree_v == 1);
    if !is_planar && !is_cyl && !is_cone && !is_ruled {
        return Err(KernelError::unsupported(
            "draft requires a planar, cylindrical, conical, or ruled face",
        )
        .with_entities(vec![face_id.into()]));
    }
    if is_cyl || is_cone || (is_ruled && !is_planar) {
        let rec = rec.ok_or_else(|| {
            KernelError::invalid_input(format!("missing surface for face {face_id}"))
                .with_entities(vec![face_id.into()])
        })?;
        return draft_revolved_or_ruled(
            model,
            fid,
            face_id,
            rec,
            neutral_origin,
            pull,
            angle_deg,
            feature_id,
        );
    }
    let n = face_outward(model, fid)?;
    let pull_u = pull
        .normalized()
        .map_err(|_| KernelError::invalid_input("pull direction is zero"))?;
    let n_neutral = neutral_normal
        .normalized()
        .map_err(|_| KernelError::invalid_input("neutral-plane normal is zero"))?;
    let angle = angle_deg.to_radians();
    let n_perp = n - pull_u * n.dot(pull_u);
    let move_dir = match n_perp.normalized() {
        Ok(v) => v * -1.0, // positive angle drafts inward (against outward normal)
        Err(_) => {
            return Err(KernelError::unsupported(
                "draft face is parallel to the pull direction",
            ))
        }
    };
    let verts = face_vertex_indices(model, fid)?;
    let mut out = model.clone();
    for vi in verts {
        let p = out.require_vertex(vi)?;
        let h = (p - neutral_origin).dot(pull_u);
        let q = p + move_dir * (h * angle.tan());
        out.vertices[vi.0 as usize].point = [q.x, q.y, q.z];
    }
    // Refresh the drafted plane from its vertices.
    let (outer, _) = crate::ops::mass::face_loop_points(&out, fid)?;
    if outer.len() >= 3 {
        let nn = (outer[1] - outer[0]).cross(outer[2] - outer[0]);
        let n = if nn.dot(n_neutral.cross(pull_u).cross(n_neutral)).abs() > 0.0 {
            nn
        } else {
            nn
        };
        if let Some(sid) = out.faces[fid.0 as usize].surface {
            if let Ok(frame) = plane_frame_from_poly(outer[0], n, outer[1] - outer[0]) {
                out.surfaces[sid.0 as usize] = SurfaceRec::from_frame(frame);
            }
        }
        let _ = n;
    }
    let src = face_id.to_string();
    out.faces[fid.0 as usize].provenance = Provenance::DirectEdit {
        edit_id: feature_id.into(),
        sources: vec![src.clone()],
        role: DirectEditRole::Draft {
            source_face: src.clone(),
        },
    };
    out.faces[fid.0 as usize].stable_id = out.faces[fid.0 as usize].provenance.face_id();
    let mut map = crate::ops::edit::identity_id_map(model);
    if let Some(pair) = map.faces.iter_mut().find(|(o, _)| o == face_id) {
        pair.1 = out.faces[fid.0 as usize].stable_id.0.clone();
    } else {
        map.faces.push((
            face_id.to_string(),
            out.faces[fid.0 as usize].stable_id.0.clone(),
        ));
    }
    let chk = crate::validate::validate(&out);
    if !chk.ok {
        return Err(KernelError::unsupported(format!(
            "draft produced an invalid body: {:?}",
            chk.errors
        )));
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn draft_revolved_or_ruled(
    model: &Model,
    fid: FaceId,
    face_id: &str,
    rec: SurfaceRec,
    neutral_origin: Point3,
    pull: Vec3,
    angle_deg: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    let pull_u = pull
        .normalized()
        .map_err(|_| KernelError::invalid_input("pull direction is zero"))?;
    let angle = angle_deg.to_radians();
    let tan_a = angle.tan();
    let frame = rec.frame();
    let axis = frame.z_dir;
    if !parallel(pull_u, axis) {
        return Err(KernelError::unsupported(
            "draft of a cylindrical/conical/ruled face requires pull parallel to the axis/rulings",
        )
        .with_entities(vec![face_id.into()]));
    }
    let mut out = model.clone();
    let verts = face_vertex_indices(model, fid)?;
    for vi in &verts {
        let p = out.require_vertex(*vi)?;
        let h = (p - neutral_origin).dot(pull_u);
        let radial = (p - frame.origin) - axis * (p - frame.origin).dot(axis);
        let rdir = radial.normalized().unwrap_or(frame.x_dir);
        // Positive angle drafts inward (against the outward radial).
        let q = p + rdir * (-h * tan_a);
        out.vertices[vi.0 as usize].point = [q.x, q.y, q.z];
    }
    // Refresh analytic surface: cylinder → cone, cone → cone with added taper.
    if let Some(sid) = out.faces[fid.0 as usize].surface {
        match rec {
            SurfaceRec::Cylinder { radius, .. } => {
                out.surfaces[sid.0 as usize] = SurfaceRec::cone(frame, radius, -angle);
            }
            SurfaceRec::Cone {
                radius, semi_angle, ..
            } => {
                out.surfaces[sid.0 as usize] = SurfaceRec::cone(frame, radius, semi_angle - angle);
            }
            SurfaceRec::Nurbs { .. } => {
                if let Some(s) = rec.as_nurbs() {
                    let mut net = s.control_points.clone();
                    for row in net.iter_mut() {
                        for p in row.iter_mut() {
                            let h = (*p - neutral_origin).dot(pull_u);
                            let radial = (*p - frame.origin) - axis * (*p - frame.origin).dot(axis);
                            if let Ok(rdir) = radial.normalized() {
                                *p = *p + rdir * (-h * tan_a);
                            }
                        }
                    }
                    if let Ok(ns) = cad_geom_curves::NurbsSurface::new(
                        s.degree_u,
                        s.degree_v,
                        s.knots_u,
                        s.knots_v,
                        net,
                        Some(s.weights),
                    ) {
                        out.surfaces[sid.0 as usize] = SurfaceRec::nurbs(ns);
                    }
                }
            }
            _ => {}
        }
    }
    // Update circular edge radii from the moved vertices.
    for e in out.edges.iter_mut() {
        let Some(cid) = e.curve else { continue };
        let Some(curve) = out.curves.get_mut(cid.0 as usize) else {
            continue;
        };
        let pa = Point3::new(
            out.vertices[e.start.0 as usize].point[0],
            out.vertices[e.start.0 as usize].point[1],
            out.vertices[e.start.0 as usize].point[2],
        );
        let radial = (pa - frame.origin) - axis * (pa - frame.origin).dot(axis);
        let new_r = radial.length();
        if new_r <= MODEL_TOL_MM {
            continue;
        }
        match curve {
            CurveRec::Circle { radius, origin, .. } => {
                *radius = new_r;
                let z = (pa - frame.origin).dot(axis);
                let o = frame.origin + axis * z;
                *origin = [o.x, o.y, o.z];
            }
            CurveRec::Arc { radius, origin, .. } => {
                *radius = new_r;
                let z = (pa - frame.origin).dot(axis);
                let o = frame.origin + axis * z;
                *origin = [o.x, o.y, o.z];
            }
            _ => {}
        }
    }
    out.faces[fid.0 as usize].provenance = Provenance::DirectEdit {
        edit_id: feature_id.into(),
        sources: vec![face_id.into()],
        role: DirectEditRole::Draft {
            source_face: face_id.into(),
        },
    };
    out.faces[fid.0 as usize].stable_id = out.faces[fid.0 as usize].provenance.face_id();
    let mut map = crate::ops::edit::identity_id_map(model);
    if let Some(pair) = map.faces.iter_mut().find(|(o, _)| o == face_id) {
        pair.1 = out.faces[fid.0 as usize].stable_id.0.clone();
    } else {
        map.faces.push((
            face_id.to_string(),
            out.faces[fid.0 as usize].stable_id.0.clone(),
        ));
    }
    let chk = crate::validate::validate(&out);
    if !chk.ok {
        return Err(KernelError::unsupported(format!(
            "draft produced an invalid body: {:?}",
            chk.errors
        ))
        .with_entities(vec![face_id.into()]));
    }
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

fn face_vertex_indices(
    model: &Model,
    face: FaceId,
) -> Result<Vec<crate::topo::VertexId>, KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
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

pub fn delete_face(
    model: &Model,
    face_id: &str,
    _feature_id: &str,
) -> Result<EditResult, KernelError> {
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let mut pieces = model_to_pieces(model)?;
    pieces.retain(|p| p.source_id != face_id);
    if pieces.is_empty() {
        return Err(KernelError::invalid_input(
            "delete_face would remove every face",
        ));
    }
    let out = rebuild_sheet(&pieces)?;
    let mut map = build_id_map(model, &out);
    map.faces.retain(|(o, _)| o != face_id);
    let _ = fid;
    Ok(EditResult {
        model: out,
        id_map: map,
    })
}

pub fn remove_redundant_edges(model: &Model, feature_id: &str) -> Result<EditResult, KernelError> {
    let mut pieces = model_to_pieces(model)?;
    let mut changed = true;
    let mut guard = 0;
    while changed {
        changed = false;
        guard += 1;
        if guard > pieces.len() + 8 {
            break;
        }
        let n = pieces.len();
        let mut merged_at = None;
        'outer: for i in 0..n {
            for j in (i + 1)..n {
                if !same_surface(&pieces[i].surface, &pieces[j].surface)
                    && !same_plane(&pieces[i].surface, &pieces[j].surface)
                {
                    continue;
                }
                if pieces[i].reversed != pieces[j].reversed {
                    continue;
                }
                if !share_edge(&pieces[i].outer, &pieces[j].outer) {
                    continue;
                }
                if let Some(m) = merge_pieces(&pieces[i], &pieces[j], feature_id) {
                    merged_at = Some((i, j, m));
                    break 'outer;
                }
            }
        }
        if let Some((i, j, m)) = merged_at {
            let mut next = Vec::with_capacity(pieces.len() - 1);
            for (k, p) in pieces.into_iter().enumerate() {
                if k == i || k == j {
                    continue;
                }
                next.push(p);
            }
            next.push(m);
            pieces = next;
            changed = true;
        }
    }
    let as_sheet = model.solids.is_empty();
    let out = if as_sheet {
        rebuild_sheet(&pieces)?
    } else {
        rebuild_solid(&pieces)?
    };
    let id_map = build_id_map(model, &out);
    Ok(EditResult { model: out, id_map })
}

fn merge_pieces(a: &FacePiece, b: &FacePiece, feature_id: &str) -> Option<FacePiece> {
    let merged = merge_loops(&a.outer, &b.outer)?;
    let mut sources = vec![a.source_id.clone(), b.source_id.clone()];
    sources.sort();
    let provenance = Provenance::DirectEdit {
        edit_id: feature_id.into(),
        sources: sources.clone(),
        role: DirectEditRole::Merge {
            sources: sources.clone(),
        },
    };
    Some(FacePiece {
        surface: a.surface.clone(),
        reversed: a.reversed,
        outer: merged,
        holes: [a.holes.clone(), b.holes.clone()].concat(),
        provenance: provenance.clone(),
        source_id: provenance.face_id().0,
        side: a.side,
    })
}

fn merge_loops(a: &[EdgeSpec], b: &[EdgeSpec]) -> Option<Vec<EdgeSpec>> {
    let tol = snap_tol();
    for (ia, ea) in a.iter().enumerate() {
        for (ib, eb) in b.iter().enumerate() {
            let same = points_equal(ea.start, eb.end, tol) && points_equal(ea.end, eb.start, tol);
            let same_fwd =
                points_equal(ea.start, eb.start, tol) && points_equal(ea.end, eb.end, tol);
            if !same && !same_fwd {
                continue;
            }
            let mut out = Vec::new();
            for (k, e) in a.iter().enumerate() {
                if k == ia {
                    continue;
                }
                out.push(e.clone());
            }
            // Walk b from after the shared edge, wrapping, skip shared.
            let nb = b.len();
            let start = (ib + 1) % nb;
            let mut k = start;
            loop {
                if k != ib {
                    out.push(b[k].clone());
                }
                k = (k + 1) % nb;
                if k == start {
                    break;
                }
            }
            if out.len() < 3 {
                return None;
            }
            return Some(out);
        }
    }
    None
}

pub fn offset_face_loop(
    model: &Model,
    face_id: &str,
    distance: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !distance.is_finite() {
        return Err(KernelError::invalid_input("offset distance must be finite"));
    }
    let fid = model.find_face(face_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown face {face_id}"))
            .with_entities(vec![face_id.into()])
    })?;
    let frame = model.surface_frame(fid).ok_or_else(|| {
        KernelError::unsupported("offset_face_loop requires a planar face")
            .with_entities(vec![face_id.into()])
    })?;
    let (outer3, holes3) = crate::ops::mass::face_loop_points(model, fid)?;
    let mut outer2: Vec<Point2> = outer3.iter().map(|p| frame.to_plane(*p)).collect();
    if signed_area(&outer2) < 0.0 {
        outer2.reverse();
    }
    let off = offset_closed(&outer2, distance)?;
    let mut b = ModelBuilder::new();
    let pts3: Vec<Point3> = off.iter().map(|p| frame.to_world(*p)).collect();
    let verts: Vec<_> = pts3
        .iter()
        .enumerate()
        .map(|(i, p)| {
            b.add_vertex(
                *p,
                Provenance::Feature {
                    feature_id: feature_id.into(),
                    source: Some(format!("v{i}")),
                    role: FeatureRole::ThickenSide {
                        source_edge_id: format!("v{i}"),
                    },
                },
            )
        })
        .collect();
    let n = (pts3[1] - pts3[0]).cross(pts3[2] - pts3[0]);
    let frame = plane_frame_from_poly(pts3[0], n, pts3[1] - pts3[0])?;
    let _ = holes3;
    let _ = b.add_polygon_face(
        &verts,
        frame,
        Provenance::DirectEdit {
            edit_id: feature_id.into(),
            sources: vec![face_id.into()],
            role: DirectEditRole::Offset {
                source_face: face_id.into(),
            },
        },
        |_| Provenance::DirectEdit {
            edit_id: feature_id.into(),
            sources: vec![face_id.into()],
            role: DirectEditRole::Moved,
        },
    )?;
    let out = b.finish_sheet()?;
    Ok(EditResult {
        model: out,
        id_map: IdMap {
            faces: vec![(
                face_id.into(),
                crate::provenance::face_id_edit_offset(
                    feature_id,
                    &crate::provenance::EntityId(face_id.into()),
                )
                .0,
            )],
            edges: Vec::new(),
        },
    })
}

pub fn offset_edge(
    model: &Model,
    edge_id: &str,
    distance: f64,
    feature_id: &str,
) -> Result<EditResult, KernelError> {
    if !distance.is_finite() {
        return Err(KernelError::invalid_input("offset distance must be finite"));
    }
    let eid = model.find_edge(edge_id).ok_or_else(|| {
        KernelError::invalid_input(format!("unknown edge {edge_id}"))
            .with_entities(vec![edge_id.into()])
    })?;
    let e = &model.edges[eid.0 as usize];
    let a = model.require_vertex(e.start)?;
    let b = model.require_vertex(e.end)?;
    // Use the first planar incident face as the offset plane.
    let mut planar = None;
    for f in crate::ops::pieces::edge_faces(model, eid) {
        if model.surface_rec(f).map(|s| s.is_planar()).unwrap_or(false) {
            planar = Some(f);
            break;
        }
    }
    let face = planar.ok_or_else(|| {
        KernelError::unsupported("offset_edge requires a planar incident face")
            .with_entities(vec![edge_id.into()])
    })?;
    let (origin, n) = plane_of_face(model, face)?;
    let frame = crate::ops::builder::plane_frame_from_poly(origin, n, b - a)?;
    let a2 = frame.to_plane(a);
    let b2 = frame.to_plane(b);
    let off = offset_open(&[a2, b2], distance)?;
    if off.len() < 2 {
        return Err(KernelError::degenerate("offset edge collapsed"));
    }
    let a3 = frame.to_world(off[0]);
    let b3 = frame.to_world(off[1]);
    let mut bld = ModelBuilder::new();
    let v0 = bld.add_vertex(a, dummy_v(feature_id, "0"));
    let v1 = bld.add_vertex(b, dummy_v(feature_id, "1"));
    let v2 = bld.add_vertex(b3, dummy_v(feature_id, "2"));
    let v3 = bld.add_vertex(a3, dummy_v(feature_id, "3"));
    let nn = (b - a).cross(a3 - a);
    let face_frame = plane_frame_from_poly(a, nn, b - a)?;
    let _ = bld.add_polygon_face(
        &[v0, v1, v2, v3],
        face_frame,
        Provenance::DirectEdit {
            edit_id: feature_id.into(),
            sources: vec![edge_id.into()],
            role: DirectEditRole::Offset {
                source_face: edge_id.into(),
            },
        },
        |_| Provenance::DirectEdit {
            edit_id: feature_id.into(),
            sources: vec![edge_id.into()],
            role: DirectEditRole::Moved,
        },
    )?;
    let out = bld.finish_sheet()?;
    let new_edge = out
        .edges
        .last()
        .map(|e| e.stable_id.0.clone())
        .unwrap_or_default();
    Ok(EditResult {
        model: out,
        id_map: IdMap {
            faces: Vec::new(),
            edges: vec![(edge_id.into(), new_edge)],
        },
    })
}

fn dummy_v(feature_id: &str, src: &str) -> Provenance {
    Provenance::Feature {
        feature_id: feature_id.into(),
        source: Some(src.into()),
        role: FeatureRole::ThickenSide {
            source_edge_id: src.into(),
        },
    }
}

pub fn draft_from_input(input: &DraftFaceInput) -> Result<EditResult, KernelError> {
    draft_face(
        &input.model,
        &input.face_id,
        Point3::new(
            input.neutral_origin[0],
            input.neutral_origin[1],
            input.neutral_origin[2],
        ),
        Vec3::new(
            input.neutral_normal[0],
            input.neutral_normal[1],
            input.neutral_normal[2],
        ),
        Vec3::new(
            input.pull_direction[0],
            input.pull_direction[1],
            input.pull_direction[2],
        ),
        input.angle_deg,
        &input.feature_id,
    )
}

pub fn delete_face_from_input(input: &DeleteFaceInput) -> Result<EditResult, KernelError> {
    delete_face(&input.model, &input.face_id, &input.feature_id)
}

pub fn remove_redundant_from_input(
    input: &RemoveRedundantInput,
) -> Result<EditResult, KernelError> {
    remove_redundant_edges(&input.model, &input.feature_id)
}

pub fn offset_edge_from_input(input: &OffsetEdgeInput) -> Result<EditResult, KernelError> {
    offset_edge(
        &input.model,
        &input.edge_id,
        input.distance,
        &input.feature_id,
    )
}

pub fn offset_face_loop_from_input(input: &OffsetFaceLoopInput) -> Result<EditResult, KernelError> {
    offset_face_loop(
        &input.model,
        &input.face_id,
        input.distance,
        &input.feature_id,
    )
}
