//! Geometry layer: curves (shared crate) and surfaces.
//!
//! Planes, analytic Cylinder/Cone/Sphere/Torus, and NURBS (Phase 6).

use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;

pub use cad_geom_curves::{
    place_on_plane, tessellate_curve2, tessellate_curve3, Arc2, Circle2, CircleLoop, Curve2, Curve3,
    CurveError, CurveProfile, Domain, Ellipse2, Frame, Line2, Line3, NurbsCurve2, NurbsCurve3,
    NurbsSurface, PlaneSketch, Point2, Point3, Polyline2, Polyline3, ProfileLoop, ProfileSegment,
    SpaceSketch, TessEdge, TessellatedProfile, Vec2, Vec3,
};

/// Surface supporting a face.
#[derive(Clone, Debug, PartialEq)]
pub enum Surface {
    Plane {
        frame: Frame,
    },
    /// `frame.z_dir` is the axis; `frame.origin` lies on the axis; radius is
    /// millimetres. Parameterisation: `u` radians, `v` millimetres along axis.
    Cylinder {
        frame: Frame,
        radius: f64,
    },
    /// Radius at `v = 0` (origin plane); `radius(v) = radius + v * tan(semi_angle)`.
    Cone {
        frame: Frame,
        radius: f64,
        semi_angle: f64,
    },
    Sphere {
        center: Point3,
        radius: f64,
        frame: Frame,
    },
    /// `major_radius` is the distance from the axis to the tube centre;
    /// `minor_radius` is the tube radius.
    Torus {
        frame: Frame,
        major_radius: f64,
        minor_radius: f64,
    },
    Nurbs(NurbsSurface),
}

impl Surface {
    pub fn plane(frame: Frame) -> Self {
        Surface::Plane { frame }
    }

    pub fn frame(&self) -> Frame {
        match self {
            Surface::Plane { frame }
            | Surface::Cylinder { frame, .. }
            | Surface::Cone { frame, .. }
            | Surface::Sphere { frame, .. }
            | Surface::Torus { frame, .. } => *frame,
            Surface::Nurbs(s) => nurbs_local_frame(s),
        }
    }

    pub fn is_planar(&self) -> bool {
        match self {
            Surface::Plane { .. } => true,
            Surface::Nurbs(s) => s.is_planar(1e-6),
            _ => false,
        }
    }

    pub fn eval(&self, u: f64, v: f64) -> Point3 {
        match self {
            Surface::Plane { frame } => frame.to_world(Point2::new(u, v)),
            Surface::Cylinder { frame, radius } => {
                frame.origin
                    + frame.x_dir * (radius * u.cos())
                    + frame.y_dir * (radius * u.sin())
                    + frame.z_dir * v
            }
            Surface::Cone {
                frame,
                radius,
                semi_angle,
            } => {
                let r = radius + v * semi_angle.tan();
                frame.origin
                    + frame.x_dir * (r * u.cos())
                    + frame.y_dir * (r * u.sin())
                    + frame.z_dir * v
            }
            Surface::Sphere {
                center,
                radius,
                frame,
            } => {
                // u azimuth, v polar [0, π]: (sin v cos u, sin v sin u, cos v)
                let sv = v.sin();
                *center
                    + frame.x_dir * (radius * sv * u.cos())
                    + frame.y_dir * (radius * sv * u.sin())
                    + frame.z_dir * (radius * v.cos())
            }
            Surface::Torus {
                frame,
                major_radius,
                minor_radius,
            } => {
                let rho = major_radius + minor_radius * v.cos();
                frame.origin
                    + frame.x_dir * (rho * u.cos())
                    + frame.y_dir * (rho * u.sin())
                    + frame.z_dir * (minor_radius * v.sin())
            }
            Surface::Nurbs(s) => s.eval(u, v),
        }
    }

    /// Unit outward-style normal of the parametrisation (not yet flipped by
    /// face orientation).
    pub fn normal(&self, u: f64, v: f64) -> Vec3 {
        match self {
            Surface::Plane { frame } => frame.z_dir,
            Surface::Cylinder { frame, .. } => {
                (frame.x_dir * u.cos() + frame.y_dir * u.sin())
                    .normalized()
                    .unwrap_or(frame.x_dir)
            }
            Surface::Cone {
                frame, semi_angle, ..
            } => {
                let c = semi_angle.cos();
                let s = semi_angle.sin();
                (frame.x_dir * (c * u.cos()) + frame.y_dir * (c * u.sin()) - frame.z_dir * s)
                    .normalized()
                    .unwrap_or(frame.x_dir)
            }
            Surface::Sphere {
                center,
                radius,
                frame: _,
            } => {
                let p = self.eval(u, v);
                ((p - *center) / *radius).normalized().unwrap_or(Vec3::Z)
            }
            Surface::Torus {
                frame,
                major_radius: _,
                minor_radius: _,
            } => (frame.x_dir * (v.cos() * u.cos())
                + frame.y_dir * (v.cos() * u.sin())
                + frame.z_dir * v.sin())
            .normalized()
            .unwrap_or(frame.x_dir),
            Surface::Nurbs(s) => s.normal(u, v),
        }
    }
}

fn nurbs_local_frame(s: &NurbsSurface) -> Frame {
    let (u0, _) = s.domain_u();
    let (v0, _) = s.domain_v();
    let d = s.eval_ders(u0, v0, 1);
    let x = d.du.normalized().unwrap_or(Vec3::X);
    let z = s.normal(u0, v0);
    let y = z.cross(x);
    Frame::from_origin_xy(d.p, x, y).unwrap_or(Frame {
        origin: d.p,
        x_dir: x,
        y_dir: y,
        z_dir: z,
    })
}

fn frame_arrays(frame: Frame) -> ([f64; 3], [f64; 3], [f64; 3], [f64; 3]) {
    (
        [frame.origin.x, frame.origin.y, frame.origin.z],
        [frame.x_dir.x, frame.x_dir.y, frame.x_dir.z],
        [frame.y_dir.x, frame.y_dir.y, frame.y_dir.z],
        [frame.z_dir.x, frame.z_dir.y, frame.z_dir.z],
    )
}

fn frame_from_arrays(origin: [f64; 3], x_dir: [f64; 3], y_dir: [f64; 3], z_dir: [f64; 3]) -> Frame {
    Frame {
        origin: Point3::new(origin[0], origin[1], origin[2]),
        x_dir: Vec3::new(x_dir[0], x_dir[1], x_dir[2]),
        y_dir: Vec3::new(y_dir[0], y_dir[1], y_dir[2]),
        z_dir: Vec3::new(z_dir[0], z_dir[1], z_dir[2]),
    }
}

/// Unit-square bilinear patch. Used when a stored NURBS record cannot be
/// reconstructed; the 2×2 degree-1 grid is always valid.
fn fallback_bilinear_nurbs() -> NurbsSurface {
    NurbsSurface::bilinear(
        Point3::ORIGIN,
        Point3::new(1.0, 0.0, 0.0),
        Point3::new(0.0, 1.0, 0.0),
        Point3::new(1.0, 1.0, 0.0),
    )
    .unwrap_or_else(|_| NurbsSurface {
        degree_u: 1,
        degree_v: 1,
        knots_u: vec![0.0, 0.0, 1.0, 1.0],
        knots_v: vec![0.0, 0.0, 1.0, 1.0],
        control_points: vec![
            vec![Point3::ORIGIN, Point3::new(1.0, 0.0, 0.0)],
            vec![Point3::new(0.0, 1.0, 0.0), Point3::new(1.0, 1.0, 0.0)],
        ],
        weights: vec![vec![1.0, 1.0], vec![1.0, 1.0]],
    })
}

/// Serializable surface stored in the model arena.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SurfaceRec {
    Plane {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
    },
    Cylinder {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
    },
    Cone {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
        semi_angle: f64,
    },
    Sphere {
        center: [f64; 3],
        radius: f64,
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
    },
    Torus {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        major_radius: f64,
        minor_radius: f64,
    },
    Nurbs {
        degree_u: u32,
        degree_v: u32,
        knots_u: Vec<f64>,
        knots_v: Vec<f64>,
        /// Row-major control net: `ctrl[v][u]` as `[x,y,z]`.
        control_points: Vec<Vec<[f64; 3]>>,
        weights: Vec<Vec<f64>>,
    },
}

impl SurfaceRec {
    pub fn from_frame(frame: Frame) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Plane {
            origin,
            x_dir,
            y_dir,
            z_dir,
        }
    }

    pub fn cylinder(frame: Frame, radius: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Cylinder {
            origin,
            x_dir,
            y_dir,
            z_dir,
            radius,
        }
    }

    pub fn cone(frame: Frame, radius: f64, semi_angle: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Cone {
            origin,
            x_dir,
            y_dir,
            z_dir,
            radius,
            semi_angle,
        }
    }

    pub fn sphere(center: Point3, radius: f64, frame: Frame) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Sphere {
            center: [center.x, center.y, center.z],
            radius,
            origin,
            x_dir,
            y_dir,
            z_dir,
        }
    }

    pub fn torus(frame: Frame, major_radius: f64, minor_radius: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Torus {
            origin,
            x_dir,
            y_dir,
            z_dir,
            major_radius,
            minor_radius,
        }
    }

    pub fn nurbs(s: NurbsSurface) -> Self {
        Self::Nurbs {
            degree_u: s.degree_u as u32,
            degree_v: s.degree_v as u32,
            knots_u: s.knots_u,
            knots_v: s.knots_v,
            control_points: s
                .control_points
                .iter()
                .map(|row| row.iter().map(|p| [p.x, p.y, p.z]).collect())
                .collect(),
            weights: s.weights,
        }
    }

    pub fn as_nurbs(&self) -> Option<NurbsSurface> {
        match self {
            Self::Nurbs {
                degree_u,
                degree_v,
                knots_u,
                knots_v,
                control_points,
                weights,
            } => {
                let net: Vec<Vec<Point3>> = control_points
                    .iter()
                    .map(|row| {
                        row.iter()
                            .map(|p| Point3::new(p[0], p[1], p[2]))
                            .collect()
                    })
                    .collect();
                NurbsSurface::new(
                    *degree_u as usize,
                    *degree_v as usize,
                    knots_u.clone(),
                    knots_v.clone(),
                    net,
                    Some(weights.clone()),
                )
                .ok()
            }
            _ => None,
        }
    }

    pub fn frame(&self) -> Frame {
        match self {
            SurfaceRec::Plane {
                origin,
                x_dir,
                y_dir,
                z_dir,
            }
            | SurfaceRec::Cylinder {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            }
            | SurfaceRec::Cone {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            }
            | SurfaceRec::Sphere {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            }
            | SurfaceRec::Torus {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            } => frame_from_arrays(*origin, *x_dir, *y_dir, *z_dir),
            SurfaceRec::Nurbs { .. } => self
                .as_nurbs()
                .map(|s| nurbs_local_frame(&s))
                .unwrap_or(Frame::world_xy()),
        }
    }

    pub fn is_planar(&self) -> bool {
        match self {
            SurfaceRec::Plane { .. } => true,
            SurfaceRec::Nurbs { .. } => self.as_nurbs().map(|s| s.is_planar(1e-6)).unwrap_or(false),
            _ => false,
        }
    }

    pub fn as_surface(&self) -> Surface {
        match self {
            SurfaceRec::Plane { .. } => Surface::Plane {
                frame: self.frame(),
            },
            SurfaceRec::Cylinder { radius, .. } => Surface::Cylinder {
                frame: self.frame(),
                radius: *radius,
            },
            SurfaceRec::Cone {
                radius,
                semi_angle,
                ..
            } => Surface::Cone {
                frame: self.frame(),
                radius: *radius,
                semi_angle: *semi_angle,
            },
            SurfaceRec::Sphere {
                center, radius, ..
            } => Surface::Sphere {
                center: Point3::new(center[0], center[1], center[2]),
                radius: *radius,
                frame: self.frame(),
            },
            SurfaceRec::Torus {
                major_radius,
                minor_radius,
                ..
            } => Surface::Torus {
                frame: self.frame(),
                major_radius: *major_radius,
                minor_radius: *minor_radius,
            },
            SurfaceRec::Nurbs { .. } => {
                Surface::Nurbs(self.as_nurbs().unwrap_or_else(fallback_bilinear_nurbs))
            }
        }
    }

    pub fn with_frame(&self, frame: Frame) -> Self {
        match self {
            SurfaceRec::Plane { .. } => Self::from_frame(frame),
            SurfaceRec::Cylinder { radius, .. } => Self::cylinder(frame, *radius),
            SurfaceRec::Cone {
                radius,
                semi_angle,
                ..
            } => Self::cone(frame, *radius, *semi_angle),
            SurfaceRec::Sphere {
                center, radius, ..
            } => Self::sphere(
                Point3::new(center[0], center[1], center[2]),
                *radius,
                frame,
            ),
            SurfaceRec::Torus {
                major_radius,
                minor_radius,
                ..
            } => Self::torus(frame, *major_radius, *minor_radius),
            SurfaceRec::Nurbs { .. } => {
                if let Some(s) = self.as_nurbs() {
                    let f0 = nurbs_local_frame(&s);
                    let t = |p: Point3| {
                        let d = p - f0.origin;
                        frame.origin + frame.x_dir * d.dot(f0.x_dir) + frame.y_dir * d.dot(f0.y_dir)
                            + frame.z_dir * d.dot(f0.z_dir)
                    };
                    let net: Vec<Vec<Point3>> = s
                        .control_points
                        .iter()
                        .map(|row| row.iter().copied().map(t).collect())
                        .collect();
                    match NurbsSurface::new(
                        s.degree_u,
                        s.degree_v,
                        s.knots_u,
                        s.knots_v,
                        net,
                        Some(s.weights),
                    ) {
                        Ok(ns) => Self::nurbs(ns),
                        Err(_) => self.clone(),
                    }
                } else {
                    self.clone()
                }
            }
        }
    }
}

/// Serializable curve stored in the model arena.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CurveRec {
    Line {
        origin: [f64; 3],
        direction: [f64; 3],
    },
    Circle {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
    },
    Arc {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
        start_angle: f64,
        sweep: f64,
    },
    Ellipse {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        x_radius: f64,
        y_radius: f64,
    },
    Nurbs {
        degree: u32,
        knots: Vec<f64>,
        control_points: Vec<[f64; 3]>,
        weights: Vec<f64>,
    },
}

/// Number of chords to sample a circular sweep within chord and angle tolerances.
pub fn curve_steps(radius: f64, sweep: f64, chord_tol: f64, angle_tol: f64) -> usize {
    let sweep = sweep.abs().max(1e-15);
    let from_ang = (sweep / angle_tol.max(1e-15)).ceil() as usize;
    let from_chord = if radius > chord_tol && radius > 0.0 {
        let x = (1.0 - chord_tol / radius).clamp(-1.0, 1.0);
        let dth = 2.0 * x.acos();
        if dth > 1e-15 {
            (sweep / dth).ceil() as usize
        } else {
            64
        }
    } else {
        8
    };
    from_ang.max(from_chord).max(3)
}

impl CurveRec {
    pub fn line(a: Point3, b: Point3) -> Option<Self> {
        let d = b - a;
        let n = d.normalized().ok()?;
        Some(Self::Line {
            origin: [a.x, a.y, a.z],
            direction: [n.x, n.y, n.z],
        })
    }

    pub fn circle(frame: Frame, radius: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Circle {
            origin,
            x_dir,
            y_dir,
            z_dir,
            radius,
        }
    }

    pub fn arc(frame: Frame, radius: f64, start_angle: f64, sweep: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Arc {
            origin,
            x_dir,
            y_dir,
            z_dir,
            radius,
            start_angle,
            sweep,
        }
    }

    pub fn ellipse(frame: Frame, x_radius: f64, y_radius: f64) -> Self {
        let (origin, x_dir, y_dir, z_dir) = frame_arrays(frame);
        Self::Ellipse {
            origin,
            x_dir,
            y_dir,
            z_dir,
            x_radius,
            y_radius,
        }
    }

    pub fn nurbs(c: &NurbsCurve3) -> Self {
        Self::Nurbs {
            degree: c.degree as u32,
            knots: c.knots.clone(),
            control_points: c.control_points.iter().map(|p| [p.x, p.y, p.z]).collect(),
            weights: c.weights.clone(),
        }
    }

    pub fn as_nurbs(&self) -> Option<NurbsCurve3> {
        match self {
            Self::Nurbs {
                degree,
                knots,
                control_points,
                weights,
            } => {
                let pts: Vec<Point3> = control_points
                    .iter()
                    .map(|p| Point3::new(p[0], p[1], p[2]))
                    .collect();
                NurbsCurve3::new(*degree as usize, knots.clone(), pts, Some(weights.clone())).ok()
            }
            _ => None,
        }
    }

    pub fn frame(&self) -> Option<Frame> {
        match self {
            CurveRec::Line { .. } => None,
            CurveRec::Circle {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            }
            | CurveRec::Arc {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            }
            | CurveRec::Ellipse {
                origin,
                x_dir,
                y_dir,
                z_dir,
                ..
            } => Some(frame_from_arrays(*origin, *x_dir, *y_dir, *z_dir)),
            CurveRec::Nurbs { .. } => None,
        }
    }

    /// Frame for circular/arc/ellipse records. Falls back to world XY if a
    /// non-analytic curve is evaluated through this path.
    fn analytic_frame(&self) -> Frame {
        self.frame().unwrap_or_else(Frame::world_xy)
    }

    pub fn is_closed(&self) -> bool {
        match self {
            CurveRec::Circle { .. } | CurveRec::Ellipse { .. } => true,
            CurveRec::Arc { sweep, .. } => sweep.abs() >= TAU - 1e-12,
            CurveRec::Line { .. } => false,
            CurveRec::Nurbs { .. } => self.as_nurbs().map(|c| c.is_closed()).unwrap_or(false),
        }
    }

    pub fn eval(&self, t: f64) -> Point3 {
        match self {
            CurveRec::Line { origin, direction } => {
                let o = Point3::new(origin[0], origin[1], origin[2]);
                let d = Vec3::new(direction[0], direction[1], direction[2]);
                o + d * t
            }
            CurveRec::Circle { radius, .. } => {
                let f = self.analytic_frame();
                f.origin + f.x_dir * (radius * t.cos()) + f.y_dir * (radius * t.sin())
            }
            CurveRec::Arc { radius, .. } => {
                let f = self.analytic_frame();
                f.origin + f.x_dir * (radius * t.cos()) + f.y_dir * (radius * t.sin())
            }
            CurveRec::Ellipse {
                x_radius,
                y_radius,
                ..
            } => {
                let f = self.analytic_frame();
                f.origin + f.x_dir * (x_radius * t.cos()) + f.y_dir * (y_radius * t.sin())
            }
            CurveRec::Nurbs { .. } => self
                .as_nurbs()
                .map(|c| c.eval(t))
                .unwrap_or(Point3::ORIGIN),
        }
    }

    pub fn radius(&self) -> Option<f64> {
        match self {
            CurveRec::Circle { radius, .. } | CurveRec::Arc { radius, .. } => Some(*radius),
            _ => None,
        }
    }

    /// Axis-aligned bounding box of the curve on `[t0, t1]`.
    pub fn bbox(&self, t0: f64, t1: f64) -> (Point3, Point3) {
        match self {
            CurveRec::Line { .. } => {
                let a = self.eval(t0);
                let b = self.eval(t1);
                (
                    Point3::new(a.x.min(b.x), a.y.min(b.y), a.z.min(b.z)),
                    Point3::new(a.x.max(b.x), a.y.max(b.y), a.z.max(b.z)),
                )
            }
            CurveRec::Circle { radius, .. } | CurveRec::Arc { radius, .. } => {
                let f = self.analytic_frame();
                let r = *radius;
                // Conservative AABB of the supporting circle, then (for arcs)
                // still correct as a bound.
                let amp = |a: f64, b: f64| r * (a * a + b * b).sqrt();
                let min = Point3::new(
                    f.origin.x - amp(f.x_dir.x, f.y_dir.x),
                    f.origin.y - amp(f.x_dir.y, f.y_dir.y),
                    f.origin.z - amp(f.x_dir.z, f.y_dir.z),
                );
                let max = Point3::new(
                    f.origin.x + amp(f.x_dir.x, f.y_dir.x),
                    f.origin.y + amp(f.x_dir.y, f.y_dir.y),
                    f.origin.z + amp(f.x_dir.z, f.y_dir.z),
                );
                let _ = (t0, t1);
                (min, max)
            }
            CurveRec::Ellipse {
                x_radius,
                y_radius,
                ..
            } => {
                let f = self.analytic_frame();
                let amp = |a: f64, b: f64| (x_radius.abs() * a.abs() + y_radius.abs() * b.abs());
                let min = Point3::new(
                    f.origin.x - amp(f.x_dir.x, f.y_dir.x),
                    f.origin.y - amp(f.x_dir.y, f.y_dir.y),
                    f.origin.z - amp(f.x_dir.z, f.y_dir.z),
                );
                let max = Point3::new(
                    f.origin.x + amp(f.x_dir.x, f.y_dir.x),
                    f.origin.y + amp(f.x_dir.y, f.y_dir.y),
                    f.origin.z + amp(f.x_dir.z, f.y_dir.z),
                );
                (min, max)
            }
            CurveRec::Nurbs { control_points, .. } => {
                let mut min = Point3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
                let mut max = Point3::new(f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
                for p in control_points {
                    min.x = min.x.min(p[0]);
                    min.y = min.y.min(p[1]);
                    min.z = min.z.min(p[2]);
                    max.x = max.x.max(p[0]);
                    max.y = max.y.max(p[1]);
                    max.z = max.z.max(p[2]);
                }
                let _ = (t0, t1);
                (min, max)
            }
        }
    }
}

/// JSON-friendly 3D curve for sweep/pipe spines and projection.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Curve3Dto {
    Line {
        origin: [f64; 3],
        direction: [f64; 3],
    },
    Circle {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
    },
    Arc {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
        radius: f64,
        start_angle: f64,
        sweep: f64,
    },
    Nurbs {
        degree: u32,
        knots: Vec<f64>,
        control_points: Vec<[f64; 3]>,
        #[serde(default)]
        weights: Vec<f64>,
    },
}

impl Curve3Dto {
    pub fn to_nurbs(&self) -> Result<NurbsCurve3, CurveError> {
        match self {
            Curve3Dto::Line { origin, direction } => {
                let o = Point3::new(origin[0], origin[1], origin[2]);
                let d = Vec3::new(direction[0], direction[1], direction[2]);
                NurbsCurve3::from_line(o, o + d)
            }
            Curve3Dto::Circle {
                origin,
                x_dir,
                y_dir,
                z_dir,
                radius,
            } => {
                let frame = frame_from_arrays(*origin, *x_dir, *y_dir, *z_dir);
                NurbsCurve3::circle(frame, *radius)
            }
            Curve3Dto::Arc {
                origin,
                x_dir,
                y_dir,
                z_dir,
                radius,
                start_angle,
                sweep,
            } => {
                let frame = frame_from_arrays(*origin, *x_dir, *y_dir, *z_dir);
                let n = 16.max((sweep.abs() / 0.2).ceil() as usize);
                let mut pts = Vec::with_capacity(n + 1);
                for i in 0..=n {
                    let t = start_angle + sweep * (i as f64 / n as f64);
                    pts.push(
                        frame.origin
                            + frame.x_dir * (radius * t.cos())
                            + frame.y_dir * (radius * t.sin()),
                    );
                }
                NurbsCurve3::interpolate(&pts)
            }
            Curve3Dto::Nurbs {
                degree,
                knots,
                control_points,
                weights,
            } => {
                let pts: Vec<Point3> = control_points
                    .iter()
                    .map(|p| Point3::new(p[0], p[1], p[2]))
                    .collect();
                let w = if weights.is_empty() {
                    None
                } else {
                    Some(weights.clone())
                };
                NurbsCurve3::new(*degree as usize, knots.clone(), pts, w)
            }
        }
    }

    pub fn param_range(&self) -> Result<(f64, f64), CurveError> {
        match self {
            Curve3Dto::Line { .. } => Ok((0.0, 1.0)),
            Curve3Dto::Circle { .. } => Ok((0.0, TAU)),
            Curve3Dto::Arc {
                start_angle, sweep, ..
            } => Ok((*start_angle, start_angle + sweep)),
            Curve3Dto::Nurbs { .. } => Ok(self.to_nurbs()?.param_range()),
        }
    }

    pub fn eval(&self, t: f64) -> Result<Point3, CurveError> {
        Ok(self.to_nurbs()?.eval(t))
    }

    pub fn deriv(&self, t: f64) -> Result<Vec3, CurveError> {
        Ok(self.to_nurbs()?.deriv(t))
    }
}

/// JSON-friendly 2D curve for curve-profile input and storage.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Curve2Dto {
    Line {
        origin: [f64; 2],
        direction: [f64; 2],
    },
    Arc {
        center: [f64; 2],
        radius: f64,
        start_angle: f64,
        sweep: f64,
    },
    Circle {
        center: [f64; 2],
        radius: f64,
    },
    Ellipse {
        center: [f64; 2],
        x_radius: f64,
        y_radius: f64,
        rotation: f64,
    },
    Nurbs {
        degree: u32,
        knots: Vec<f64>,
        control_points: Vec<[f64; 2]>,
        weights: Vec<f64>,
    },
}

impl Curve2Dto {
    pub fn to_curve2(&self) -> Result<Curve2, CurveError> {
        match self {
            Curve2Dto::Line { origin, direction } => Curve2::line(
                Point2::new(origin[0], origin[1]),
                Vec2::new(direction[0], direction[1]),
            ),
            Curve2Dto::Arc {
                center,
                radius,
                start_angle,
                sweep,
            } => Curve2::arc(
                Point2::new(center[0], center[1]),
                *radius,
                *start_angle,
                *sweep,
            ),
            Curve2Dto::Circle { center, radius } => {
                Curve2::circle(Point2::new(center[0], center[1]), *radius)
            }
            Curve2Dto::Ellipse {
                center,
                x_radius,
                y_radius,
                rotation,
            } => Curve2::ellipse(
                Point2::new(center[0], center[1]),
                *x_radius,
                *y_radius,
                *rotation,
            ),
            Curve2Dto::Nurbs {
                degree,
                knots,
                control_points,
                weights,
            } => {
                let pts: Vec<Point2> = control_points
                    .iter()
                    .map(|p| Point2::new(p[0], p[1]))
                    .collect();
                let w = if weights.is_empty() {
                    None
                } else {
                    Some(weights.clone())
                };
                Ok(Curve2::Nurbs(NurbsCurve2::new(
                    *degree as usize,
                    knots.clone(),
                    pts,
                    w,
                )?))
            }
        }
    }

    pub fn from_curve2(c: &Curve2) -> Self {
        match c {
            Curve2::Line(l) => Curve2Dto::Line {
                origin: [l.origin.x, l.origin.y],
                direction: [l.direction.x, l.direction.y],
            },
            Curve2::Arc(a) => Curve2Dto::Arc {
                center: [a.center.x, a.center.y],
                radius: a.radius,
                start_angle: a.start_angle,
                sweep: a.sweep,
            },
            Curve2::Circle(c) => Curve2Dto::Circle {
                center: [c.center.x, c.center.y],
                radius: c.radius,
            },
            Curve2::Ellipse(e) => Curve2Dto::Ellipse {
                center: [e.center.x, e.center.y],
                x_radius: e.x_radius,
                y_radius: e.y_radius,
                rotation: e.rotation,
            },
            Curve2::Nurbs(c) => Curve2Dto::Nurbs {
                degree: c.degree as u32,
                knots: c.knots.clone(),
                control_points: c.control_points.iter().map(|p| [p.x, p.y]).collect(),
                weights: c.weights.clone(),
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FrameDto {
    pub origin: [f64; 3],
    pub x_dir: [f64; 3],
    pub y_dir: [f64; 3],
    pub z_dir: [f64; 3],
}

impl FrameDto {
    pub fn from_frame(f: Frame) -> Self {
        Self {
            origin: [f.origin.x, f.origin.y, f.origin.z],
            x_dir: [f.x_dir.x, f.x_dir.y, f.x_dir.z],
            y_dir: [f.y_dir.x, f.y_dir.y, f.y_dir.z],
            z_dir: [f.z_dir.x, f.z_dir.y, f.z_dir.z],
        }
    }

    pub fn to_frame(&self) -> Frame {
        Frame {
            origin: Point3::new(self.origin[0], self.origin[1], self.origin[2]),
            x_dir: Vec3::new(self.x_dir[0], self.x_dir[1], self.x_dir[2]),
            y_dir: Vec3::new(self.y_dir[0], self.y_dir[1], self.y_dir[2]),
            z_dir: Vec3::new(self.z_dir[0], self.z_dir[1], self.z_dir[2]),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProfileSegmentDto {
    pub id: String,
    pub curve: Curve2Dto,
    pub range: Option<[f64; 2]>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CurveProfileDto {
    pub frame: FrameDto,
    pub outer: Vec<ProfileSegmentDto>,
    #[serde(default)]
    pub holes: Vec<Vec<ProfileSegmentDto>>,
}

impl CurveProfileDto {
    pub fn to_profile(&self) -> Result<CurveProfile, CurveError> {
        fn loop_of(segs: &[ProfileSegmentDto]) -> Result<ProfileLoop, CurveError> {
            let mut segments = Vec::with_capacity(segs.len());
            for s in segs {
                segments.push(ProfileSegment {
                    id: s.id.clone(),
                    curve: s.curve.to_curve2()?,
                    range: s.range.map(|r| (r[0], r[1])),
                });
            }
            Ok(ProfileLoop { segments })
        }
        let mut holes = Vec::new();
        for h in &self.holes {
            holes.push(loop_of(h)?);
        }
        Ok(CurveProfile {
            frame: self.frame.to_frame(),
            outer: loop_of(&self.outer)?,
            holes,
        })
    }
}

/// Curve profile kept intact on a body for Phase 2 exact geometry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StoredCurveProfile {
    pub feature_id: String,
    pub chord_tol_mm: f64,
    pub profile: CurveProfileDto,
}

/// Faceted revolve parameters kept on the body so Phase 2 can recover an
/// exact cylinder/cone. `segment_count` is the number of planar facets.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RevolveRecord {
    pub feature_id: String,
    pub segment_count: u32,
    pub angle: f64,
    pub axis_origin: [f64; 2],
    pub axis_direction: [f64; 2],
}
