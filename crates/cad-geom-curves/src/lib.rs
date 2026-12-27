//! Shared CAD curve layer.
//!
//! Owns lines, arcs, circles, ellipses, and NURBS in the plane and in space,
//! frames for placing 2D curves on a plane, evaluation, derivatives, and
//! chord-tolerance tessellation. This crate does not own topology, solids, or
//! polygon booleans.

#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::print_stdout,
        clippy::print_stderr
    )
)]

pub mod curve2;
pub mod curve3;
pub mod error;
pub mod frame;
pub mod nurbs;
pub mod profile;
pub mod sketch;
pub mod tessellate;
pub mod vec2;
pub mod vec3;

pub use curve2::{Arc2, Circle2, Curve2, Domain, Ellipse2, Line2};
pub use curve3::{place_on_plane, Arc3, Circle3, Curve3, Ellipse3, Line3};
pub use error::CurveError;
pub use frame::Frame;
pub use nurbs::{
    coons_patch, curve_continuity, make_compatible, surface_continuity, Continuity, NurbsCurve2,
    NurbsCurve3, NurbsSurface, SurfaceBoundary, SurfaceDers,
};
pub use profile::{
    CircleLoop, CurveProfile, ProfileLoop, ProfileSegment, TessEdge, TessellatedProfile,
};
pub use sketch::{PlaneSketch, SpaceSketch};
pub use tessellate::{tessellate_curve2, tessellate_curve3, Polyline2, Polyline3};
pub use vec2::{Point2, Vec2};
pub use vec3::{Point3, Vec3};
