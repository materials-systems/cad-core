//! Rebuild a B-rep from selected face pieces.

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::{CurveRec, SurfaceRec};
use crate::math::{points_equal, MODEL_TOL_MM};
use crate::ops::builder::ModelBuilder;
use crate::ops::mass::mass_properties;
use crate::provenance::Provenance;
use crate::topo::{Body, BodyKind, FaceId, LoopKind, Model, Sheet, Shell, ShellId, Solid, SolidId};
use crate::validate::validate;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BodySide {
    A,
    B,
}

#[derive(Clone, Debug)]
pub struct EdgeSpec {
    pub start: Point3,
    pub end: Point3,
    pub curve: Option<CurveRec>,
    pub t_start: f64,
    pub t_end: f64,
}

#[derive(Clone, Debug)]
pub struct FacePiece {
    pub surface: SurfaceRec,
    pub reversed: bool,
    pub outer: Vec<EdgeSpec>,
    pub holes: Vec<Vec<EdgeSpec>>,
    pub provenance: Provenance,
    pub source_id: String,
    pub side: BodySide,
}

pub fn assemble_pieces(pieces: &[FacePiece], as_sheet: bool) -> Result<Model, KernelError> {
    assemble_pieces_snap(pieces, as_sheet, MODEL_TOL_MM * 20.0)
}

pub(crate) fn assemble_pieces_snap(
    pieces: &[FacePiece],
    as_sheet: bool,
    snap: f64,
) -> Result<Model, KernelError> {
    if pieces.is_empty() {
        return Err(KernelError::boolean_failed("boolean result is empty"));
    }
    let snap = snap.max(MODEL_TOL_MM);
    let pieces = insert_t_junctions(pieces, snap);
    let mut b = ModelBuilder::new();
    let mut verts: Vec<(Point3, crate::topo::VertexId)> = Vec::new();

    let vertex = |b: &mut ModelBuilder,
                  verts: &mut Vec<(Point3, crate::topo::VertexId)>,
                  p: Point3,
                  prov: Provenance|
     -> crate::topo::VertexId {
        for (q, id) in verts.iter() {
            if points_equal(*q, p, snap) {
                return *id;
            }
        }
        let id = b.add_vertex(p, prov);
        verts.push((p, id));
        id
    };

    for (pi, piece) in pieces.iter().enumerate() {
        let face = b.begin_face_surface(piece.surface.clone(), piece.provenance.clone());
        b.set_face_reversed(face, piece.reversed);
        let add_loop = |b: &mut ModelBuilder,
                        verts: &mut Vec<(Point3, crate::topo::VertexId)>,
                        kind: LoopKind,
                        edges: &[EdgeSpec]|
         -> Result<(), KernelError> {
            if edges.is_empty() {
                return Err(KernelError::degenerate("empty loop in boolean result"));
            }
            let mut steps = Vec::with_capacity(edges.len());
            for (ei, e) in edges.iter().enumerate() {
                let vs = vertex(
                    b,
                    verts,
                    e.start,
                    crate::provenance::Provenance::DirectEdit {
                        edit_id: format!("bool-v-{pi}-{ei}-s"),
                        sources: vec![],
                        role: crate::provenance::DirectEditRole::Moved,
                    },
                );
                let ve = vertex(
                    b,
                    verts,
                    e.end,
                    crate::provenance::Provenance::DirectEdit {
                        edit_id: format!("bool-v-{pi}-{ei}-e"),
                        sources: vec![],
                        role: crate::provenance::DirectEditRole::Moved,
                    },
                );
                let (ts, te) = if e.curve.is_some() {
                    (e.t_start, e.t_end)
                } else {
                    (0.0, e.start.distance(e.end))
                };
                let (eid, rev) =
                    b.add_edge_curve(vs, ve, e.curve.clone(), ts, te, piece.provenance.clone())?;
                steps.push((eid, rev));
            }
            b.add_loop(face, kind, &steps)?;
            Ok(())
        };
        add_loop(&mut b, &mut verts, LoopKind::Outer, &piece.outer)?;
        for h in &piece.holes {
            add_loop(&mut b, &mut verts, LoopKind::Inner, h)?;
        }
    }

    b.link_mates()?;
    let mut model = b.take_model();
    group_shells(&mut model, as_sheet)?;
    let report = validate(&model);
    if !report.ok {
        let entities: Vec<String> = report
            .errors
            .iter()
            .take(8)
            .map(|e| e.message.clone())
            .collect();
        return Err(KernelError::non_manifold(format!(
            "boolean produced a non-manifold solid: {}",
            entities.join("; ")
        ))
        .with_entities(entities));
    }
    if !as_sheet && !model.solids.is_empty() {
        let vol = mass_properties(&model)?.volume;
        if vol < 0.0 {
            return Err(KernelError::boolean_failed(
                "boolean produced a negative-volume solid",
            ));
        }
    }
    let _ = Vec3::X;
    Ok(model)
}

/// If a vertex of one piece lies in the interior of another piece's edge,
/// split that edge so neighbouring faces share vertices (T-junctions).
fn insert_t_junctions(pieces: &[FacePiece], snap: f64) -> Vec<FacePiece> {
    let mut pts: Vec<Point3> = Vec::new();
    for p in pieces {
        for e in p.outer.iter().chain(p.holes.iter().flatten()) {
            push_unique_pt(&mut pts, e.start, snap);
            push_unique_pt(&mut pts, e.end, snap);
        }
    }
    pieces
        .iter()
        .map(|p| {
            let mut q = p.clone();
            q.outer = split_loop_at(&p.outer, &pts, snap);
            q.holes = p
                .holes
                .iter()
                .map(|h| split_loop_at(h, &pts, snap))
                .collect();
            q
        })
        .collect()
}

fn push_unique_pt(pts: &mut Vec<Point3>, p: Point3, snap: f64) {
    if pts.iter().any(|q| points_equal(*q, p, snap)) {
        return;
    }
    pts.push(p);
}

fn split_loop_at(edges: &[EdgeSpec], pts: &[Point3], snap: f64) -> Vec<EdgeSpec> {
    let mut out = Vec::new();
    for e in edges {
        let mut hits: Vec<(f64, Point3)> = Vec::new();
        let dir = e.end - e.start;
        let len2 = dir.dot(dir);
        if len2 <= snap * snap {
            out.push(e.clone());
            continue;
        }
        for &p in pts {
            if points_equal(p, e.start, snap) || points_equal(p, e.end, snap) {
                continue;
            }
            let t = (p - e.start).dot(dir) / len2;
            if t <= 1e-9 || t >= 1.0 - 1e-9 {
                continue;
            }
            let proj = e.start + dir * t;
            if points_equal(proj, p, snap) {
                hits.push((t, p));
            }
        }
        if hits.is_empty() {
            out.push(e.clone());
            continue;
        }
        hits.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut prev_p = e.start;
        let mut prev_t = e.t_start;
        let span = e.t_end - e.t_start;
        for (t, p) in hits {
            let te = e.t_start + span * t;
            out.push(EdgeSpec {
                start: prev_p,
                end: p,
                curve: e.curve.clone(),
                t_start: prev_t,
                t_end: te,
            });
            prev_p = p;
            prev_t = te;
        }
        out.push(EdgeSpec {
            start: prev_p,
            end: e.end,
            curve: e.curve.clone(),
            t_start: prev_t,
            t_end: e.t_end,
        });
    }
    out
}

fn group_shells(model: &mut Model, as_sheet: bool) -> Result<(), KernelError> {
    let nf = model.faces.len();
    if nf == 0 {
        return Err(KernelError::boolean_failed("boolean result has no faces"));
    }
    // Face adjacency via mates.
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); nf];
    for c in &model.coedges {
        if let Some(m) = c.mate {
            let f1 = model.loops[c.loop_id.0 as usize].face.0 as usize;
            let mc = &model.coedges[m.0 as usize];
            let f2 = model.loops[mc.loop_id.0 as usize].face.0 as usize;
            if f1 != f2 {
                adj[f1].push(f2);
                adj[f2].push(f1);
            }
        }
    }
    let mut seen = vec![false; nf];
    let mut comps: Vec<Vec<FaceId>> = Vec::new();
    for i in 0..nf {
        if seen[i] {
            continue;
        }
        let mut stack = vec![i];
        let mut comp = Vec::new();
        seen[i] = true;
        while let Some(u) = stack.pop() {
            comp.push(FaceId(u as u32));
            for &v in &adj[u] {
                if !seen[v] {
                    seen[v] = true;
                    stack.push(v);
                }
            }
        }
        comps.push(comp);
    }

    let mut shells = Vec::new();
    let mut volumes = Vec::new();
    for faces in &comps {
        let closed = faces.iter().all(|fid| {
            let face = &model.faces[fid.0 as usize];
            face.loops.iter().all(|lid| {
                let loop_ = &model.loops[lid.0 as usize];
                let mut cur = loop_.first;
                let start = cur;
                let mut ok = true;
                loop {
                    if model.coedges[cur.0 as usize].mate.is_none() {
                        ok = false;
                        break;
                    }
                    cur = model.coedges[cur.0 as usize].next;
                    if cur == start {
                        break;
                    }
                }
                ok
            })
        });
        // Volume of this shell alone.
        let mut tmp = model.clone();
        tmp.faces = faces
            .iter()
            .map(|id| model.faces[id.0 as usize].clone())
            .collect();
        // Re-index is too heavy; instead sum triangle flux of these faces.
        let mut vol = 0.0;
        for fid in faces {
            if let Ok(tris) = crate::ops::mass::face_triangles(model, *fid) {
                for [a, b, c] in tris {
                    let ab = b - a;
                    let ac = c - a;
                    vol += a.to_vec().dot(ab.cross(ac)) / 6.0;
                }
            }
        }
        volumes.push(vol);
        shells.push((faces.clone(), closed, vol));
        let _ = tmp;
    }

    model.shells.clear();
    model.solids.clear();
    model.sheets.clear();
    model.bodies.clear();

    let any_open = shells.iter().any(|(_, c, _)| !*c);
    if as_sheet {
        for (faces, closed, _) in &shells {
            let shid = ShellId(model.shells.len() as u32);
            model.shells.push(Shell {
                faces: faces.clone(),
                closed: *closed,
            });
            let sid = crate::topo::SheetId(model.sheets.len() as u32);
            model.sheets.push(Sheet { shell: shid });
            let _ = sid;
        }
        let sheets: Vec<_> = (0..model.sheets.len() as u32)
            .map(crate::topo::SheetId)
            .collect();
        model.bodies.push(Body {
            kind: BodyKind::Sheet,
            solids: Vec::new(),
            sheets,
            name: String::new(),
        });
        return Ok(());
    }
    if any_open {
        return Err(KernelError::non_manifold(
            "boolean result has open edges; refusing to emit a non-manifold solid",
        ));
    }

    // Closed shells: largest positive volume is an outer; negative / contained
    // shells are voids of the outer that contains them.
    let mut order: Vec<usize> = (0..shells.len()).collect();
    order.sort_by(|i, j| {
        shells[*j]
            .2
            .abs()
            .partial_cmp(&shells[*i].2.abs())
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut used = vec![false; shells.len()];
    let mut solids = Vec::new();
    for &i in &order {
        if used[i] {
            continue;
        }
        if shells[i].2 <= MODEL_TOL_MM * MODEL_TOL_MM {
            continue;
        }
        used[i] = true;
        let shid = ShellId(model.shells.len() as u32);
        model.shells.push(Shell {
            faces: shells[i].0.clone(),
            closed: true,
        });
        let mut voids = Vec::new();
        // Remaining unused shells with negative volume that sit inside this one
        // become voids.
        for &j in &order {
            if used[j] || i == j {
                continue;
            }
            if shells[j].2 < 0.0 || is_shell_inside(model, &shells[j].0, &shells[i].0) {
                used[j] = true;
                let vid = ShellId(model.shells.len() as u32);
                model.shells.push(Shell {
                    faces: shells[j].0.clone(),
                    closed: true,
                });
                voids.push(vid);
            }
        }
        solids.push(Solid { outer: shid, voids });
    }
    // Any leftover closed shells become their own solids.
    for (i, (faces, closed, vol)) in shells.iter().enumerate() {
        if used[i] || !*closed {
            continue;
        }
        if vol.abs() <= MODEL_TOL_MM * MODEL_TOL_MM {
            continue;
        }
        let shid = ShellId(model.shells.len() as u32);
        model.shells.push(Shell {
            faces: faces.clone(),
            closed: true,
        });
        solids.push(Solid {
            outer: shid,
            voids: Vec::new(),
        });
    }
    if solids.is_empty() {
        return Err(KernelError::boolean_failed(
            "boolean result has no closed solid shells",
        ));
    }
    for s in solids {
        model.solids.push(s);
    }
    let soids: Vec<SolidId> = (0..model.solids.len() as u32).map(SolidId).collect();
    let kind = if soids.len() > 1 {
        BodyKind::Compound
    } else {
        BodyKind::Solid
    };
    model.bodies.push(Body {
        kind,
        solids: soids,
        sheets: Vec::new(),
        name: String::new(),
    });
    Ok(())
}

fn is_shell_inside(model: &Model, inner: &[FaceId], outer: &[FaceId]) -> bool {
    let Some(fid) = inner.first() else {
        return false;
    };
    let Ok(p) = crate::ops::boolean::classify::face_sample_point(model, *fid) else {
        return false;
    };
    // Ray-cast against the outer faces only.
    let mut hits = 0i32;
    let dir = Vec3::new(1.0, 0.002, 0.001);
    for of in outer {
        if let Ok(tris) = crate::ops::mass::face_triangles(model, *of) {
            for [a, b, c] in tris {
                if ray_hits(p, dir, a, b, c) {
                    hits += 1;
                }
            }
        }
    }
    hits % 2 == 1
}

fn ray_hits(orig: Point3, dir: Vec3, v0: Point3, v1: Point3, v2: Point3) -> bool {
    let e1 = v1 - v0;
    let e2 = v2 - v0;
    let pvec = dir.cross(e2);
    let det = e1.dot(pvec);
    if det.abs() < 1e-12 {
        return false;
    }
    let inv = 1.0 / det;
    let tvec = orig - v0;
    let u = tvec.dot(pvec) * inv;
    if !(0.0..=1.0).contains(&u) {
        return false;
    }
    let qvec = tvec.cross(e1);
    let v = dir.dot(qvec) * inv;
    if v < 0.0 || u + v > 1.0 {
        return false;
    }
    e2.dot(qvec) * inv > 1e-8
}
