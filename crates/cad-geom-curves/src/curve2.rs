//! Curves in plane coordinates (millimetres, radians).

use std::f64::consts::TAU;

use crate::error::CurveError;
use crate::vec2::{Point2, Vec2};

/// Parameter domain of a curve.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Domain {
    /// Infinite line. Tessellation needs an explicit `(t_start, t_end)`.
    Unbounded,
    /// Inclusive parameter interval. `end` may be less than `start` (clockwise arc).
    Bounded { start: f64, end: f64 },
}

impl Domain {
    pub fn bounds(self) -> Option<(f64, f64)> {
        match self {
            Domain::Unbounded => None,
            Domain::Bounded { start, end } => Some((start, end)),
        }
    }
}

/// Infinite line in a plane. Parameter `t` is signed millimetres along `direction`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line2 {
    pub origin: Point2,
    pub direction: Vec2,
}

impl Line2 {
    pub fn new(origin: Point2, direction: Vec2) -> Result<Self, CurveError> {
        if !origin.is_finite() {
            return Err(CurveError::NonFinite("line origin"));
        }
        Ok(Self {
            origin,
            direction: direction.normalized()?,
        })
    }

    pub fn from_points(a: Point2, b: Point2) -> Result<Self, CurveError> {
        Self::new(a, b - a)
    }

    pub fn eval(&self, t: f64) -> Point2 {
        self.origin + self.direction * t
    }

    pub fn deriv(&self, _t: f64) -> Vec2 {
        self.direction
    }

    pub fn deriv2(&self, _t: f64) -> Vec2 {
        Vec2::ZERO
    }
}

/// Full circle, parameter `t` in `[0, 2π)` radians, CCW from +X of the plane.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Circle2 {
    pub center: Point2,
    pub radius: f64,
}

impl Circle2 {
    pub fn new(center: Point2, radius: f64) -> Result<Self, CurveError> {
        if !center.is_finite() {
            return Err(CurveError::NonFinite("circle center"));
        }
        if !radius.is_finite() || radius <= 0.0 {
            return Err(CurveError::Degenerate("circle radius must be positive"));
        }
        Ok(Self { center, radius })
    }

    pub fn eval(&self, t: f64) -> Point2 {
        Point2::new(
            self.center.x + self.radius * t.cos(),
            self.center.y + self.radius * t.sin(),
        )
    }

    pub fn deriv(&self, t: f64) -> Vec2 {
        Vec2::new(-self.radius * t.sin(), self.radius * t.cos())
    }

    pub fn deriv2(&self, t: f64) -> Vec2 {
        Vec2::new(-self.radius * t.cos(), -self.radius * t.sin())
    }
}

/// Circular arc. `sweep` is signed radians (positive = CCW). Parameter `t` is the
/// absolute polar angle, from `start_angle` to `start_angle + sweep`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Arc2 {
    pub center: Point2,
    pub radius: f64,
    pub start_angle: f64,
    pub sweep: f64,
}

impl Arc2 {
    pub fn new(
        center: Point2,
        radius: f64,
        start_angle: f64,
        sweep: f64,
    ) -> Result<Self, CurveError> {
        if !center.is_finite() {
            return Err(CurveError::NonFinite("arc center"));
        }
        if !radius.is_finite() || radius <= 0.0 {
            return Err(CurveError::Degenerate("arc radius must be positive"));
        }
        if !start_angle.is_finite() || !sweep.is_finite() {
            return Err(CurveError::NonFinite("arc angles"));
        }
        if sweep == 0.0 {
            return Err(CurveError::Degenerate("arc sweep must be non-zero"));
        }
        if sweep.abs() > TAU {
            return Err(CurveError::InvalidParameter(
                "arc sweep must be at most one full turn",
            ));
        }
        Ok(Self {
            center,
            radius,
            start_angle,
            sweep,
        })
    }

    pub fn eval(&self, t: f64) -> Point2 {
        Point2::new(
            self.center.x + self.radius * t.cos(),
            self.center.y + self.radius * t.sin(),
        )
    }

    pub fn deriv(&self, t: f64) -> Vec2 {
        Vec2::new(-self.radius * t.sin(), self.radius * t.cos())
    }

    pub fn deriv2(&self, t: f64) -> Vec2 {
        Vec2::new(-self.radius * t.cos(), -self.radius * t.sin())
    }

    /// AutoCAD-style bulge arc: `bulge = tan(sweep / 4)`. Positive bulge is CCW
    /// from `start` to `end`. Zero bulge is a line, not an arc.
    pub fn from_bulge(start: Point2, end: Point2, bulge: f64) -> Result<Self, CurveError> {
        if !start.is_finite() || !end.is_finite() || !bulge.is_finite() {
            return Err(CurveError::NonFinite("bulge arc"));
        }
        if bulge == 0.0 {
            return Err(CurveError::Degenerate("zero bulge is a line, not an arc"));
        }
        let chord = end - start;
        let chord_len = chord.length();
        if chord_len == 0.0 {
            return Err(CurveError::Degenerate("bulge chord is zero length"));
        }
        let sweep = 4.0 * bulge.atan();
        if sweep.abs() > TAU {
            return Err(CurveError::InvalidParameter(
                "arc sweep must be at most one full turn",
            ));
        }
        let half = sweep * 0.5;
        let sin_half = half.sin();
        if sin_half.abs() < 1e-16 {
            return Err(CurveError::Degenerate("bulge arc is nearly a line"));
        }
        let radius = (chord_len / (2.0 * sin_half)).abs();
        let mid = start.midpoint(end);
        let n = Vec2::new(-chord.y, chord.x).normalized()?;
        let dist = radius * half.cos();
        let center = mid + n * dist;
        let start_angle = (start.y - center.y).atan2(start.x - center.x);
        Self::new(center, radius, start_angle, sweep)
    }
}

/// Axis-aligned in a local frame rotated by `rotation` radians from plane +X.
/// Parameter `t` is the eccentric angle in `[0, 2π)`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ellipse2 {
    pub center: Point2,
    pub x_radius: f64,
    pub y_radius: f64,
    pub rotation: f64,
}

impl Ellipse2 {
    pub fn new(
        center: Point2,
        x_radius: f64,
        y_radius: f64,
        rotation: f64,
    ) -> Result<Self, CurveError> {
        if !center.is_finite() {
            return Err(CurveError::NonFinite("ellipse center"));
        }
        if !x_radius.is_finite() || !y_radius.is_finite() || !rotation.is_finite() {
            return Err(CurveError::NonFinite("ellipse parameters"));
        }
        if x_radius <= 0.0 || y_radius <= 0.0 {
            return Err(CurveError::Degenerate("ellipse radii must be positive"));
        }
        Ok(Self {
            center,
            x_radius,
            y_radius,
            rotation,
        })
    }

    fn local(&self, t: f64) -> (f64, f64) {
        (self.x_radius * t.cos(), self.y_radius * t.sin())
    }

    fn rotate(&self, x: f64, y: f64) -> (f64, f64) {
        let c = self.rotation.cos();
        let s = self.rotation.sin();
        (c * x - s * y, s * x + c * y)
    }

    pub fn eval(&self, t: f64) -> Point2 {
        let (lx, ly) = self.local(t);
        let (x, y) = self.rotate(lx, ly);
        Point2::new(self.center.x + x, self.center.y + y)
    }

    pub fn deriv(&self, t: f64) -> Vec2 {
        let (x, y) = self.rotate(-self.x_radius * t.sin(), self.y_radius * t.cos());
        Vec2::new(x, y)
    }

    pub fn deriv2(&self, t: f64) -> Vec2 {
        let (x, y) = self.rotate(-self.x_radius * t.cos(), -self.y_radius * t.sin());
        Vec2::new(x, y)
    }
}

/// A curve in plane coordinates. Analytic variants are `Copy`; NURBS is `Clone`.
#[derive(Clone, Debug, PartialEq)]
pub enum Curve2 {
    Line(Line2),
    Arc(Arc2),
    Circle(Circle2),
    Ellipse(Ellipse2),
    Nurbs(crate::nurbs::NurbsCurve2),
}

impl Curve2 {
    pub fn line(origin: Point2, direction: Vec2) -> Result<Self, CurveError> {
        Ok(Self::Line(Line2::new(origin, direction)?))
    }

    pub fn line_from_points(a: Point2, b: Point2) -> Result<Self, CurveError> {
        Ok(Self::Line(Line2::from_points(a, b)?))
    }

    pub fn circle(center: Point2, radius: f64) -> Result<Self, CurveError> {
        Ok(Self::Circle(Circle2::new(center, radius)?))
    }

    pub fn arc(
        center: Point2,
        radius: f64,
        start_angle: f64,
        sweep: f64,
    ) -> Result<Self, CurveError> {
        Ok(Self::Arc(Arc2::new(center, radius, start_angle, sweep)?))
    }

    pub fn ellipse(
        center: Point2,
        x_radius: f64,
        y_radius: f64,
        rotation: f64,
    ) -> Result<Self, CurveError> {
        Ok(Self::Ellipse(Ellipse2::new(
            center, x_radius, y_radius, rotation,
        )?))
    }

    pub fn eval(&self, t: f64) -> Point2 {
        match self {
            Curve2::Line(c) => c.eval(t),
            Curve2::Arc(c) => c.eval(t),
            Curve2::Circle(c) => c.eval(t),
            Curve2::Ellipse(c) => c.eval(t),
            Curve2::Nurbs(c) => c.eval(t),
        }
    }

    /// First derivative dP/dt.
    pub fn deriv(&self, t: f64) -> Vec2 {
        match self {
            Curve2::Line(c) => c.deriv(t),
            Curve2::Arc(c) => c.deriv(t),
            Curve2::Circle(c) => c.deriv(t),
            Curve2::Ellipse(c) => c.deriv(t),
            Curve2::Nurbs(c) => c.deriv(t),
        }
    }

    /// Second derivative d²P/dt².
    pub fn deriv2(&self, t: f64) -> Vec2 {
        match self {
            Curve2::Line(c) => c.deriv2(t),
            Curve2::Arc(c) => c.deriv2(t),
            Curve2::Circle(c) => c.deriv2(t),
            Curve2::Ellipse(c) => c.deriv2(t),
            Curve2::Nurbs(c) => c.deriv2(t),
        }
    }

    pub fn domain(&self) -> Domain {
        match self {
            Curve2::Line(_) => Domain::Unbounded,
            Curve2::Arc(c) => Domain::Bounded {
                start: c.start_angle,
                end: c.start_angle + c.sweep,
            },
            Curve2::Circle(_) | Curve2::Ellipse(_) => Domain::Bounded {
                start: 0.0,
                end: TAU,
            },
            Curve2::Nurbs(c) => {
                let (start, end) = c.param_range();
                Domain::Bounded { start, end }
            }
        }
    }

    pub fn is_closed(&self) -> bool {
        matches!(self, Curve2::Circle(_) | Curve2::Ellipse(_))
            || matches!(self, Curve2::Arc(a) if a.sweep.abs() == TAU)
            || matches!(self, Curve2::Nurbs(c) if c.is_closed())
    }

    /// Parameter interval used for a profile segment. `range` overrides the
    /// natural domain; unbounded lines require an explicit range.
    pub fn param_range(&self, range: Option<(f64, f64)>) -> Result<(f64, f64), CurveError> {
        match (range, self.domain().bounds()) {
            (Some(r), _) => {
                if !r.0.is_finite() || !r.1.is_finite() {
                    return Err(CurveError::NonFinite("curve range"));
                }
                if r.0 == r.1 {
                    return Err(CurveError::Degenerate("empty curve range"));
                }
                Ok(r)
            }
            (None, Some(b)) => Ok(b),
            (None, None) => Err(CurveError::UnboundedTessellation),
        }
    }

    /// Endpoints of a bounded segment. For a full circle/ellipse both ends are
    /// the `t = 0` point.
    pub fn endpoints(&self, range: Option<(f64, f64)>) -> Result<(Point2, Point2), CurveError> {
        let (t0, t1) = self.param_range(range)?;
        Ok((self.eval(t0), self.eval(t1)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::{FRAC_PI_2, PI};

    fn assert_pt(p: Point2, x: f64, y: f64, eps: f64) {
        assert!(
            (p.x - x).abs() <= eps && (p.y - y).abs() <= eps,
            "got ({}, {}), expected ({x}, {y})",
            p.x,
            p.y
        );
    }

    fn assert_vec(v: Vec2, x: f64, y: f64, eps: f64) {
        assert!(
            (v.x - x).abs() <= eps && (v.y - y).abs() <= eps,
            "got ({}, {}), expected ({x}, {y})",
            v.x,
            v.y
        );
    }

    #[test]
    fn line_eval_and_derivatives() {
        let line = Curve2::line_from_points(Point2::new(1.0, 2.0), Point2::new(4.0, 6.0)).unwrap();
        // direction is (3,4) normalised = (0.6, 0.8); t is millimetres
        assert_pt(line.eval(0.0), 1.0, 2.0, 1e-12);
        assert_pt(line.eval(5.0), 4.0, 6.0, 1e-12);
        assert_vec(line.deriv(0.0), 0.6, 0.8, 1e-12);
        assert_vec(line.deriv2(1.0), 0.0, 0.0, 0.0);
    }

    #[test]
    fn circle_eval_and_derivatives() {
        let c = Curve2::circle(Point2::new(0.0, 0.0), 2.0).unwrap();
        assert_pt(c.eval(0.0), 2.0, 0.0, 1e-12);
        assert_pt(c.eval(FRAC_PI_2), 0.0, 2.0, 1e-12);
        assert_pt(c.eval(PI), -2.0, 0.0, 1e-12);
        assert_pt(c.eval(3.0 * FRAC_PI_2), 0.0, -2.0, 1e-12);
        // p' = r (-sin t, cos t); at 0: (0, 2)
        assert_vec(c.deriv(0.0), 0.0, 2.0, 1e-12);
        assert_vec(c.deriv(FRAC_PI_2), -2.0, 0.0, 1e-12);
        // p'' = r (-cos t, -sin t); at 0: (-2, 0)
        assert_vec(c.deriv2(0.0), -2.0, 0.0, 1e-12);
    }

    #[test]
    fn arc_endpoints() {
        let arc = Curve2::arc(Point2::ORIGIN, 10.0, 0.0, FRAC_PI_2).unwrap();
        assert_pt(arc.eval(0.0), 10.0, 0.0, 1e-12);
        assert_pt(arc.eval(FRAC_PI_2), 0.0, 10.0, 1e-12);
        let cw = Curve2::arc(Point2::ORIGIN, 10.0, FRAC_PI_2, -FRAC_PI_2).unwrap();
        assert_pt(cw.eval(FRAC_PI_2), 0.0, 10.0, 1e-12);
        assert_pt(cw.eval(0.0), 10.0, 0.0, 1e-12);
    }

    #[test]
    fn ellipse_eval_axes() {
        let e = Curve2::ellipse(Point2::ORIGIN, 4.0, 2.0, 0.0).unwrap();
        assert_pt(e.eval(0.0), 4.0, 0.0, 1e-12);
        assert_pt(e.eval(FRAC_PI_2), 0.0, 2.0, 1e-12);
        assert_vec(e.deriv(0.0), 0.0, 2.0, 1e-12);
        let rotated = Curve2::ellipse(Point2::ORIGIN, 4.0, 2.0, FRAC_PI_2).unwrap();
        assert_pt(rotated.eval(0.0), 0.0, 4.0, 1e-12);
        assert_pt(rotated.eval(FRAC_PI_2), -2.0, 0.0, 1e-12);
    }

    #[test]
    fn rejects_degenerate() {
        assert!(Curve2::circle(Point2::ORIGIN, 0.0).is_err());
        assert!(Curve2::line_from_points(Point2::ORIGIN, Point2::ORIGIN).is_err());
        assert!(Curve2::arc(Point2::ORIGIN, 1.0, 0.0, 0.0).is_err());
    }

    #[test]
    fn bulge_semicircle() {
        let arc = Arc2::from_bulge(Point2::new(0.0, 0.0), Point2::new(2.0, 0.0), 1.0).unwrap();
        assert!((arc.radius - 1.0).abs() < 1e-12);
        assert!((arc.center.x - 1.0).abs() < 1e-12);
        assert!(arc.center.y.abs() < 1e-12);
        assert!((arc.sweep - PI).abs() < 1e-12);
        assert_pt(arc.eval(arc.start_angle), 0.0, 0.0, 1e-12);
        assert_pt(arc.eval(arc.start_angle + arc.sweep), 2.0, 0.0, 1e-12);
        let mid_t = arc.start_angle + 0.5 * arc.sweep;
        // Positive bulge is CCW: from (0,0) to (2,0) around (1,0) the arc
        // goes through (1, -1).
        assert_pt(arc.eval(mid_t), 1.0, -1.0, 1e-12);
    }

    #[test]
    fn bulge_quarter_circle() {
        let bulge = (std::f64::consts::FRAC_PI_8).tan();
        let arc = Arc2::from_bulge(Point2::new(1.0, 0.0), Point2::new(0.0, 1.0), bulge).unwrap();
        assert!((arc.radius - 1.0).abs() < 1e-12);
        assert!(arc.center.x.abs() < 1e-12 && arc.center.y.abs() < 1e-12);
        assert!((arc.sweep - FRAC_PI_2).abs() < 1e-12);
    }
}
