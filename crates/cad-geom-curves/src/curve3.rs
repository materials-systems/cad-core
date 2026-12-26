//! Curves in space: placed on a plane, or defined without a sketch plane.

use std::f64::consts::TAU;

use crate::curve2::{Curve2, Domain, Line2};
use crate::error::CurveError;
use crate::frame::Frame;
use crate::vec3::{Point3, Vec3};

/// Infinite line in space. Parameter `t` is signed millimetres along `direction`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line3 {
    pub origin: Point3,
    pub direction: Vec3,
}

impl Line3 {
    pub fn new(origin: Point3, direction: Vec3) -> Result<Self, CurveError> {
        if !origin.is_finite() {
            return Err(CurveError::NonFinite("line origin"));
        }
        Ok(Self {
            origin,
            direction: direction.normalized()?,
        })
    }

    pub fn eval(&self, t: f64) -> Point3 {
        self.origin + self.direction * t
    }

    pub fn deriv(&self, _t: f64) -> Vec3 {
        self.direction
    }

    pub fn deriv2(&self, _t: f64) -> Vec3 {
        Vec3::ZERO
    }
}

/// Circle in space. `frame.origin` is the centre; the circle lies in the frame
/// XY plane; `t = 0` is along `frame.x_dir`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Circle3 {
    pub frame: Frame,
    pub radius: f64,
}

impl Circle3 {
    pub fn new(frame: Frame, radius: f64) -> Result<Self, CurveError> {
        if !radius.is_finite() || radius <= 0.0 {
            return Err(CurveError::Degenerate("circle radius must be positive"));
        }
        Ok(Self { frame, radius })
    }

    pub fn eval(&self, t: f64) -> Point3 {
        self.frame.origin
            + self.frame.x_dir * (self.radius * t.cos())
            + self.frame.y_dir * (self.radius * t.sin())
    }

    pub fn deriv(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.radius * t.sin()) + self.frame.y_dir * (self.radius * t.cos())
    }

    pub fn deriv2(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.radius * t.cos()) + self.frame.y_dir * (-self.radius * t.sin())
    }
}

/// Circular arc in space, same angle convention as [`crate::curve2::Arc2`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Arc3 {
    pub frame: Frame,
    pub radius: f64,
    pub start_angle: f64,
    pub sweep: f64,
}

impl Arc3 {
    pub fn new(
        frame: Frame,
        radius: f64,
        start_angle: f64,
        sweep: f64,
    ) -> Result<Self, CurveError> {
        if !radius.is_finite() || radius <= 0.0 {
            return Err(CurveError::Degenerate("arc radius must be positive"));
        }
        if !start_angle.is_finite() || !sweep.is_finite() || sweep == 0.0 {
            return Err(CurveError::InvalidParameter("arc angles"));
        }
        if sweep.abs() > TAU {
            return Err(CurveError::InvalidParameter(
                "arc sweep must be at most one full turn",
            ));
        }
        Ok(Self {
            frame,
            radius,
            start_angle,
            sweep,
        })
    }

    pub fn eval(&self, t: f64) -> Point3 {
        self.frame.origin
            + self.frame.x_dir * (self.radius * t.cos())
            + self.frame.y_dir * (self.radius * t.sin())
    }

    pub fn deriv(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.radius * t.sin()) + self.frame.y_dir * (self.radius * t.cos())
    }

    pub fn deriv2(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.radius * t.cos()) + self.frame.y_dir * (-self.radius * t.sin())
    }
}

/// Ellipse in space. `frame.origin` is the centre; local X/Y are the ellipse axes
/// before `x_radius` / `y_radius` scaling (the frame already includes rotation).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ellipse3 {
    pub frame: Frame,
    pub x_radius: f64,
    pub y_radius: f64,
}

impl Ellipse3 {
    pub fn new(frame: Frame, x_radius: f64, y_radius: f64) -> Result<Self, CurveError> {
        if !x_radius.is_finite() || !y_radius.is_finite() || x_radius <= 0.0 || y_radius <= 0.0 {
            return Err(CurveError::Degenerate("ellipse radii must be positive"));
        }
        Ok(Self {
            frame,
            x_radius,
            y_radius,
        })
    }

    pub fn eval(&self, t: f64) -> Point3 {
        self.frame.origin
            + self.frame.x_dir * (self.x_radius * t.cos())
            + self.frame.y_dir * (self.y_radius * t.sin())
    }

    pub fn deriv(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.x_radius * t.sin()) + self.frame.y_dir * (self.y_radius * t.cos())
    }

    pub fn deriv2(&self, t: f64) -> Vec3 {
        self.frame.x_dir * (-self.x_radius * t.cos())
            + self.frame.y_dir * (-self.y_radius * t.sin())
    }
}

/// A curve in space: a 2D curve placed on a plane, or a curve with no sketch plane.
#[derive(Clone, Debug, PartialEq)]
pub enum Curve3 {
    /// 2D sketch curve on `frame`.
    OnPlane {
        curve: Curve2,
        frame: Frame,
    },
    /// Space line, not associated with a sketch plane.
    Line(Line3),
    Circle(Circle3),
    Arc(Arc3),
    Ellipse(Ellipse3),
    Nurbs(crate::nurbs::NurbsCurve3),
}

impl Curve3 {
    pub fn on_plane(curve: Curve2, frame: Frame) -> Self {
        Curve3::OnPlane { curve, frame }
    }

    pub fn line(origin: Point3, direction: Vec3) -> Result<Self, CurveError> {
        Ok(Curve3::Line(Line3::new(origin, direction)?))
    }

    pub fn circle(frame: Frame, radius: f64) -> Result<Self, CurveError> {
        Ok(Curve3::Circle(Circle3::new(frame, radius)?))
    }

    pub fn eval(&self, t: f64) -> Point3 {
        match self {
            Curve3::OnPlane { curve, frame } => frame.to_world(curve.eval(t)),
            Curve3::Line(c) => c.eval(t),
            Curve3::Circle(c) => c.eval(t),
            Curve3::Arc(c) => c.eval(t),
            Curve3::Ellipse(c) => c.eval(t),
            Curve3::Nurbs(c) => c.eval(t),
        }
    }

    pub fn deriv(&self, t: f64) -> Vec3 {
        match self {
            Curve3::OnPlane { curve, frame } => frame.vec_to_world(curve.deriv(t)),
            Curve3::Line(c) => c.deriv(t),
            Curve3::Circle(c) => c.deriv(t),
            Curve3::Arc(c) => c.deriv(t),
            Curve3::Ellipse(c) => c.deriv(t),
            Curve3::Nurbs(c) => c.deriv(t),
        }
    }

    pub fn deriv2(&self, t: f64) -> Vec3 {
        match self {
            Curve3::OnPlane { curve, frame } => frame.vec_to_world(curve.deriv2(t)),
            Curve3::Line(c) => c.deriv2(t),
            Curve3::Circle(c) => c.deriv2(t),
            Curve3::Arc(c) => c.deriv2(t),
            Curve3::Ellipse(c) => c.deriv2(t),
            Curve3::Nurbs(c) => c.deriv2(t),
        }
    }

    pub fn domain(&self) -> Domain {
        match self {
            Curve3::OnPlane { curve, .. } => curve.domain(),
            Curve3::Line(_) => Domain::Unbounded,
            Curve3::Circle(_) | Curve3::Ellipse(_) => Domain::Bounded {
                start: 0.0,
                end: TAU,
            },
            Curve3::Arc(c) => Domain::Bounded {
                start: c.start_angle,
                end: c.start_angle + c.sweep,
            },
            Curve3::Nurbs(c) => {
                let (start, end) = c.param_range();
                Domain::Bounded { start, end }
            }
        }
    }

    pub fn is_closed(&self) -> bool {
        match self {
            Curve3::OnPlane { curve, .. } => curve.is_closed(),
            Curve3::Circle(_) | Curve3::Ellipse(_) => true,
            Curve3::Arc(c) => c.sweep.abs() == TAU,
            Curve3::Line(_) => false,
            Curve3::Nurbs(c) => c.is_closed(),
        }
    }
}

/// Place a 2D curve on a plane in 3D.
pub fn place_on_plane(curve: Curve2, frame: Frame) -> Curve3 {
    Curve3::on_plane(curve, frame)
}

/// Convert a 2D line placed on a plane into a space line with no sketch plane.
pub fn line2_to_space(line: Line2, frame: Frame) -> Result<Line3, CurveError> {
    Line3::new(
        frame.to_world(line.origin),
        frame.vec_to_world(line.direction),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::curve2::Curve2;
    use crate::vec2::{Point2, Vec2};
    use std::f64::consts::{FRAC_PI_2, PI};

    fn assert_p3(p: Point3, x: f64, y: f64, z: f64, eps: f64) {
        assert!(
            (p.x - x).abs() <= eps && (p.y - y).abs() <= eps && (p.z - z).abs() <= eps,
            "got ({}, {}, {}), expected ({x}, {y}, {z})",
            p.x,
            p.y,
            p.z
        );
    }

    #[test]
    fn place_unit_circle_on_principal_planes() {
        let c2 = Curve2::circle(Point2::ORIGIN, 1.0).unwrap();

        let xy = place_on_plane(c2.clone(), Frame::world_xy());
        assert_p3(xy.eval(0.0), 1.0, 0.0, 0.0, 1e-12);
        assert_p3(xy.eval(FRAC_PI_2), 0.0, 1.0, 0.0, 1e-12);

        let xz = place_on_plane(c2.clone(), Frame::world_xz());
        assert_p3(xz.eval(0.0), 1.0, 0.0, 0.0, 1e-12);
        assert_p3(xz.eval(FRAC_PI_2), 0.0, 0.0, 1.0, 1e-12);

        let yz = place_on_plane(c2, Frame::world_yz());
        assert_p3(yz.eval(0.0), 0.0, 1.0, 0.0, 1e-12);
        assert_p3(yz.eval(FRAC_PI_2), 0.0, 0.0, 1.0, 1e-12);
    }

    #[test]
    fn place_on_custom_plane() {
        let frame = Frame::from_origin_xy(Point3::new(5.0, 0.0, 0.0), Vec3::Y, Vec3::Z).unwrap();
        let line = Curve2::line(Point2::ORIGIN, Vec2::X).unwrap();
        let c3 = place_on_plane(line, frame);
        assert_p3(c3.eval(0.0), 5.0, 0.0, 0.0, 1e-12);
        assert_p3(c3.eval(2.0), 5.0, 2.0, 0.0, 1e-12);
        let d = c3.deriv(0.0);
        assert!((d - Vec3::Y).length() < 1e-12);
    }

    #[test]
    fn space_line_matches_planar_line() {
        let line2 = Line2::new(Point2::new(1.0, 2.0), Vec2::X).unwrap();
        let on_plane = place_on_plane(Curve2::Line(line2), Frame::world_xy());
        let space = Curve3::Line(line2_to_space(line2, Frame::world_xy()).unwrap());
        for t in [-4.0, 0.0, 3.5, 10.0] {
            let a = on_plane.eval(t);
            let b = space.eval(t);
            assert!((a - b).length() < 1e-12, "t={t}: {a:?} vs {b:?}");
            assert!((on_plane.deriv(t) - space.deriv(t)).length() < 1e-12);
        }
    }

    #[test]
    fn space_circle_matches_circle_on_same_frame() {
        let frame = Frame::world_xz();
        let on_plane = place_on_plane(Curve2::circle(Point2::ORIGIN, 3.0).unwrap(), frame);
        let space = Curve3::circle(frame, 3.0).unwrap();
        for t in [0.0, 0.3, FRAC_PI_2, PI, 5.0] {
            assert!((on_plane.eval(t) - space.eval(t)).length() < 1e-12);
            assert!((on_plane.deriv(t) - space.deriv(t)).length() < 1e-12);
            assert!((on_plane.deriv2(t) - space.deriv2(t)).length() < 1e-12);
        }
    }
}
