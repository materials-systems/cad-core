//! Geometry layer: curves (shared crate) and surfaces.
//!
//! Phase 1: planes and straight edges only. Analytic curved surfaces are
//! Phase 2; NURBS is Phase 6.

use serde::{Deserialize, Serialize};

pub use cad_geom_curves::{
    place_on_plane, tessellate_curve2, tessellate_curve3, Arc2, Circle2, Curve2, Curve3,
    CurveError, CurveProfile, Domain, Ellipse2, Frame, Line2, Line3, PlaneSketch, Point2, Point3,
    Polyline2, Polyline3, ProfileLoop, ProfileSegment, SpaceSketch, TessEdge, TessellatedProfile,
    Vec2, Vec3,
};

/// Surface supporting a face. Phase 1: planes only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Surface {
    Plane { frame: Frame },
}

impl Surface {
    pub fn plane(frame: Frame) -> Self {
        Surface::Plane { frame }
    }

    pub fn frame(&self) -> Frame {
        match self {
            Surface::Plane { frame } => *frame,
        }
    }
}

/// Serializable plane stored in the model arena.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SurfaceRec {
    Plane {
        origin: [f64; 3],
        x_dir: [f64; 3],
        y_dir: [f64; 3],
        z_dir: [f64; 3],
    },
}

impl SurfaceRec {
    pub fn from_frame(frame: Frame) -> Self {
        Self::Plane {
            origin: [frame.origin.x, frame.origin.y, frame.origin.z],
            x_dir: [frame.x_dir.x, frame.x_dir.y, frame.x_dir.z],
            y_dir: [frame.y_dir.x, frame.y_dir.y, frame.y_dir.z],
            z_dir: [frame.z_dir.x, frame.z_dir.y, frame.z_dir.z],
        }
    }

    pub fn frame(&self) -> Frame {
        match self {
            SurfaceRec::Plane {
                origin,
                x_dir,
                y_dir,
                z_dir,
            } => Frame {
                origin: Point3::new(origin[0], origin[1], origin[2]),
                x_dir: Vec3::new(x_dir[0], x_dir[1], x_dir[2]),
                y_dir: Vec3::new(y_dir[0], y_dir[1], y_dir[2]),
                z_dir: Vec3::new(z_dir[0], z_dir[1], z_dir[2]),
            },
        }
    }

    pub fn as_surface(&self) -> Surface {
        Surface::Plane {
            frame: self.frame(),
        }
    }
}

/// Serializable curve stored in the model arena. Phase 1: lines only.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CurveRec {
    Line {
        origin: [f64; 3],
        direction: [f64; 3],
    },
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
