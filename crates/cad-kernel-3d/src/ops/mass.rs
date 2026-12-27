//! Mass properties: analytic volume for planes/cylinders/cones/spheres/tori.

use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;

use cad_geom_curves::Point3;

use crate::api::KernelError;
use crate::geom::{curve_steps, CurveRec, SurfaceRec};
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
    let (bbox_min, bbox_max) = model_bbox(model);
    if model.faces.is_empty() {
        return Ok(MassProperties {
            volume: 0.0,
            surface_area: 0.0,
            bbox_min,
            bbox_max,
        });
    }
    let mut volume = 0.0;
    let mut area = 0.0;
    for (fi, _) in model.faces.iter().enumerate() {
        let (v, a) = face_flux(model, FaceId(fi as u32))?;
        volume += v;
        area += a;
    }
    if volume.abs() < MODEL_TOL_MM * MODEL_TOL_MM * MODEL_TOL_MM && !model.solids.is_empty() {
        volume = 0.0;
    }
    Ok(MassProperties {
        volume,
        surface_area: area,
        bbox_min,
        bbox_max,
    })
}

pub fn model_bbox(model: &Model) -> ([f64; 3], [f64; 3]) {
    let mut bbox_min = [f64::INFINITY; 3];
    let mut bbox_max = [f64::NEG_INFINITY; 3];
    let mut any = false;
    let mut expand = |p: Point3| {
        any = true;
        bbox_min[0] = bbox_min[0].min(p.x);
        bbox_min[1] = bbox_min[1].min(p.y);
        bbox_min[2] = bbox_min[2].min(p.z);
        bbox_max[0] = bbox_max[0].max(p.x);
        bbox_max[1] = bbox_max[1].max(p.y);
        bbox_max[2] = bbox_max[2].max(p.z);
    };
    for v in &model.vertices {
        expand(Point3::new(v.point[0], v.point[1], v.point[2]));
    }
    for e in &model.edges {
        if let Some(cid) = e.curve {
            if let Some(c) = model.curves.get(cid.0 as usize) {
                let (mn, mx) = c.bbox(e.t_start, e.t_end);
                expand(mn);
                expand(mx);
            }
        }
    }
    if !any {
        return ([0.0, 0.0, 0.0], [0.0, 0.0, 0.0]);
    }
    (bbox_min, bbox_max)
}

/// Divergence-theorem contribution: volume += flux/3, plus surface area.
fn face_flux(model: &Model, face: FaceId) -> Result<(f64, f64), KernelError> {
    let f = model
        .face(face)
        .ok_or_else(|| KernelError::invalid_input("missing face"))?;
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    let sign = if f.reversed { -1.0 } else { 1.0 };
    match rec {
        SurfaceRec::Plane { .. } => planar_flux(model, face, sign),
        SurfaceRec::Cylinder { radius, .. } => {
            cylinder_flux(model, face, *radius, rec.frame(), sign)
        }
        SurfaceRec::Cone {
            radius, semi_angle, ..
        } => cone_flux(model, face, *radius, *semi_angle, rec.frame(), sign),
        SurfaceRec::Sphere { center, radius, .. } => sphere_flux(
            model,
            face,
            Point3::new(center[0], center[1], center[2]),
            *radius,
            rec.frame(),
            sign,
        ),
        SurfaceRec::Torus {
            major_radius,
            minor_radius,
            ..
        } => torus_flux(model, face, rec.frame(), *major_radius, *minor_radius, sign),
        SurfaceRec::Nurbs { .. } if rec.is_planar() => planar_flux(model, face, sign),
        SurfaceRec::Nurbs { .. } => nurbs_triangle_flux(model, face, sign),
    }
}

fn nurbs_triangle_flux(model: &Model, face: FaceId, sign: f64) -> Result<(f64, f64), KernelError> {
    let tris = face_triangles(model, face)?;
    let mut flux = 0.0;
    let mut area = 0.0;
    for [a, b, c] in tris {
        let n = (b - a).cross(c - a);
        let a2 = n.length() * 0.5;
        area += a2;
        let centroid = Point3::new(
            (a.x + b.x + c.x) / 3.0,
            (a.y + b.y + c.y) / 3.0,
            (a.z + b.z + c.z) / 3.0,
        );
        flux += centroid.to_vec().dot(n) / 6.0 * sign;
    }
    Ok((flux, area))
}

fn planar_flux(model: &Model, face: FaceId, sign: f64) -> Result<(f64, f64), KernelError> {
    let frame = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::invalid_input("face has no plane"))?;
    let mut area2 = 0.0;
    let f = model.require_face(face)?;
    for lid in &f.loops {
        area2 += loop_area_2d(model, *lid, frame)?;
    }
    let n = frame.z_dir;
    // p · n is constant on the plane.
    let pn = frame.origin.to_vec().dot(n);
    let area = area2.abs();
    Ok((sign * pn * area2 / 3.0, area))
}

fn loop_area_2d(
    model: &Model,
    loop_id: crate::topo::LoopId,
    frame: cad_geom_curves::Frame,
) -> Result<f64, KernelError> {
    let loop_ = model
        .loops
        .get(loop_id.0 as usize)
        .ok_or_else(|| KernelError::invalid_input("missing loop"))?;
    let mut area = 0.0;
    let mut cur = loop_.first;
    let start = cur;
    loop {
        let c = &model.coedges[cur.0 as usize];
        let e = &model.edges[c.edge.0 as usize];
        let (t0, t1) = if c.reversed {
            (e.t_end, e.t_start)
        } else {
            (e.t_start, e.t_end)
        };
        let pa = endpoint(model, e, !c.reversed)?;
        let pb = endpoint(model, e, c.reversed)?;
        let a = frame.to_plane(pa);
        let b = frame.to_plane(pb);
        area += 0.5 * (a.x * b.y - b.x * a.y);
        if let Some(curve) = e.curve.and_then(|id| model.curves.get(id.0 as usize)) {
            match curve {
                CurveRec::Circle { radius, .. } => {
                    // `t0`/`t1` already follow the coedge direction.
                    let sweep = t1 - t0;
                    area += 0.5 * radius * radius * (sweep - sweep.sin());
                }
                CurveRec::Arc { radius, sweep, .. } => {
                    let sweep = if c.reversed { -*sweep } else { *sweep };
                    area += 0.5 * radius * radius * (sweep - sweep.sin());
                }
                CurveRec::Ellipse {
                    x_radius, y_radius, ..
                } => {
                    let sweep = t1 - t0;
                    area += 0.5 * x_radius * y_radius * (sweep - sweep.sin());
                }
                CurveRec::Line { .. } | CurveRec::Nurbs { .. } => {}
            }
        }
        cur = c.next;
        if cur == start {
            break;
        }
    }
    Ok(area)
}

fn endpoint(model: &Model, e: &crate::topo::Edge, at_start: bool) -> Result<Point3, KernelError> {
    let id = if at_start { e.start } else { e.end };
    model
        .vertex_point(id)
        .ok_or_else(|| KernelError::invalid_input("missing vertex"))
}

pub(crate) fn cylinder_domain(
    model: &Model,
    face: FaceId,
    frame: cad_geom_curves::Frame,
) -> Result<(f64, f64, f64, f64), KernelError> {
    let f = model.require_face(face)?;
    let mut vmin = f64::INFINITY;
    let mut vmax = f64::NEG_INFINITY;
    let mut umin = 0.0;
    let mut umax = TAU;
    let mut saw_arc = false;
    for lid in &f.loops {
        let loop_ = &model.loops[lid.0 as usize];
        let mut cur = loop_.first;
        let start = cur;
        loop {
            let c = &model.coedges[cur.0 as usize];
            let e = &model.edges[c.edge.0 as usize];
            for vid in [e.start, e.end] {
                if let Some(p) = model.vertex_point(vid) {
                    let v = (p - frame.origin).dot(frame.z_dir);
                    vmin = vmin.min(v);
                    vmax = vmax.max(v);
                }
            }
            if let Some(curve) = e.curve.and_then(|id| model.curves.get(id.0 as usize)) {
                match curve {
                    CurveRec::Circle { .. } => {
                        umin = 0.0;
                        umax = TAU;
                        saw_arc = true;
                    }
                    CurveRec::Arc {
                        start_angle, sweep, ..
                    } => {
                        if !saw_arc {
                            umin = *start_angle;
                            umax = *start_angle + *sweep;
                            saw_arc = true;
                        }
                    }
                    _ => {}
                }
            }
            cur = c.next;
            if cur == start {
                break;
            }
        }
    }
    if !vmin.is_finite() {
        vmin = 0.0;
        vmax = 0.0;
    }
    Ok((umin, umax, vmin, vmax))
}

fn cylinder_flux(
    model: &Model,
    face: FaceId,
    radius: f64,
    frame: cad_geom_curves::Frame,
    sign: f64,
) -> Result<(f64, f64), KernelError> {
    let (u0, u1, v0, v1) = cylinder_domain(model, face, frame)?;
    let du = u1 - u0;
    let dv = v1 - v0;
    let area = radius * du.abs() * dv.abs();
    // ∫∫ p·n dA, n = cos u x + sin u y, dA = r du dv
    // p = o + r n + v z, p·n = o·n + r
    // ∫_u0^u1 (o·n(u) + r) r dv du = r dv ∫ (o_x cos u + o_y sin u + r) du
    let ox = frame.origin.to_vec().dot(frame.x_dir);
    let oy = frame.origin.to_vec().dot(frame.y_dir);
    let integ = ox * (u1.sin() - u0.sin()) - oy * (u1.cos() - u0.cos()) + radius * du;
    let flux = radius * dv * integ;
    Ok((sign * flux / 3.0, area))
}

fn cone_flux(
    model: &Model,
    face: FaceId,
    radius: f64,
    semi_angle: f64,
    frame: cad_geom_curves::Frame,
    sign: f64,
) -> Result<(f64, f64), KernelError> {
    let (u0, u1, v0, v1) = cylinder_domain(model, face, frame)?;
    let n_u = 24usize.max(curve_steps(radius.max(1.0), (u1 - u0).abs(), 0.05, 0.1));
    let n_v = 8;
    let mut flux = 0.0;
    let mut area = 0.0;
    let surf = SurfaceRec::cone(frame, radius, semi_angle).as_surface();
    for i in 0..n_u {
        let ua = u0 + (u1 - u0) * (i as f64 / n_u as f64);
        let ub = u0 + (u1 - u0) * ((i + 1) as f64 / n_u as f64);
        for j in 0..n_v {
            let va = v0 + (v1 - v0) * (j as f64 / n_v as f64);
            let vb = v0 + (v1 - v0) * ((j + 1) as f64 / n_v as f64);
            let um = 0.5 * (ua + ub);
            let vm = 0.5 * (va + vb);
            let p = surf.eval(um, vm);
            let n = surf.normal(um, vm);
            let p00 = surf.eval(ua, va);
            let p10 = surf.eval(ub, va);
            let p01 = surf.eval(ua, vb);
            let da = 0.5 * (p10 - p00).cross(p01 - p00).length()
                + 0.5 * (p10 - p01).cross(surf.eval(ub, vb) - p01).length();
            flux += p.to_vec().dot(n) * da;
            area += da;
        }
    }
    Ok((sign * flux / 3.0, area))
}

fn sphere_flux(
    model: &Model,
    face: FaceId,
    center: Point3,
    radius: f64,
    frame: cad_geom_curves::Frame,
    sign: f64,
) -> Result<(f64, f64), KernelError> {
    let (outer, _) = face_loop_points(model, face).unwrap_or((Vec::new(), Vec::new()));
    if outer.len() >= 3 {
        // Bounded spherical patch (e.g. 3-edge corner): barycentric
        // subdivision of each spherical triangle, then divergence theorem.
        let mut flux = 0.0;
        let mut area = 0.0;
        let n_sub = 12usize;
        let n = outer.len();
        for i in 1..n - 1 {
            spherical_tri_flux(
                center,
                radius,
                outer[0],
                outer[i],
                outer[i + 1],
                n_sub,
                &mut flux,
                &mut area,
            );
        }
        let _ = frame;
        return Ok((sign * flux / 3.0, area));
    }
    let _ = (model, face);
    // Full sphere (typical of a 180° meridian revolve): 4/3 π r³.
    let area = 4.0 * std::f64::consts::PI * radius * radius;
    let flux = radius * area;
    Ok((sign * flux / 3.0, area))
}

fn on_sphere(
    center: Point3,
    radius: f64,
    a: Point3,
    b: Point3,
    c: Point3,
    wa: f64,
    wb: f64,
    wc: f64,
) -> Point3 {
    let v = (a - center) * wa + (b - center) * wb + (c - center) * wc;
    center + v.normalized().unwrap_or(cad_geom_curves::Vec3::Z) * radius
}

fn spherical_tri_flux(
    center: Point3,
    radius: f64,
    a: Point3,
    b: Point3,
    c: Point3,
    n: usize,
    flux: &mut f64,
    area: &mut f64,
) {
    let n = n.max(1);
    let map = |i: usize, j: usize| {
        let wa = 1.0 - (i + j) as f64 / n as f64;
        let wb = i as f64 / n as f64;
        let wc = j as f64 / n as f64;
        on_sphere(center, radius, a, b, c, wa, wb, wc)
    };
    let mut add = |p0: Point3, p1: Point3, p2: Point3| {
        let nrm = (p1 - p0).cross(p2 - p0);
        let da = nrm.length() * 0.5;
        *area += da;
        let mid = Point3::new(
            (p0.x + p1.x + p2.x) / 3.0,
            (p0.y + p1.y + p2.y) / 3.0,
            (p0.z + p1.z + p2.z) / 3.0,
        );
        let n_hat = (mid - center)
            .normalized()
            .unwrap_or(cad_geom_curves::Vec3::Z);
        *flux += mid.to_vec().dot(n_hat) * da;
    };
    for i in 0..n {
        for j in 0..n - i {
            add(map(i, j), map(i + 1, j), map(i, j + 1));
            if i + j + 1 < n {
                add(map(i + 1, j), map(i + 1, j + 1), map(i, j + 1));
            }
        }
    }
}

fn torus_flux(
    model: &Model,
    face: FaceId,
    frame: cad_geom_curves::Frame,
    major: f64,
    minor: f64,
    sign: f64,
) -> Result<(f64, f64), KernelError> {
    let _ = (model, face, frame);
    // Full torus: V = 2 π² R r², area = 4 π² R r
    let area = 4.0 * std::f64::consts::PI * std::f64::consts::PI * major * minor;
    let volume = 2.0 * std::f64::consts::PI * std::f64::consts::PI * major * minor * minor;
    Ok((sign * volume, area))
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

/// Tessellate a loop, sampling circular edges so planar triangulation can run.
pub fn walk_loop_tessellated(
    model: &Model,
    loop_id: crate::topo::LoopId,
    chord_tol: f64,
    angle_tol: f64,
) -> Result<Vec<Point3>, KernelError> {
    let loop_ = model
        .loops
        .get(loop_id.0 as usize)
        .ok_or_else(|| KernelError::invalid_input("missing loop"))?;
    let mut pts = Vec::new();
    let mut cur = loop_.first;
    let start = cur;
    loop {
        let c = &model.coedges[cur.0 as usize];
        let e = &model.edges[c.edge.0 as usize];
        let samples = sample_edge(model, e, c.reversed, chord_tol, angle_tol)?;
        if samples.len() < 2 {
            return Err(KernelError::degenerate("edge tessellation too small"));
        }
        // Drop the last point; it is the next coedge's start.
        for p in samples.iter().take(samples.len() - 1) {
            pts.push(*p);
        }
        cur = c.next;
        if cur == start {
            break;
        }
        if pts.len() > 100_000 {
            return Err(KernelError::degenerate("loop tessellation exploded"));
        }
    }
    Ok(pts)
}

pub fn sample_edge(
    model: &Model,
    e: &crate::topo::Edge,
    reversed: bool,
    chord_tol: f64,
    angle_tol: f64,
) -> Result<Vec<Point3>, KernelError> {
    let pa = model
        .vertex_point(e.start)
        .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
    let pb = model
        .vertex_point(e.end)
        .ok_or_else(|| KernelError::invalid_input("missing vertex"))?;
    let mut pts = if let Some(curve) = e.curve.and_then(|id| model.curves.get(id.0 as usize)) {
        match curve {
            CurveRec::Line { .. } => vec![pa, pb],
            CurveRec::Circle { radius, .. }
            | CurveRec::Arc { radius, .. }
            | CurveRec::Ellipse {
                x_radius: radius, ..
            } => {
                let t0 = e.t_start;
                let t1 = e.t_end;
                let sweep = (t1 - t0).abs();
                let n = curve_steps(*radius, sweep, chord_tol, angle_tol);
                let mut out = Vec::with_capacity(n + 1);
                for i in 0..=n {
                    let t = t0 + (t1 - t0) * (i as f64 / n as f64);
                    out.push(curve.eval(t));
                }
                if e.start == e.end && out.len() > 1 {
                    // Closed: drop the duplicate last point for walk, but sample_edge
                    // keeps endpoints; walk_loop_tessellated drops the last.
                }
                out
            }
            CurveRec::Nurbs { .. } => {
                if let Some(c) = curve.as_nurbs() {
                    let t0 = e.t_start;
                    let t1 = e.t_end;
                    let poly = c
                        .tessellate(chord_tol.max(1e-4))
                        .map_err(|err| KernelError::degenerate(err.to_string()))?;
                    if (t0 - c.param_range().0).abs() < 1e-12
                        && (t1 - c.param_range().1).abs() < 1e-12
                    {
                        poly.points
                    } else {
                        let n = 16.max(((t1 - t0).abs() * 32.0) as usize);
                        let mut out = Vec::with_capacity(n + 1);
                        for i in 0..=n {
                            let t = t0 + (t1 - t0) * (i as f64 / n as f64);
                            out.push(c.eval(t));
                        }
                        out
                    }
                } else {
                    vec![pa, pb]
                }
            }
        }
    } else {
        vec![pa, pb]
    };
    if reversed {
        pts.reverse();
    }
    Ok(pts)
}

pub fn face_triangles(model: &Model, face: FaceId) -> Result<Vec<[Point3; 3]>, KernelError> {
    face_triangles_opts(model, face, 0.1, 0.1)
}

pub fn face_triangles_opts(
    model: &Model,
    face: FaceId,
    chord_tol: f64,
    angle_tol: f64,
) -> Result<Vec<[Point3; 3]>, KernelError> {
    let rec = model
        .surface_rec(face)
        .ok_or_else(|| KernelError::invalid_input("face has no surface"))?;
    let reversed = model.face(face).map(|f| f.reversed).unwrap_or(false);
    let mut tris = match rec {
        SurfaceRec::Plane { .. } => planar_triangles(model, face, chord_tol, angle_tol)?,
        SurfaceRec::Cylinder { radius, .. } => {
            let frame = rec.frame();
            let (u0, u1, v0, v1) = cylinder_domain(model, face, frame)?;
            uv_grid_tris(
                |u, v| rec.as_surface().eval(u, v),
                u0,
                u1,
                v0,
                v1,
                curve_steps(*radius, (u1 - u0).abs(), chord_tol, angle_tol),
                1,
            )
        }
        SurfaceRec::Cone { radius, .. } => {
            let frame = rec.frame();
            let (u0, u1, v0, v1) = cylinder_domain(model, face, frame)?;
            uv_grid_tris(
                |u, v| rec.as_surface().eval(u, v),
                u0,
                u1,
                v0,
                v1,
                curve_steps((*radius).max(1.0), (u1 - u0).abs(), chord_tol, angle_tol),
                1,
            )
        }
        SurfaceRec::Sphere { radius, .. } => uv_grid_tris(
            |u, v| rec.as_surface().eval(u, v),
            0.0,
            TAU,
            0.0,
            std::f64::consts::PI,
            curve_steps(*radius, TAU, chord_tol, angle_tol),
            curve_steps(*radius, std::f64::consts::PI, chord_tol, angle_tol).max(4),
        ),
        SurfaceRec::Torus {
            major_radius,
            minor_radius,
            ..
        } => uv_grid_tris(
            |u, v| rec.as_surface().eval(u, v),
            0.0,
            TAU,
            0.0,
            TAU,
            curve_steps(*major_radius + *minor_radius, TAU, chord_tol, angle_tol),
            curve_steps(*minor_radius, TAU, chord_tol, angle_tol),
        ),
        SurfaceRec::Nurbs { .. } => rec
            .as_nurbs()
            .map(|s| s.tessellate(chord_tol, angle_tol))
            .unwrap_or_default(),
    };
    if reversed {
        for t in &mut tris {
            t.swap(1, 2);
        }
    }
    Ok(tris)
}

fn planar_triangles(
    model: &Model,
    face: FaceId,
    chord_tol: f64,
    angle_tol: f64,
) -> Result<Vec<[Point3; 3]>, KernelError> {
    let f = model.require_face(face)?;
    let frame = model
        .surface_frame(face)
        .ok_or_else(|| KernelError::invalid_input("face has no plane"))?;
    let mut outer3 = Vec::new();
    let mut holes3 = Vec::new();
    for lid in &f.loops {
        let loop_ = &model.loops[lid.0 as usize];
        let pts = walk_loop_tessellated(model, *lid, chord_tol, angle_tol)?;
        match loop_.kind {
            LoopKind::Outer => outer3 = pts,
            LoopKind::Inner => holes3.push(pts),
        }
    }
    if outer3.len() < 3 {
        return Err(KernelError::degenerate("face has no outer loop"));
    }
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

fn uv_grid_tris<F>(
    eval: F,
    u0: f64,
    u1: f64,
    v0: f64,
    v1: f64,
    nu: usize,
    nv: usize,
) -> Vec<[Point3; 3]>
where
    F: Fn(f64, f64) -> Point3,
{
    let nu = nu.max(1);
    let nv = nv.max(1);
    let mut tris = Vec::with_capacity(nu * nv * 2);
    for i in 0..nu {
        let ua = u0 + (u1 - u0) * (i as f64 / nu as f64);
        let ub = u0 + (u1 - u0) * ((i + 1) as f64 / nu as f64);
        for j in 0..nv {
            let va = v0 + (v1 - v0) * (j as f64 / nv as f64);
            let vb = v0 + (v1 - v0) * ((j + 1) as f64 / nv as f64);
            let p00 = eval(ua, va);
            let p10 = eval(ub, va);
            let p01 = eval(ua, vb);
            let p11 = eval(ub, vb);
            tris.push([p00, p10, p11]);
            tris.push([p00, p11, p01]);
        }
    }
    tris
}
