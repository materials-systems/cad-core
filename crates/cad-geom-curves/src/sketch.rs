//! Sketch collections: curves on a plane, or curves in space without a plane.
//!
//! These are kernel types only. They are not a document feature in the editor.

use crate::curve2::Curve2;
use crate::curve3::Curve3;
use crate::frame::Frame;

/// A 2D sketch: curves in plane coordinates on a frame in 3D.
///
/// Loop connectivity lives on [`crate::CurveProfile`].
#[derive(Clone, Debug, PartialEq)]
pub struct PlaneSketch {
    pub frame: Frame,
    pub curves: Vec<Curve2>,
}

impl PlaneSketch {
    pub fn new(frame: Frame) -> Self {
        Self {
            frame,
            curves: Vec::new(),
        }
    }
}

/// A 3D sketch: curves in space with no supporting plane.
///
/// Editor 3D-sketch documents are out of scope for Phase 0; this type exists so
/// the curve layer can represent space curves the same way solid edges will.
#[derive(Clone, Debug, PartialEq)]
pub struct SpaceSketch {
    pub curves: Vec<Curve3>,
}

impl SpaceSketch {
    pub fn new() -> Self {
        Self { curves: Vec::new() }
    }
}

impl Default for SpaceSketch {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::curve2::Curve2;
    use crate::curve3::place_on_plane;
    use crate::vec2::Point2;

    #[test]
    fn plane_and_space_sketches_hold_curves() {
        let c2 = Curve2::circle(Point2::ORIGIN, 1.0).unwrap();
        let mut plane = PlaneSketch::new(Frame::world_xy());
        plane.curves.push(c2.clone());
        let mut space = SpaceSketch::new();
        space.curves.push(place_on_plane(c2, Frame::world_xy()));
        assert_eq!(plane.curves.len(), 1);
        assert_eq!(space.curves.len(), 1);
    }
}
