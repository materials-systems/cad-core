//! NURBS curves (2D and 3D) and surfaces: De Boor evaluation, derivatives,
//! knot insertion, degree elevation, and chord-tolerance tessellation.
//!
//! Algorithms follow the public Cox–de Boor / Boehm / Piegl–Tiller formulae
//! (The NURBS Book). Clean-room implementation; no third-party kernel code.

use crate::error::CurveError;
use crate::tessellate::{Polyline2, Polyline3};
use crate::vec2::{Point2, Vec2};
use crate::vec3::{Point3, Vec3};

const MIN_WEIGHT: f64 = 1e-15;

/// Open (clamped) knot vector of length `n_ctrl + degree + 1`.
pub fn clamped_knots(n_ctrl: usize, degree: usize) -> Result<Vec<f64>, CurveError> {
    if n_ctrl < degree + 1 {
        return Err(CurveError::Degenerate(
            "NURBS needs at least degree+1 control points",
        ));
    }
    let n_knots = n_ctrl + degree + 1;
    let mut u = vec![0.0; n_knots];
    let interior = n_ctrl - degree;
    for (i, slot) in u.iter_mut().enumerate() {
        if i <= degree {
            *slot = 0.0;
        } else if i >= n_ctrl {
            *slot = 1.0;
        } else {
            *slot = (i - degree) as f64 / interior as f64;
        }
    }
    Ok(u)
}

/// Validate a knot vector: non-decreasing, finite, length `n_ctrl + degree + 1`,
/// end multiplicities at most `degree + 1`.
pub fn validate_knots(degree: usize, n_ctrl: usize, knots: &[f64]) -> Result<(), CurveError> {
    if degree == 0 && n_ctrl < 2 {
        return Err(CurveError::Degenerate("degree-0 NURBS needs ≥2 points"));
    }
    if n_ctrl < degree + 1 {
        return Err(CurveError::Degenerate(
            "NURBS needs at least degree+1 control points",
        ));
    }
    if knots.len() != n_ctrl + degree + 1 {
        return Err(CurveError::InvalidParameter("knot vector length"));
    }
    if knots.iter().any(|k| !k.is_finite()) {
        return Err(CurveError::NonFinite("knot"));
    }
    for w in knots.windows(2) {
        if w[1] < w[0] - 1e-15 {
            return Err(CurveError::InvalidParameter("knots must be non-decreasing"));
        }
    }
    let start_mult = knots.iter().take_while(|k| (**k - knots[0]).abs() <= 1e-15).count();
    let end_mult = knots
        .iter()
        .rev()
        .take_while(|k| (**k - knots[knots.len() - 1]).abs() <= 1e-15)
        .count();
    if start_mult > degree + 1 || end_mult > degree + 1 {
        return Err(CurveError::InvalidParameter("knot multiplicity exceeds degree+1"));
    }
    Ok(())
}

/// Span index `i` such that `U[i] ≤ t < U[i+1]` (clamped to the domain).
pub fn find_span(degree: usize, knots: &[f64], t: f64) -> usize {
    let n = knots.len() - degree - 2; // last control-point index
    let t_max = knots[n + 1];
    let t_min = knots[degree];
    if t >= t_max - 1e-15 {
        return n;
    }
    if t <= t_min {
        return degree;
    }
    let mut low = degree;
    let mut high = n + 1;
    let mut mid = (low + high) / 2;
    while t < knots[mid] || t >= knots[mid + 1] {
        if t < knots[mid] {
            high = mid;
        } else {
            low = mid;
        }
        mid = (low + high) / 2;
    }
    mid
}

/// Cox–de Boor basis `N_{i-p,p} … N_{i,p}` at `t` (length `degree+1`).
pub fn basis_funs(span: usize, t: f64, degree: usize, knots: &[f64]) -> Vec<f64> {
    let mut n = vec![0.0; degree + 1];
    let mut left = vec![0.0; degree + 1];
    let mut right = vec![0.0; degree + 1];
    n[0] = 1.0;
    for j in 1..=degree {
        left[j] = t - knots[span + 1 - j];
        right[j] = knots[span + j] - t;
        let mut saved = 0.0;
        for r in 0..j {
            let den = right[r + 1] + left[j - r];
            let temp = if den.abs() < 1e-30 { 0.0 } else { n[r] / den };
            n[r] = saved + right[r + 1] * temp;
            saved = left[j - r] * temp;
        }
        n[j] = saved;
    }
    n
}

/// Basis function derivatives through order `n` (rows = order, cols = degree+1).
pub fn ders_basis_funs(
    span: usize,
    t: f64,
    degree: usize,
    n: usize,
    knots: &[f64],
) -> Vec<Vec<f64>> {
    let mut ndu = vec![vec![0.0; degree + 1]; degree + 1];
    let mut left = vec![0.0; degree + 1];
    let mut right = vec![0.0; degree + 1];
    ndu[0][0] = 1.0;
    for j in 1..=degree {
        left[j] = t - knots[span + 1 - j];
        right[j] = knots[span + j] - t;
        let mut saved = 0.0;
        for r in 0..j {
            ndu[j][r] = right[r + 1] + left[j - r];
            let den = ndu[j][r];
            let temp = if den.abs() < 1e-30 { 0.0 } else { ndu[r][j - 1] / den };
            ndu[r][j] = saved + right[r + 1] * temp;
            saved = left[j - r] * temp;
        }
        ndu[j][j] = saved;
    }
    let mut ders = vec![vec![0.0; degree + 1]; n + 1];
    for j in 0..=degree {
        ders[0][j] = ndu[j][degree];
    }
    let mut a = vec![vec![0.0; degree + 1]; 2];
    for r in 0..=degree {
        let mut s1 = 0;
        let mut s2 = 1;
        a[0][0] = 1.0;
        for k in 1..=n {
            if k > degree {
                break;
            }
            let mut d = 0.0;
            let rk = r as i32 - k as i32;
            let pk = degree as i32 - k as i32;
            if r >= k {
                a[s2][0] = if ndu[pk as usize + 1][rk as usize].abs() < 1e-30 {
                    0.0
                } else {
                    a[s1][0] / ndu[pk as usize + 1][rk as usize]
                };
                d = a[s2][0] * ndu[rk as usize][pk as usize];
            }
            let j1 = if rk >= -1 { 1 } else { (-rk) as usize };
            let j2 = if r as i32 - 1 <= pk {
                k - 1
            } else {
                degree - r
            };
            for j in j1..=j2 {
                let col = (rk + j as i32) as usize;
                let den = ndu[pk as usize + 1][col];
                a[s2][j] = if den.abs() < 1e-30 {
                    0.0
                } else {
                    (a[s1][j] - a[s1][j - 1]) / den
                };
                d += a[s2][j] * ndu[col][pk as usize];
            }
            if pk >= 0 && r <= pk as usize {
                a[s2][k] = if ndu[pk as usize + 1][r].abs() < 1e-30 {
                    0.0
                } else {
                    -a[s1][k - 1] / ndu[pk as usize + 1][r]
                };
                d += a[s2][k] * ndu[r][pk as usize];
            }
            ders[k][r] = d;
            std::mem::swap(&mut s1, &mut s2);
        }
    }
    let mut r = degree as f64;
    for k in 1..=n.min(degree) {
        for j in 0..=degree {
            ders[k][j] *= r;
        }
        if k < degree {
            r *= (degree - k) as f64;
        }
    }
    ders
}

fn de_boor<const D: usize>(degree: usize, knots: &[f64], ctrl: &[[f64; D]], t: f64) -> [f64; D] {
    let span = find_span(degree, knots, t);
    let mut d = vec![[0.0; D]; degree + 1];
    let i0 = span - degree;
    for j in 0..=degree {
        d[j] = ctrl[i0 + j];
    }
    for r in 1..=degree {
        for j in (r..=degree).rev() {
            let lo = knots[span - degree + j];
            let hi = knots[span + 1 + j - r];
            let den = hi - lo;
            let alpha = if den.abs() < 1e-30 { 0.0 } else { (t - lo) / den };
            let mut mix = [0.0; D];
            for k in 0..D {
                mix[k] = (1.0 - alpha) * d[j - 1][k] + alpha * d[j][k];
            }
            d[j] = mix;
        }
    }
    d[degree]
}

fn homog2(p: Point2, w: f64) -> [f64; 3] {
    [p.x * w, p.y * w, w]
}

fn homog3(p: Point3, w: f64) -> [f64; 4] {
    [p.x * w, p.y * w, p.z * w, w]
}

fn from_h2(h: [f64; 3]) -> Point2 {
    let w = if h[2].abs() < MIN_WEIGHT { 1.0 } else { h[2] };
    Point2::new(h[0] / w, h[1] / w)
}

fn from_h3(h: [f64; 4]) -> Point3 {
    let w = if h[3].abs() < MIN_WEIGHT { 1.0 } else { h[3] };
    Point3::new(h[0] / w, h[1] / w, h[2] / w)
}

fn clamp_param(knots: &[f64], degree: usize, t: f64) -> f64 {
    let a = knots[degree];
    let b = knots[knots.len() - degree - 1];
    if t < a {
        a
    } else if t > b {
        b
    } else {
        t
    }
}

fn unit_weights(n: usize) -> Vec<f64> {
    vec![1.0; n]
}

fn check_weights(n: usize, weights: &[f64]) -> Result<(), CurveError> {
    if weights.len() != n {
        return Err(CurveError::InvalidParameter("weight count"));
    }
    if weights.iter().any(|w| !w.is_finite() || *w <= 0.0) {
        return Err(CurveError::Degenerate("NURBS weights must be positive and finite"));
    }
    Ok(())
}

/// Planar NURBS curve (millimetres).
#[derive(Clone, Debug, PartialEq)]
pub struct NurbsCurve2 {
    pub degree: usize,
    pub knots: Vec<f64>,
    pub control_points: Vec<Point2>,
    pub weights: Vec<f64>,
}

impl NurbsCurve2 {
    pub fn new(
        degree: usize,
        knots: Vec<f64>,
        control_points: Vec<Point2>,
        weights: Option<Vec<f64>>,
    ) -> Result<Self, CurveError> {
        let n = control_points.len();
        if control_points.iter().any(|p| !p.is_finite()) {
            return Err(CurveError::NonFinite("control point"));
        }
        validate_knots(degree, n, &knots)?;
        let weights = weights.unwrap_or_else(|| unit_weights(n));
        check_weights(n, &weights)?;
        Ok(Self {
            degree,
            knots,
            control_points,
            weights,
        })
    }

    pub fn polyline(points: Vec<Point2>) -> Result<Self, CurveError> {
        if points.len() < 2 {
            return Err(CurveError::Degenerate("polyline needs ≥2 points"));
        }
        let n = points.len();
        let knots = clamped_knots(n, 1)?;
        Self::new(1, knots, points, None)
    }

    pub fn from_line(a: Point2, b: Point2) -> Result<Self, CurveError> {
        Self::polyline(vec![a, b])
    }

    /// Quadratic rational circle (9 CVs, four quadrants) centred at `center`.
    pub fn circle(center: Point2, radius: f64) -> Result<Self, CurveError> {
        if !radius.is_finite() || radius <= 0.0 {
            return Err(CurveError::Degenerate("circle radius must be positive"));
        }
        let w = std::f64::consts::FRAC_1_SQRT_2;
        let r = radius;
        let c = center;
        let pts = vec![
            Point2::new(c.x + r, c.y),
            Point2::new(c.x + r, c.y + r),
            Point2::new(c.x, c.y + r),
            Point2::new(c.x - r, c.y + r),
            Point2::new(c.x - r, c.y),
            Point2::new(c.x - r, c.y - r),
            Point2::new(c.x, c.y - r),
            Point2::new(c.x + r, c.y - r),
            Point2::new(c.x + r, c.y),
        ];
        let weights = vec![1.0, w, 1.0, w, 1.0, w, 1.0, w, 1.0];
        let knots = vec![0.0, 0.0, 0.0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1.0, 1.0, 1.0];
        Self::new(2, knots, pts, Some(weights))
    }

    pub fn param_range(&self) -> (f64, f64) {
        (
            self.knots[self.degree],
            self.knots[self.knots.len() - self.degree - 1],
        )
    }

    pub fn is_closed(&self) -> bool {
        let Some(b) = self.control_points.last() else {
            return false;
        };
        let a = self.control_points[0];
        a.distance(*b) <= 1e-9
    }

    pub fn is_rational(&self) -> bool {
        self.weights.iter().any(|w| (*w - 1.0).abs() > 1e-12)
    }

    fn hctrl(&self) -> Vec<[f64; 3]> {
        self.control_points
            .iter()
            .zip(self.weights.iter())
            .map(|(p, w)| homog2(*p, *w))
            .collect()
    }

    pub fn eval(&self, t: f64) -> Point2 {
        let t = clamp_param(&self.knots, self.degree, t);
        from_h2(de_boor(self.degree, &self.knots, &self.hctrl(), t))
    }

    /// `(C, C', C'')` at `t`.
    pub fn eval_ders(&self, t: f64) -> (Point2, Vec2, Vec2) {
        let t = clamp_param(&self.knots, self.degree, t);
        let span = find_span(self.degree, &self.knots, t);
        let ders = ders_basis_funs(span, t, self.degree, 2, &self.knots);
        let i0 = span - self.degree;
        let mut aders = [[0.0; 2]; 3];
        let mut wders = [0.0; 3];
        for k in 0..=2 {
            for j in 0..=self.degree {
                let idx = i0 + j;
                let w = self.weights[idx];
                let p = self.control_points[idx];
                let b = ders[k][j];
                aders[k][0] += b * w * p.x;
                aders[k][1] += b * w * p.y;
                wders[k] += b * w;
            }
        }
        let w = if wders[0].abs() < MIN_WEIGHT { 1.0 } else { wders[0] };
        let c = Point2::new(aders[0][0] / w, aders[0][1] / w);
        let c1 = Vec2::new(
            (aders[1][0] - wders[1] * c.x) / w,
            (aders[1][1] - wders[1] * c.y) / w,
        );
        let c2 = Vec2::new(
            (aders[2][0] - wders[2] * c.x - 2.0 * wders[1] * c1.x) / w,
            (aders[2][1] - wders[2] * c.y - 2.0 * wders[1] * c1.y) / w,
        );
        (c, c1, c2)
    }

    pub fn deriv(&self, t: f64) -> Vec2 {
        self.eval_ders(t).1
    }

    pub fn deriv2(&self, t: f64) -> Vec2 {
        self.eval_ders(t).2
    }

    pub fn tangent(&self, t: f64) -> Result<Vec2, CurveError> {
        self.deriv(t).normalized()
    }

    /// Unit plane normal (left of the tangent).
    pub fn normal(&self, t: f64) -> Result<Vec2, CurveError> {
        let tan = self.tangent(t)?;
        Ok(Vec2::new(-tan.y, tan.x))
    }

    /// Signed curvature κ = (x'y'' − y'x'') / |r'|^3.
    pub fn curvature(&self, t: f64) -> f64 {
        let (_, d1, d2) = self.eval_ders(t);
        let sp = d1.length();
        if sp < 1e-15 {
            return 0.0;
        }
        d1.cross(d2) / (sp * sp * sp)
    }

    pub fn tessellate(&self, chord_tol: f64) -> Result<Polyline2, CurveError> {
        tessellate_param_2(self, chord_tol)
    }

    pub fn insert_knot(&self, t: f64, times: usize) -> Result<Self, CurveError> {
        insert_knot_2(self, t, times)
    }

    pub fn raise_degree(&self, times: usize) -> Result<Self, CurveError> {
        let mut c = self.clone();
        for _ in 0..times {
            c = elevate_degree_2(&c)?;
        }
        Ok(c)
    }

    pub fn move_control_point(&self, index: usize, point: Point2) -> Result<Self, CurveError> {
        if index >= self.control_points.len() {
            return Err(CurveError::InvalidParameter("control point index"));
        }
        if !point.is_finite() {
            return Err(CurveError::NonFinite("control point"));
        }
        let mut c = self.clone();
        c.control_points[index] = point;
        Ok(c)
    }

    /// Chord-length cubic interpolation through `points` (open, clamped).
    pub fn interpolate(points: &[Point2]) -> Result<Self, CurveError> {
        interpolate_2(points)
    }

    pub fn to_3d(&self, z: f64) -> NurbsCurve3 {
        NurbsCurve3 {
            degree: self.degree,
            knots: self.knots.clone(),
            control_points: self
                .control_points
                .iter()
                .map(|p| Point3::new(p.x, p.y, z))
                .collect(),
            weights: self.weights.clone(),
        }
    }
}

/// Space NURBS curve (millimetres).
#[derive(Clone, Debug, PartialEq)]
pub struct NurbsCurve3 {
    pub degree: usize,
    pub knots: Vec<f64>,
    pub control_points: Vec<Point3>,
    pub weights: Vec<f64>,
}

impl NurbsCurve3 {
    pub fn new(
        degree: usize,
        knots: Vec<f64>,
        control_points: Vec<Point3>,
        weights: Option<Vec<f64>>,
    ) -> Result<Self, CurveError> {
        let n = control_points.len();
        if control_points.iter().any(|p| !p.is_finite()) {
            return Err(CurveError::NonFinite("control point"));
        }
        validate_knots(degree, n, &knots)?;
        let weights = weights.unwrap_or_else(|| unit_weights(n));
        check_weights(n, &weights)?;
        Ok(Self {
            degree,
            knots,
            control_points,
            weights,
        })
    }

    pub fn polyline(points: Vec<Point3>) -> Result<Self, CurveError> {
        if points.len() < 2 {
            return Err(CurveError::Degenerate("polyline needs ≥2 points"));
        }
        let n = points.len();
        Self::new(1, clamped_knots(n, 1)?, points, None)
    }

    pub fn from_line(a: Point3, b: Point3) -> Result<Self, CurveError> {
        Self::polyline(vec![a, b])
    }

    /// Quadratic rational unit-circle in `frame` XY, scaled by `radius`.
    pub fn circle(frame: crate::frame::Frame, radius: f64) -> Result<Self, CurveError> {
        let c2 = NurbsCurve2::circle(Point2::ORIGIN, radius)?;
        Ok(Self {
            degree: c2.degree,
            knots: c2.knots,
            control_points: c2
                .control_points
                .iter()
                .map(|p| frame.to_world(*p))
                .collect(),
            weights: c2.weights,
        })
    }

    pub fn param_range(&self) -> (f64, f64) {
        (
            self.knots[self.degree],
            self.knots[self.knots.len() - self.degree - 1],
        )
    }

    pub fn is_closed(&self) -> bool {
        let Some(b) = self.control_points.last() else {
            return false;
        };
        let a = self.control_points[0];
        a.distance(*b) <= 1e-9
    }

    pub fn is_rational(&self) -> bool {
        self.weights.iter().any(|w| (*w - 1.0).abs() > 1e-12)
    }

    fn hctrl(&self) -> Vec<[f64; 4]> {
        self.control_points
            .iter()
            .zip(self.weights.iter())
            .map(|(p, w)| homog3(*p, *w))
            .collect()
    }

    pub fn eval(&self, t: f64) -> Point3 {
        let t = clamp_param(&self.knots, self.degree, t);
        from_h3(de_boor(self.degree, &self.knots, &self.hctrl(), t))
    }

    pub fn eval_ders(&self, t: f64) -> (Point3, Vec3, Vec3) {
        let t = clamp_param(&self.knots, self.degree, t);
        let span = find_span(self.degree, &self.knots, t);
        let ders = ders_basis_funs(span, t, self.degree, 2, &self.knots);
        let i0 = span - self.degree;
        let mut aders = [[0.0; 3]; 3];
        let mut wders = [0.0; 3];
        for k in 0..=2 {
            for j in 0..=self.degree {
                let idx = i0 + j;
                let w = self.weights[idx];
                let p = self.control_points[idx];
                let b = ders[k][j];
                aders[k][0] += b * w * p.x;
                aders[k][1] += b * w * p.y;
                aders[k][2] += b * w * p.z;
                wders[k] += b * w;
            }
        }
        let w = if wders[0].abs() < MIN_WEIGHT { 1.0 } else { wders[0] };
        let c = Point3::new(aders[0][0] / w, aders[0][1] / w, aders[0][2] / w);
        let c1 = Vec3::new(
            (aders[1][0] - wders[1] * c.x) / w,
            (aders[1][1] - wders[1] * c.y) / w,
            (aders[1][2] - wders[1] * c.z) / w,
        );
        let c2 = Vec3::new(
            (aders[2][0] - wders[2] * c.x - 2.0 * wders[1] * c1.x) / w,
            (aders[2][1] - wders[2] * c.y - 2.0 * wders[1] * c1.y) / w,
            (aders[2][2] - wders[2] * c.z - 2.0 * wders[1] * c1.z) / w,
        );
        (c, c1, c2)
    }

    pub fn deriv(&self, t: f64) -> Vec3 {
        self.eval_ders(t).1
    }

    pub fn deriv2(&self, t: f64) -> Vec3 {
        self.eval_ders(t).2
    }

    pub fn tangent(&self, t: f64) -> Result<Vec3, CurveError> {
        self.deriv(t).normalized()
    }

    /// Principal unit normal of the Frenet frame (undefined on a straight line).
    pub fn normal(&self, t: f64) -> Result<Vec3, CurveError> {
        let d1 = self.deriv(t);
        let d2 = self.deriv2(t);
        let b = d1.cross(d2);
        let n = b.cross(d1);
        n.normalized()
    }

    /// κ = |r' × r''| / |r'|^3.
    pub fn curvature(&self, t: f64) -> f64 {
        let (_, d1, d2) = self.eval_ders(t);
        let sp = d1.length();
        if sp < 1e-15 {
            return 0.0;
        }
        d1.cross(d2).length() / (sp * sp * sp)
    }

    pub fn tessellate(&self, chord_tol: f64) -> Result<Polyline3, CurveError> {
        tessellate_param_3(self, chord_tol)
    }

    pub fn insert_knot(&self, t: f64, times: usize) -> Result<Self, CurveError> {
        insert_knot_3(self, t, times)
    }

    pub fn raise_degree(&self, times: usize) -> Result<Self, CurveError> {
        let mut c = self.clone();
        for _ in 0..times {
            c = elevate_degree_3(&c)?;
        }
        Ok(c)
    }

    pub fn move_control_point(&self, index: usize, point: Point3) -> Result<Self, CurveError> {
        if index >= self.control_points.len() {
            return Err(CurveError::InvalidParameter("control point index"));
        }
        if !point.is_finite() {
            return Err(CurveError::NonFinite("control point"));
        }
        let mut c = self.clone();
        c.control_points[index] = point;
        Ok(c)
    }

    pub fn interpolate(points: &[Point3]) -> Result<Self, CurveError> {
        interpolate_3(points)
    }

    pub fn transform_points<F: Fn(Point3) -> Point3>(&self, f: F) -> Self {
        Self {
            degree: self.degree,
            knots: self.knots.clone(),
            control_points: self.control_points.iter().copied().map(f).collect(),
            weights: self.weights.clone(),
        }
    }
}

/// Tensor-product NURBS surface. Control points are row-major: `ctrl[v][u]`
/// with `nu` columns (u) and `nv` rows (v).
#[derive(Clone, Debug, PartialEq)]
pub struct NurbsSurface {
    pub degree_u: usize,
    pub degree_v: usize,
    pub knots_u: Vec<f64>,
    pub knots_v: Vec<f64>,
    pub control_points: Vec<Vec<Point3>>,
    pub weights: Vec<Vec<f64>>,
}

impl NurbsSurface {
    pub fn new(
        degree_u: usize,
        degree_v: usize,
        knots_u: Vec<f64>,
        knots_v: Vec<f64>,
        control_points: Vec<Vec<Point3>>,
        weights: Option<Vec<Vec<f64>>>,
    ) -> Result<Self, CurveError> {
        let nv = control_points.len();
        if nv == 0 {
            return Err(CurveError::Degenerate("empty NURBS net"));
        }
        let nu = control_points[0].len();
        if control_points.iter().any(|row| row.len() != nu) {
            return Err(CurveError::InvalidParameter("ragged control net"));
        }
        if control_points.iter().any(|row| row.iter().any(|p| !p.is_finite())) {
            return Err(CurveError::NonFinite("control point"));
        }
        validate_knots(degree_u, nu, &knots_u)?;
        validate_knots(degree_v, nv, &knots_v)?;
        let weights = match weights {
            Some(w) => {
                if w.len() != nv || w.iter().any(|row| row.len() != nu) {
                    return Err(CurveError::InvalidParameter("weight net shape"));
                }
                if w.iter().any(|row| row.iter().any(|x| !x.is_finite() || *x <= 0.0)) {
                    return Err(CurveError::Degenerate(
                        "NURBS weights must be positive and finite",
                    ));
                }
                w
            }
            None => vec![vec![1.0; nu]; nv],
        };
        Ok(Self {
            degree_u,
            degree_v,
            knots_u,
            knots_v,
            control_points,
            weights,
        })
    }

    /// Bilinear (degree 1×1) patch from a 2×2 net.
    pub fn bilinear(p00: Point3, p10: Point3, p01: Point3, p11: Point3) -> Result<Self, CurveError> {
        Self::new(
            1,
            1,
            vec![0.0, 0.0, 1.0, 1.0],
            vec![0.0, 0.0, 1.0, 1.0],
            vec![vec![p00, p10], vec![p01, p11]],
            None,
        )
    }

    /// Ruled surface between two compatible curves (same degree, knots, CV count).
    pub fn ruled(a: &NurbsCurve3, b: &NurbsCurve3) -> Result<Self, CurveError> {
        let (a, b) = make_compatible(a, b)?;
        Self::new(
            a.degree,
            1,
            a.knots.clone(),
            vec![0.0, 0.0, 1.0, 1.0],
            vec![a.control_points.clone(), b.control_points.clone()],
            Some(vec![a.weights.clone(), b.weights.clone()]),
        )
    }

    /// Skin sections as a loft. `smooth` uses cubic (or less) in v; otherwise ruled (degree 1).
    pub fn loft(sections: &[NurbsCurve3], smooth: bool) -> Result<Self, CurveError> {
        if sections.len() < 2 {
            return Err(CurveError::Degenerate("loft needs ≥2 sections"));
        }
        let mut aligned = Vec::with_capacity(sections.len());
        let mut cur = sections[0].clone();
        aligned.push(cur.clone());
        for s in sections.iter().skip(1) {
            let (a, b) = make_compatible(&cur, s)?;
            if aligned.len() == 1 {
                aligned[0] = a;
            } else {
                aligned.push(a);
                aligned.remove(aligned.len() - 2);
            }
            cur = b;
            aligned.push(cur.clone());
        }
        // Re-compatible against the first so every row shares knots.
        let target = aligned[0].clone();
        for row in aligned.iter_mut().skip(1) {
            let (_, b) = make_compatible(&target, row)?;
            *row = b;
        }
        let nu = aligned[0].control_points.len();
        let nv = aligned.len();
        let degree_u = aligned[0].degree;
        let knots_u = aligned[0].knots.clone();
        let degree_v = if smooth {
            (nv - 1).min(3)
        } else {
            1
        };
        let knots_v = clamped_knots(nv, degree_v)?;
        let mut net = Vec::with_capacity(nv);
        let mut wnet = Vec::with_capacity(nv);
        for s in &aligned {
            net.push(s.control_points.clone());
            wnet.push(s.weights.clone());
        }
        let _ = nu;
        Self::new(degree_u, degree_v, knots_u, knots_v, net, Some(wnet))
    }

    pub fn nu(&self) -> usize {
        self.control_points[0].len()
    }

    pub fn nv(&self) -> usize {
        self.control_points.len()
    }

    pub fn domain_u(&self) -> (f64, f64) {
        (
            self.knots_u[self.degree_u],
            self.knots_u[self.knots_u.len() - self.degree_u - 1],
        )
    }

    pub fn domain_v(&self) -> (f64, f64) {
        (
            self.knots_v[self.degree_v],
            self.knots_v[self.knots_v.len() - self.degree_v - 1],
        )
    }

    pub fn is_rational(&self) -> bool {
        self.weights
            .iter()
            .any(|row| row.iter().any(|w| (*w - 1.0).abs() > 1e-12))
    }

    pub fn eval(&self, u: f64, v: f64) -> Point3 {
        self.eval_ders(u, v, 0).p
    }

    pub fn eval_ders(&self, u: f64, v: f64, order: usize) -> SurfaceDers {
        let u = clamp_param(&self.knots_u, self.degree_u, u);
        let v = clamp_param(&self.knots_v, self.degree_v, v);
        let su = find_span(self.degree_u, &self.knots_u, u);
        let sv = find_span(self.degree_v, &self.knots_v, v);
        let max_ord = order.min(2);
        let nu = ders_basis_funs(su, u, self.degree_u, max_ord, &self.knots_u);
        let nv = ders_basis_funs(sv, v, self.degree_v, max_ord, &self.knots_v);
        let i0 = su - self.degree_u;
        let j0 = sv - self.degree_v;
        let mut aders = [[[0.0; 3]; 3]; 3];
        let mut wders = [[0.0; 3]; 3];
        for k in 0..=max_ord {
            for l in 0..=max_ord {
                for j in 0..=self.degree_v {
                    for i in 0..=self.degree_u {
                        let b = nu[k][i] * nv[l][j];
                        let p = self.control_points[j0 + j][i0 + i];
                        let w = self.weights[j0 + j][i0 + i];
                        aders[k][l][0] += b * w * p.x;
                        aders[k][l][1] += b * w * p.y;
                        aders[k][l][2] += b * w * p.z;
                        wders[k][l] += b * w;
                    }
                }
            }
        }
        let w = if wders[0][0].abs() < MIN_WEIGHT {
            1.0
        } else {
            wders[0][0]
        };
        let p = Point3::new(aders[0][0][0] / w, aders[0][0][1] / w, aders[0][0][2] / w);
        let du = if max_ord >= 1 {
            Vec3::new(
                (aders[1][0][0] - wders[1][0] * p.x) / w,
                (aders[1][0][1] - wders[1][0] * p.y) / w,
                (aders[1][0][2] - wders[1][0] * p.z) / w,
            )
        } else {
            Vec3::ZERO
        };
        let dv = if max_ord >= 1 {
            Vec3::new(
                (aders[0][1][0] - wders[0][1] * p.x) / w,
                (aders[0][1][1] - wders[0][1] * p.y) / w,
                (aders[0][1][2] - wders[0][1] * p.z) / w,
            )
        } else {
            Vec3::ZERO
        };
        let duu = if max_ord >= 2 {
            Vec3::new(
                (aders[2][0][0] - wders[2][0] * p.x - 2.0 * wders[1][0] * du.x) / w,
                (aders[2][0][1] - wders[2][0] * p.y - 2.0 * wders[1][0] * du.y) / w,
                (aders[2][0][2] - wders[2][0] * p.z - 2.0 * wders[1][0] * du.z) / w,
            )
        } else {
            Vec3::ZERO
        };
        let dvv = if max_ord >= 2 {
            Vec3::new(
                (aders[0][2][0] - wders[0][2] * p.x - 2.0 * wders[0][1] * dv.x) / w,
                (aders[0][2][1] - wders[0][2] * p.y - 2.0 * wders[0][1] * dv.y) / w,
                (aders[0][2][2] - wders[0][2] * p.z - 2.0 * wders[0][1] * dv.z) / w,
            )
        } else {
            Vec3::ZERO
        };
        let duv = if max_ord >= 1 {
            Vec3::new(
                (aders[1][1][0] - wders[1][1] * p.x - wders[1][0] * dv.x - wders[0][1] * du.x) / w,
                (aders[1][1][1] - wders[1][1] * p.y - wders[1][0] * dv.y - wders[0][1] * du.y) / w,
                (aders[1][1][2] - wders[1][1] * p.z - wders[1][0] * dv.z - wders[0][1] * du.z) / w,
            )
        } else {
            Vec3::ZERO
        };
        SurfaceDers {
            p,
            du,
            dv,
            duu,
            duv,
            dvv,
        }
    }

    pub fn normal(&self, u: f64, v: f64) -> Vec3 {
        let d = self.eval_ders(u, v, 1);
        d.du
            .cross(d.dv)
            .normalized()
            .unwrap_or(Vec3::Z)
    }

    pub fn is_planar(&self, tol: f64) -> bool {
        let pts: Vec<Point3> = self
            .control_points
            .iter()
            .flat_map(|r| r.iter().copied())
            .collect();
        if pts.len() < 3 {
            return true;
        }
        for i in 1..pts.len() {
            for j in (i + 1)..pts.len() {
                let nrm = (pts[i] - pts[0]).cross(pts[j] - pts[0]);
                if nrm.length() > tol {
                    let nn = nrm.normalized().unwrap_or(Vec3::Z);
                    return pts.iter().all(|p| (*p - pts[0]).dot(nn).abs() <= tol);
                }
            }
        }
        true
    }

    pub fn iso_u(&self, u: f64) -> Result<NurbsCurve3, CurveError> {
        let u = clamp_param(&self.knots_u, self.degree_u, u);
        let mut pts = Vec::with_capacity(self.nv());
        let mut wts = Vec::with_capacity(self.nv());
        for j in 0..self.nv() {
            let row = NurbsCurve3::new(
                self.degree_u,
                self.knots_u.clone(),
                self.control_points[j].clone(),
                Some(self.weights[j].clone()),
            )?;
            pts.push(row.eval(u));
            // Approximate iso-curve as interpolated through samples if rational;
            // for the exact iso we evaluate CVs via basis in u.
            wts.push(1.0);
        }
        // Exact: CV_j = sum_i N_i(u) w_ij P_ij / sum_i N_i(u) w_ij
        let span = find_span(self.degree_u, &self.knots_u, u);
        let n = basis_funs(span, u, self.degree_u, &self.knots_u);
        let i0 = span - self.degree_u;
        pts.clear();
        wts.clear();
        for j in 0..self.nv() {
            let mut a = Vec3::ZERO;
            let mut w = 0.0;
            for i in 0..=self.degree_u {
                let ww = self.weights[j][i0 + i] * n[i];
                let p = self.control_points[j][i0 + i];
                a = a + (p - Point3::ORIGIN) * ww;
                w += ww;
            }
            let w = if w.abs() < MIN_WEIGHT { 1.0 } else { w };
            pts.push(Point3::ORIGIN + a / w);
            wts.push(1.0);
        }
        NurbsCurve3::new(self.degree_v, self.knots_v.clone(), pts, Some(wts))
    }

    pub fn iso_v(&self, v: f64) -> Result<NurbsCurve3, CurveError> {
        let v = clamp_param(&self.knots_v, self.degree_v, v);
        let span = find_span(self.degree_v, &self.knots_v, v);
        let n = basis_funs(span, v, self.degree_v, &self.knots_v);
        let j0 = span - self.degree_v;
        let mut pts = Vec::with_capacity(self.nu());
        let mut wts = Vec::with_capacity(self.nu());
        for i in 0..self.nu() {
            let mut a = Vec3::ZERO;
            let mut w = 0.0;
            for j in 0..=self.degree_v {
                let ww = self.weights[j0 + j][i] * n[j];
                let p = self.control_points[j0 + j][i];
                a = a + (p - Point3::ORIGIN) * ww;
                w += ww;
            }
            let w = if w.abs() < MIN_WEIGHT { 1.0 } else { w };
            pts.push(Point3::ORIGIN + a / w);
            wts.push(1.0);
        }
        NurbsCurve3::new(self.degree_u, self.knots_u.clone(), pts, Some(wts))
    }

    pub fn insert_knot_u(&self, t: f64, times: usize) -> Result<Self, CurveError> {
        let mut rows = Vec::with_capacity(self.nv());
        for j in 0..self.nv() {
            let c = NurbsCurve3::new(
                self.degree_u,
                self.knots_u.clone(),
                self.control_points[j].clone(),
                Some(self.weights[j].clone()),
            )?;
            rows.push(c.insert_knot(t, times)?);
        }
        Self::new(
            rows[0].degree,
            self.degree_v,
            rows[0].knots.clone(),
            self.knots_v.clone(),
            rows.iter().map(|r| r.control_points.clone()).collect(),
            Some(rows.iter().map(|r| r.weights.clone()).collect()),
        )
    }

    pub fn insert_knot_v(&self, t: f64, times: usize) -> Result<Self, CurveError> {
        let nu = self.nu();
        let mut cols = Vec::with_capacity(nu);
        for i in 0..nu {
            let pts: Vec<Point3> = self.control_points.iter().map(|row| row[i]).collect();
            let wts: Vec<f64> = self.weights.iter().map(|row| row[i]).collect();
            let c = NurbsCurve3::new(self.degree_v, self.knots_v.clone(), pts, Some(wts))?;
            cols.push(c.insert_knot(t, times)?);
        }
        let nv = cols[0].control_points.len();
        let mut net = vec![vec![Point3::ORIGIN; nu]; nv];
        let mut wnet = vec![vec![1.0; nu]; nv];
        for i in 0..nu {
            for j in 0..nv {
                net[j][i] = cols[i].control_points[j];
                wnet[j][i] = cols[i].weights[j];
            }
        }
        Self::new(
            self.degree_u,
            cols[0].degree,
            self.knots_u.clone(),
            cols[0].knots.clone(),
            net,
            Some(wnet),
        )
    }

    pub fn raise_degree_u(&self, times: usize) -> Result<Self, CurveError> {
        let mut rows = Vec::with_capacity(self.nv());
        for j in 0..self.nv() {
            let c = NurbsCurve3::new(
                self.degree_u,
                self.knots_u.clone(),
                self.control_points[j].clone(),
                Some(self.weights[j].clone()),
            )?;
            rows.push(c.raise_degree(times)?);
        }
        Self::new(
            rows[0].degree,
            self.degree_v,
            rows[0].knots.clone(),
            self.knots_v.clone(),
            rows.iter().map(|r| r.control_points.clone()).collect(),
            Some(rows.iter().map(|r| r.weights.clone()).collect()),
        )
    }

    pub fn raise_degree_v(&self, times: usize) -> Result<Self, CurveError> {
        let nu = self.nu();
        let mut cols = Vec::with_capacity(nu);
        for i in 0..nu {
            let pts: Vec<Point3> = self.control_points.iter().map(|row| row[i]).collect();
            let wts: Vec<f64> = self.weights.iter().map(|row| row[i]).collect();
            let c = NurbsCurve3::new(self.degree_v, self.knots_v.clone(), pts, Some(wts))?;
            cols.push(c.raise_degree(times)?);
        }
        let nv = cols[0].control_points.len();
        let mut net = vec![vec![Point3::ORIGIN; nu]; nv];
        let mut wnet = vec![vec![1.0; nu]; nv];
        for i in 0..nu {
            for j in 0..nv {
                net[j][i] = cols[i].control_points[j];
                wnet[j][i] = cols[i].weights[j];
            }
        }
        Self::new(
            self.degree_u,
            cols[0].degree,
            self.knots_u.clone(),
            cols[0].knots.clone(),
            net,
            Some(wnet),
        )
    }

    pub fn move_control_point(&self, i: usize, j: usize, p: Point3) -> Result<Self, CurveError> {
        if j >= self.nv() || i >= self.nu() {
            return Err(CurveError::InvalidParameter("control point index"));
        }
        if !p.is_finite() {
            return Err(CurveError::NonFinite("control point"));
        }
        let mut s = self.clone();
        s.control_points[j][i] = p;
        Ok(s)
    }

    /// Extend the u=0, u=1, v=0 or v=1 boundary by a parameter delta (clamped domain units).
    pub fn extend(&self, which: SurfaceBoundary, delta: f64) -> Result<Self, CurveError> {
        if !delta.is_finite() || delta <= 0.0 {
            return Err(CurveError::InvalidParameter("extend distance"));
        }
        match which {
            SurfaceBoundary::UMin => extend_umin(self, delta),
            SurfaceBoundary::UMax => extend_umax(self, delta),
            SurfaceBoundary::VMin => extend_vmin(self, delta),
            SurfaceBoundary::VMax => extend_vmax(self, delta),
        }
    }

    /// Adaptive tessellation of the full surface domain.
    pub fn tessellate(&self, chord_tol: f64, angle_tol: f64) -> Vec<[Point3; 3]> {
        tessellate_surface(self, chord_tol, angle_tol)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceBoundary {
    UMin,
    UMax,
    VMin,
    VMax,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SurfaceDers {
    pub p: Point3,
    pub du: Vec3,
    pub dv: Vec3,
    pub duu: Vec3,
    pub duv: Vec3,
    pub dvv: Vec3,
}

fn insert_knot_2(c: &NurbsCurve2, t: f64, times: usize) -> Result<NurbsCurve2, CurveError> {
    let (t0, t1) = c.param_range();
    if t < t0 - 1e-15 || t > t1 + 1e-15 {
        return Err(CurveError::InvalidParameter("knot outside domain"));
    }
    let mut h: Vec<[f64; 3]> = c.hctrl();
    let mut knots = c.knots.clone();
    let p = c.degree;
    let mut n = h.len() - 1;
    for _ in 0..times {
        let k = find_span(p, &knots, t);
        let mut q = vec![[0.0; 3]; n + 2];
        for i in 0..=k - p {
            q[i] = h[i];
        }
        for i in k..=n {
            q[i + 1] = h[i];
        }
        for i in (k - p + 1)..=k {
            let den = knots[i + p] - knots[i];
            let a = if den.abs() < 1e-30 { 0.0 } else { (t - knots[i]) / den };
            for d in 0..3 {
                q[i][d] = (1.0 - a) * h[i - 1][d] + a * h[i][d];
            }
        }
        knots.insert(k + 1, t);
        h = q;
        n += 1;
    }
    let mut pts = Vec::with_capacity(h.len());
    let mut wts = Vec::with_capacity(h.len());
    for hh in h {
        let w = if hh[2].abs() < MIN_WEIGHT { 1.0 } else { hh[2] };
        pts.push(Point2::new(hh[0] / w, hh[1] / w));
        wts.push(w);
    }
    NurbsCurve2::new(p, knots, pts, Some(wts))
}

fn insert_knot_3(c: &NurbsCurve3, t: f64, times: usize) -> Result<NurbsCurve3, CurveError> {
    let (t0, t1) = c.param_range();
    if t < t0 - 1e-15 || t > t1 + 1e-15 {
        return Err(CurveError::InvalidParameter("knot outside domain"));
    }
    let mut h: Vec<[f64; 4]> = c.hctrl();
    let mut knots = c.knots.clone();
    let p = c.degree;
    let mut n = h.len() - 1;
    for _ in 0..times {
        let k = find_span(p, &knots, t);
        let mut q = vec![[0.0; 4]; n + 2];
        for i in 0..=k - p {
            q[i] = h[i];
        }
        for i in k..=n {
            q[i + 1] = h[i];
        }
        for i in (k - p + 1)..=k {
            let den = knots[i + p] - knots[i];
            let a = if den.abs() < 1e-30 { 0.0 } else { (t - knots[i]) / den };
            for d in 0..4 {
                q[i][d] = (1.0 - a) * h[i - 1][d] + a * h[i][d];
            }
        }
        knots.insert(k + 1, t);
        h = q;
        n += 1;
    }
    let mut pts = Vec::with_capacity(h.len());
    let mut wts = Vec::with_capacity(h.len());
    for hh in h {
        let w = if hh[3].abs() < MIN_WEIGHT { 1.0 } else { hh[3] };
        pts.push(Point3::new(hh[0] / w, hh[1] / w, hh[2] / w));
        wts.push(w);
    }
    NurbsCurve3::new(p, knots, pts, Some(wts))
}

/// Elevate a Bézier (single span, clamped) by 1, then generalise via knot insertion
/// to Bézier form, elevate each, recombine by sharing endpoints.
fn elevate_degree_2(c: &NurbsCurve2) -> Result<NurbsCurve2, CurveError> {
    let bez = to_bezier_2(c)?;
    let mut elevated = Vec::new();
    for b in &bez {
        elevated.push(elevate_bezier_2(b)?);
    }
    from_bezier_2(&elevated)
}

fn elevate_degree_3(c: &NurbsCurve3) -> Result<NurbsCurve3, CurveError> {
    let bez = to_bezier_3(c)?;
    let mut elevated = Vec::new();
    for b in &bez {
        elevated.push(elevate_bezier_3(b)?);
    }
    from_bezier_3(&elevated)
}

fn unique_interior_knots(knots: &[f64], degree: usize) -> Vec<f64> {
    let t0 = knots[degree];
    let t1 = knots[knots.len() - degree - 1];
    let mut out = Vec::new();
    for &k in knots {
        if k <= t0 + 1e-15 || k >= t1 - 1e-15 {
            continue;
        }
        if out.last().map_or(true, |p: &f64| (k - *p).abs() > 1e-12) {
            out.push(k);
        }
    }
    out
}

fn multiplicity(knots: &[f64], t: f64) -> usize {
    knots.iter().filter(|k| (**k - t).abs() <= 1e-12).count()
}

fn to_bezier_2(c: &NurbsCurve2) -> Result<Vec<NurbsCurve2>, CurveError> {
    let p = c.degree;
    let mut cur = c.clone();
    for t in unique_interior_knots(&c.knots, p) {
        let m = multiplicity(&cur.knots, t);
        if m < p {
            cur = cur.insert_knot(t, p - m)?;
        }
    }
    // Split into spans of p+1 CVs.
    let n = cur.control_points.len();
    let n_spans = (n - 1) / p;
    let mut out = Vec::with_capacity(n_spans.max(1));
    if n_spans == 0 {
        out.push(cur);
        return Ok(out);
    }
    for s in 0..n_spans {
        let i0 = s * p;
        let pts = cur.control_points[i0..=i0 + p].to_vec();
        let wts = cur.weights[i0..=i0 + p].to_vec();
        let knots = clamped_knots(p + 1, p)?;
        out.push(NurbsCurve2::new(p, knots, pts, Some(wts))?);
    }
    Ok(out)
}

fn to_bezier_3(c: &NurbsCurve3) -> Result<Vec<NurbsCurve3>, CurveError> {
    let p = c.degree;
    let mut cur = c.clone();
    for t in unique_interior_knots(&c.knots, p) {
        let m = multiplicity(&cur.knots, t);
        if m < p {
            cur = cur.insert_knot(t, p - m)?;
        }
    }
    let n = cur.control_points.len();
    let n_spans = (n - 1) / p;
    let mut out = Vec::with_capacity(n_spans.max(1));
    if n_spans == 0 {
        out.push(cur);
        return Ok(out);
    }
    for s in 0..n_spans {
        let i0 = s * p;
        let pts = cur.control_points[i0..=i0 + p].to_vec();
        let wts = cur.weights[i0..=i0 + p].to_vec();
        let knots = clamped_knots(p + 1, p)?;
        out.push(NurbsCurve3::new(p, knots, pts, Some(wts))?);
    }
    Ok(out)
}

fn elevate_bezier_2(c: &NurbsCurve2) -> Result<NurbsCurve2, CurveError> {
    let p = c.degree;
    let hp: Vec<[f64; 3]> = c.hctrl();
    let mut hq = vec![[0.0; 3]; p + 2];
    hq[0] = hp[0];
    hq[p + 1] = hp[p];
    for i in 1..=p {
        let a = i as f64 / (p + 1) as f64;
        for d in 0..3 {
            hq[i][d] = a * hp[i - 1][d] + (1.0 - a) * hp[i][d];
        }
    }
    let mut pts = Vec::new();
    let mut wts = Vec::new();
    for h in hq {
        let w = if h[2].abs() < MIN_WEIGHT { 1.0 } else { h[2] };
        pts.push(Point2::new(h[0] / w, h[1] / w));
        wts.push(w);
    }
    NurbsCurve2::new(p + 1, clamped_knots(p + 2, p + 1)?, pts, Some(wts))
}

fn elevate_bezier_3(c: &NurbsCurve3) -> Result<NurbsCurve3, CurveError> {
    let p = c.degree;
    let hp: Vec<[f64; 4]> = c.hctrl();
    let mut hq = vec![[0.0; 4]; p + 2];
    hq[0] = hp[0];
    hq[p + 1] = hp[p];
    for i in 1..=p {
        let a = i as f64 / (p + 1) as f64;
        for d in 0..4 {
            hq[i][d] = a * hp[i - 1][d] + (1.0 - a) * hp[i][d];
        }
    }
    let mut pts = Vec::new();
    let mut wts = Vec::new();
    for h in hq {
        let w = if h[3].abs() < MIN_WEIGHT { 1.0 } else { h[3] };
        pts.push(Point3::new(h[0] / w, h[1] / w, h[2] / w));
        wts.push(w);
    }
    NurbsCurve3::new(p + 1, clamped_knots(p + 2, p + 1)?, pts, Some(wts))
}

fn from_bezier_2(segs: &[NurbsCurve2]) -> Result<NurbsCurve2, CurveError> {
    if segs.is_empty() {
        return Err(CurveError::Degenerate("no Bézier segments"));
    }
    if segs.len() == 1 {
        return Ok(segs[0].clone());
    }
    let p = segs[0].degree;
    let mut pts = segs[0].control_points.clone();
    let mut wts = segs[0].weights.clone();
    for s in segs.iter().skip(1) {
        pts.extend_from_slice(&s.control_points[1..]);
        wts.extend_from_slice(&s.weights[1..]);
    }
    let n = pts.len();
    let mut knots = vec![0.0; n + p + 1];
    for i in 0..=p {
        knots[i] = 0.0;
        knots[n + i] = 1.0;
    }
    let n_spans = segs.len();
    for s in 1..n_spans {
        let t = s as f64 / n_spans as f64;
        let k0 = p + 1 + (s - 1) * p;
        for j in 0..p {
            knots[k0 + j] = t;
        }
    }
    NurbsCurve2::new(p, knots, pts, Some(wts))
}

fn from_bezier_3(segs: &[NurbsCurve3]) -> Result<NurbsCurve3, CurveError> {
    if segs.is_empty() {
        return Err(CurveError::Degenerate("no Bézier segments"));
    }
    if segs.len() == 1 {
        return Ok(segs[0].clone());
    }
    let p = segs[0].degree;
    let mut pts = segs[0].control_points.clone();
    let mut wts = segs[0].weights.clone();
    for s in segs.iter().skip(1) {
        pts.extend_from_slice(&s.control_points[1..]);
        wts.extend_from_slice(&s.weights[1..]);
    }
    let n = pts.len();
    let mut knots = vec![0.0; n + p + 1];
    for i in 0..=p {
        knots[i] = 0.0;
        knots[n + i] = 1.0;
    }
    let n_spans = segs.len();
    for s in 1..n_spans {
        let t = s as f64 / n_spans as f64;
        let k0 = p + 1 + (s - 1) * p;
        for j in 0..p {
            knots[k0 + j] = t;
        }
    }
    NurbsCurve3::new(p, knots, pts, Some(wts))
}

/// Make two curves share degree and knot vector (raise + insert).
pub fn make_compatible(a: &NurbsCurve3, b: &NurbsCurve3) -> Result<(NurbsCurve3, NurbsCurve3), CurveError> {
    let mut a = a.clone();
    let mut b = b.clone();
    if a.control_points.len() != b.control_points.len() {
        // Re-sample the shorter/longer onto a common interpolation of max count.
        let n = a.control_points.len().max(b.control_points.len());
        a = resample_curve(&a, n)?;
        b = resample_curve(&b, n)?;
    }
    let deg = a.degree.max(b.degree);
    if a.degree < deg {
        a = a.raise_degree(deg - a.degree)?;
    }
    if b.degree < deg {
        b = b.raise_degree(deg - b.degree)?;
    }
    // Merge unique knots.
    let mut knots: Vec<f64> = a.knots.iter().chain(b.knots.iter()).copied().collect();
    knots.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    knots.dedup_by(|x, y| (*x - *y).abs() <= 1e-12);
    for t in knots {
        let (t0, t1) = a.param_range();
        if t <= t0 + 1e-12 || t >= t1 - 1e-12 {
            continue;
        }
        let ma = multiplicity(&a.knots, t);
        let mb = multiplicity(&b.knots, t);
        let m = ma.max(mb);
        if ma < m {
            a = a.insert_knot(t, m - ma)?;
        }
        if mb < m {
            b = b.insert_knot(t, m - mb)?;
        }
    }
    Ok((a, b))
}

fn resample_curve(c: &NurbsCurve3, n: usize) -> Result<NurbsCurve3, CurveError> {
    if n < 2 {
        return Err(CurveError::Degenerate("resample needs ≥2 points"));
    }
    let (t0, t1) = c.param_range();
    let mut pts = Vec::with_capacity(n);
    for i in 0..n {
        let u = i as f64 / (n - 1) as f64;
        pts.push(c.eval(t0 + (t1 - t0) * u));
    }
    if c.degree <= 1 {
        NurbsCurve3::polyline(pts)
    } else {
        NurbsCurve3::interpolate(&pts)
    }
}

fn interpolate_2(points: &[Point2]) -> Result<NurbsCurve2, CurveError> {
    let pts3: Vec<Point3> = points.iter().map(|p| Point3::new(p.x, p.y, 0.0)).collect();
    let c = interpolate_3(&pts3)?;
    NurbsCurve2::new(
        c.degree,
        c.knots,
        c.control_points
            .iter()
            .map(|p| Point2::new(p.x, p.y))
            .collect(),
        Some(c.weights),
    )
}

/// Global cubic (or lower) interpolation with chord-length parameters, clamped.
fn interpolate_3(points: &[Point3]) -> Result<NurbsCurve3, CurveError> {
    let m = points.len();
    if m < 2 {
        return Err(CurveError::Degenerate("interpolation needs ≥2 points"));
    }
    if points.iter().any(|p| !p.is_finite()) {
        return Err(CurveError::NonFinite("interpolation point"));
    }
    if m == 2 {
        return NurbsCurve3::polyline(points.to_vec());
    }
    let degree = if m == 3 { 2 } else { 3 };
    let mut u = vec![0.0; m];
    let mut total = 0.0;
    for i in 1..m {
        total += points[i].distance(points[i - 1]);
        u[i] = total;
    }
    if total < 1e-15 {
        return Err(CurveError::Degenerate("interpolation points coincide"));
    }
    for ui in u.iter_mut() {
        *ui /= total;
    }
    let n = m; // one CV per point
    let mut knots = vec![0.0; n + degree + 1];
    for i in 0..=degree {
        knots[i] = 0.0;
        knots[n + i] = 1.0;
    }
    if degree == 2 {
        for i in 1..n - degree {
            knots[degree + i] = u[i];
        }
    } else {
        // Averaging (Piegl A9.1)
        for j in 1..n - degree {
            let mut s = 0.0;
            for i in j..j + degree {
                s += u[i];
            }
            knots[degree + j] = s / degree as f64;
        }
    }
    // Solve N · P = Q (n × n).
    let mut mat = vec![vec![0.0; n]; n];
    for i in 0..n {
        let span = find_span(degree, &knots, u[i]);
        let bf = basis_funs(span, u[i], degree, &knots);
        let i0 = span - degree;
        for j in 0..=degree {
            mat[i][i0 + j] = bf[j];
        }
    }
    let mut rhsx: Vec<f64> = points.iter().map(|p| p.x).collect();
    let mut rhsy: Vec<f64> = points.iter().map(|p| p.y).collect();
    let mut rhsz: Vec<f64> = points.iter().map(|p| p.z).collect();
    solve_linear(&mut mat.clone(), &mut rhsx)?;
    solve_linear(&mut mat.clone(), &mut rhsy)?;
    solve_linear(&mut mat, &mut rhsz)?;
    let ctrl: Vec<Point3> = (0..n)
        .map(|i| Point3::new(rhsx[i], rhsy[i], rhsz[i]))
        .collect();
    NurbsCurve3::new(degree, knots, ctrl, None)
}

fn solve_linear(a: &mut [Vec<f64>], b: &mut [f64]) -> Result<(), CurveError> {
    let n = b.len();
    for k in 0..n {
        let mut piv = k;
        let mut best = a[k][k].abs();
        for i in (k + 1)..n {
            let v = a[i][k].abs();
            if v > best {
                best = v;
                piv = i;
            }
        }
        if best < 1e-18 {
            return Err(CurveError::Degenerate("singular interpolation system"));
        }
        a.swap(k, piv);
        b.swap(k, piv);
        let akk = a[k][k];
        for j in k..n {
            a[k][j] /= akk;
        }
        b[k] /= akk;
        for i in 0..n {
            if i == k {
                continue;
            }
            let f = a[i][k];
            for j in k..n {
                a[i][j] -= f * a[k][j];
            }
            b[i] -= f * b[k];
        }
    }
    Ok(())
}

fn extend_umax(s: &NurbsSurface, delta: f64) -> Result<NurbsSurface, CurveError> {
    // Add a column of CVs extrapolated along u at u=1.
    let (u0, u1) = s.domain_u();
    let mut net = s.control_points.clone();
    let mut wnet = s.weights.clone();
    let nu = s.nu();
    for j in 0..s.nv() {
        let p_last = net[j][nu - 1];
        let p_prev = net[j][nu.saturating_sub(2)];
        let dir = p_last - p_prev;
        let len = dir.length().max(1e-9);
        // Parameter delta mapped to a fraction of the current domain.
        let scale = delta / (u1 - u0).max(1e-9);
        net[j].push(p_last + dir * scale.max(0.1) * (len.max(1.0) / len));
        let w_last = wnet[j][nu - 1];
        wnet[j].push(w_last);
    }
    let mut knots = s.knots_u.clone();
    let last = *knots
        .last()
        .ok_or(CurveError::Degenerate("empty knot vector"))?;
    knots.push(last + delta.max(1e-6));
    // Rebuild as clamped of the same degree with extra CV.
    let nu2 = net[0].len();
    let knots_u = clamped_knots(nu2, s.degree_u)?;
    NurbsSurface::new(
        s.degree_u,
        s.degree_v,
        knots_u,
        s.knots_v.clone(),
        net,
        Some(wnet),
    )
}

fn extend_umin(s: &NurbsSurface, delta: f64) -> Result<NurbsSurface, CurveError> {
    let mut net = s.control_points.clone();
    let mut wnet = s.weights.clone();
    for j in 0..s.nv() {
        let p0 = net[j][0];
        let p1 = net[j][1.min(net[j].len() - 1)];
        let dir = p0 - p1;
        let len = dir.length().max(1e-9);
        net[j].insert(0, p0 + dir * (delta.max(0.1) / len) * len.max(1.0));
        let w0 = wnet[j][0];
        wnet[j].insert(0, w0);
    }
    let nu2 = net[0].len();
    NurbsSurface::new(
        s.degree_u,
        s.degree_v,
        clamped_knots(nu2, s.degree_u)?,
        s.knots_v.clone(),
        net,
        Some(wnet),
    )
}

fn extend_vmax(s: &NurbsSurface, delta: f64) -> Result<NurbsSurface, CurveError> {
    let nv = s.nv();
    let nu = s.nu();
    let mut new_row = Vec::with_capacity(nu);
    let mut new_w = Vec::with_capacity(nu);
    for i in 0..nu {
        let p_last = s.control_points[nv - 1][i];
        let p_prev = s.control_points[nv.saturating_sub(2)][i];
        let dir = p_last - p_prev;
        let len = dir.length().max(1e-9);
        new_row.push(p_last + dir * (delta.max(0.1) / len) * len.max(1.0));
        new_w.push(s.weights[nv - 1][i]);
    }
    let mut net = s.control_points.clone();
    let mut wnet = s.weights.clone();
    net.push(new_row);
    wnet.push(new_w);
    NurbsSurface::new(
        s.degree_u,
        s.degree_v,
        s.knots_u.clone(),
        clamped_knots(nv + 1, s.degree_v)?,
        net,
        Some(wnet),
    )
}

fn extend_vmin(s: &NurbsSurface, delta: f64) -> Result<NurbsSurface, CurveError> {
    let nu = s.nu();
    let mut new_row = Vec::with_capacity(nu);
    let mut new_w = Vec::with_capacity(nu);
    for i in 0..nu {
        let p0 = s.control_points[0][i];
        let p1 = s.control_points[1.min(s.nv() - 1)][i];
        let dir = p0 - p1;
        let len = dir.length().max(1e-9);
        new_row.push(p0 + dir * (delta.max(0.1) / len) * len.max(1.0));
        new_w.push(s.weights[0][i]);
    }
    let mut net = s.control_points.clone();
    let mut wnet = s.weights.clone();
    net.insert(0, new_row);
    wnet.insert(0, new_w);
    NurbsSurface::new(
        s.degree_u,
        s.degree_v,
        s.knots_u.clone(),
        clamped_knots(s.nv() + 1, s.degree_v)?,
        net,
        Some(wnet),
    )
}

fn tessellate_surface(s: &NurbsSurface, chord_tol: f64, angle_tol: f64) -> Vec<[Point3; 3]> {
    let (u0, u1) = s.domain_u();
    let (v0, v1) = s.domain_v();
    let mut tris = Vec::new();
    rec_surf(s, u0, u1, v0, v1, chord_tol, angle_tol, 0, &mut tris);
    tris
}

#[allow(clippy::too_many_arguments)]
fn rec_surf(
    s: &NurbsSurface,
    u0: f64,
    u1: f64,
    v0: f64,
    v1: f64,
    chord_tol: f64,
    angle_tol: f64,
    depth: u32,
    out: &mut Vec<[Point3; 3]>,
) {
    let p00 = s.eval(u0, v0);
    let p10 = s.eval(u1, v0);
    let p01 = s.eval(u0, v1);
    let p11 = s.eval(u1, v1);
    let um = 0.5 * (u0 + u1);
    let vm = 0.5 * (v0 + v1);
    let pm = s.eval(um, vm);
    let diag = p00.midpoint(p11);
    let chord = pm.distance(diag);
    let n00 = s.normal(u0, v0);
    let n11 = s.normal(u1, v1);
    let ang = n00.dot(n11).clamp(-1.0, 1.0).acos();
    let split = (chord > chord_tol || ang > angle_tol) && depth < 8
        && (u1 - u0).abs() > 1e-9
        && (v1 - v0).abs() > 1e-9;
    if !split {
        out.push([p00, p10, p11]);
        out.push([p00, p11, p01]);
        return;
    }
    rec_surf(s, u0, um, v0, vm, chord_tol, angle_tol, depth + 1, out);
    rec_surf(s, um, u1, v0, vm, chord_tol, angle_tol, depth + 1, out);
    rec_surf(s, u0, um, vm, v1, chord_tol, angle_tol, depth + 1, out);
    rec_surf(s, um, u1, vm, v1, chord_tol, angle_tol, depth + 1, out);
}

/// G0/G1/G2 check between two curves at given parameters.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Continuity {
    pub g0: bool,
    pub g1: bool,
    pub g2: bool,
    pub position_err: f64,
    pub tangent_err: f64,
    pub curvature_err: f64,
}

pub fn curve_continuity(
    a: &NurbsCurve3,
    ta: f64,
    b: &NurbsCurve3,
    tb: f64,
    pos_tol: f64,
    ang_tol: f64,
    curv_tol: f64,
) -> Continuity {
    let (pa, da, dda) = a.eval_ders(ta);
    let (pb, db, ddb) = b.eval_ders(tb);
    let position_err = pa.distance(pb);
    let g0 = position_err <= pos_tol;
    let ta_n = da.normalized().unwrap_or(Vec3::X);
    let tb_n = db.normalized().unwrap_or(Vec3::X);
    let tangent_err = ta_n.cross(tb_n).length().asin().abs().min((ta_n.dot(tb_n) - 1.0).abs());
    // Compare unit tangents (same or opposite is G1 for a joint).
    let cos = ta_n.dot(tb_n).abs().clamp(0.0, 1.0);
    let ang = cos.acos();
    let g1 = g0 && ang <= ang_tol;
    let ka = {
        let sp = da.length();
        if sp < 1e-15 {
            0.0
        } else {
            da.cross(dda).length() / (sp * sp * sp)
        }
    };
    let kb = {
        let sp = db.length();
        if sp < 1e-15 {
            0.0
        } else {
            db.cross(ddb).length() / (sp * sp * sp)
        }
    };
    let curvature_err = (ka - kb).abs();
    let g2 = g1 && curvature_err <= curv_tol;
    let _ = tangent_err;
    Continuity {
        g0,
        g1,
        g2,
        position_err,
        tangent_err: ang,
        curvature_err,
    }
}

pub fn surface_continuity(
    a: &NurbsSurface,
    ua: f64,
    va: f64,
    b: &NurbsSurface,
    ub: f64,
    vb: f64,
    pos_tol: f64,
    ang_tol: f64,
    curv_tol: f64,
) -> Continuity {
    let da = a.eval_ders(ua, va, 2);
    let db = b.eval_ders(ub, vb, 2);
    let position_err = da.p.distance(db.p);
    let g0 = position_err <= pos_tol;
    let na = a.normal(ua, va);
    let nb = b.normal(ub, vb);
    let cos = na.dot(nb).abs().clamp(0.0, 1.0);
    let ang = cos.acos();
    let g1 = g0 && ang <= ang_tol;
    // Approximate G2 via normal curvature along du.
    let ka = {
        let sp = da.du.length();
        if sp < 1e-15 {
            0.0
        } else {
            da.du.cross(da.duu).length() / (sp * sp * sp)
        }
    };
    let kb = {
        let sp = db.du.length();
        if sp < 1e-15 {
            0.0
        } else {
            db.du.cross(db.duu).length() / (sp * sp * sp)
        }
    };
    let curvature_err = (ka - kb).abs();
    let g2 = g1 && curvature_err <= curv_tol;
    Continuity {
        g0,
        g1,
        g2,
        position_err,
        tangent_err: ang,
        curvature_err,
    }
}

/// Bilinear Coons patch from four boundary curves (u=0,u=1,v=0,v=1).
/// Curves `c_u0`, `c_u1` are v-curves (parameter v); `c_v0`, `c_v1` are u-curves.
pub fn coons_patch(
    c_v0: &NurbsCurve3,
    c_v1: &NurbsCurve3,
    c_u0: &NurbsCurve3,
    c_u1: &NurbsCurve3,
) -> Result<NurbsSurface, CurveError> {
    let (a, b) = make_compatible(c_v0, c_v1)?;
    let (c, d) = make_compatible(c_u0, c_u1)?;
    // Sample a regular net and interpolate as a loft of iso-u polylines.
    let nu = a.control_points.len().max(4);
    let nv = c.control_points.len().max(4);
    let (au0, au1) = a.param_range();
    let (cu0, cu1) = c.param_range();
    let p00 = a.eval(au0);
    let p10 = a.eval(au1);
    let p01 = b.eval(au0);
    let p11 = b.eval(au1);
    let mut net = vec![vec![Point3::ORIGIN; nu]; nv];
    for j in 0..nv {
        let v = j as f64 / (nv - 1) as f64;
        let tv = cu0 + (cu1 - cu0) * v;
        for i in 0..nu {
            let u = i as f64 / (nu - 1) as f64;
            let tu = au0 + (au1 - au0) * u;
            let from_u = {
                let p0 = a.eval(tu);
                let p1 = b.eval(tu);
                Point3::ORIGIN + (p0 - Point3::ORIGIN) * (1.0 - v) + (p1 - Point3::ORIGIN) * v
            };
            let from_v = {
                let q0 = c.eval(tv);
                let q1 = d.eval(tv);
                Point3::ORIGIN + (q0 - Point3::ORIGIN) * (1.0 - u) + (q1 - Point3::ORIGIN) * u
            };
            let corner = Point3::ORIGIN
                + (p00 - Point3::ORIGIN) * (1.0 - u) * (1.0 - v)
                + (p10 - Point3::ORIGIN) * u * (1.0 - v)
                + (p01 - Point3::ORIGIN) * (1.0 - u) * v
                + (p11 - Point3::ORIGIN) * u * v;
            net[j][i] = Point3::new(
                from_u.x + from_v.x - corner.x,
                from_u.y + from_v.y - corner.y,
                from_u.z + from_v.z - corner.z,
            );
        }
    }
    // Interpolate each row as a cubic, then loft.
    let mut rows = Vec::with_capacity(nv);
    for j in 0..nv {
        rows.push(NurbsCurve3::interpolate(&net[j])?);
    }
    NurbsSurface::loft(&rows, true)
}

fn tessellate_param_2(c: &NurbsCurve2, chord_tol: f64) -> Result<Polyline2, CurveError> {
    if !chord_tol.is_finite() || chord_tol <= 0.0 {
        return Err(CurveError::InvalidParameter(
            "chord tolerance must be positive and finite",
        ));
    }
    let (t0, t1) = c.param_range();
    let closed = c.is_closed();
    let p0 = c.eval(t0);
    let p1 = c.eval(t1);
    let mut out = vec![p0];
    if closed {
        let dt = t1 - t0;
        for k in 0..4 {
            let a = t0 + dt * (k as f64 / 4.0);
            let b = t0 + dt * ((k + 1) as f64 / 4.0);
            rec2(c, a, b, c.eval(a), c.eval(b), chord_tol, 0, &mut out);
        }
        if out.last().map(|p| p.distance(p0) <= chord_tol * 1e-6).unwrap_or(false) {
            out.pop();
        }
    } else {
        rec2(c, t0, t1, p0, p1, chord_tol, 0, &mut out);
    }
    if out.len() < 2 {
        return Err(CurveError::Degenerate("tessellation produced too few points"));
    }
    Ok(Polyline2 { points: out, closed })
}

fn tessellate_param_3(c: &NurbsCurve3, chord_tol: f64) -> Result<Polyline3, CurveError> {
    if !chord_tol.is_finite() || chord_tol <= 0.0 {
        return Err(CurveError::InvalidParameter(
            "chord tolerance must be positive and finite",
        ));
    }
    let (t0, t1) = c.param_range();
    let closed = c.is_closed();
    let p0 = c.eval(t0);
    let p1 = c.eval(t1);
    let mut out = vec![p0];
    if closed {
        let dt = t1 - t0;
        for k in 0..4 {
            let a = t0 + dt * (k as f64 / 4.0);
            let b = t0 + dt * ((k + 1) as f64 / 4.0);
            rec3(c, a, b, c.eval(a), c.eval(b), chord_tol, 0, &mut out);
        }
        if out.last().map(|p| p.distance(p0) <= chord_tol * 1e-6).unwrap_or(false) {
            out.pop();
        }
    } else {
        rec3(c, t0, t1, p0, p1, chord_tol, 0, &mut out);
    }
    if out.len() < 2 {
        return Err(CurveError::Degenerate("tessellation produced too few points"));
    }
    Ok(Polyline3 { points: out, closed })
}

#[allow(clippy::too_many_arguments)]
fn rec2(
    c: &NurbsCurve2,
    t0: f64,
    t1: f64,
    p0: Point2,
    p1: Point2,
    chord_tol: f64,
    depth: u32,
    out: &mut Vec<Point2>,
) {
    let tm = 0.5 * (t0 + t1);
    let pm = c.eval(tm);
    let good = pm.distance(p0.midpoint(p1)) <= chord_tol || (t1 - t0).abs() <= 1e-12 || depth >= 24;
    if good {
        out.push(p1);
        return;
    }
    rec2(c, t0, tm, p0, pm, chord_tol, depth + 1, out);
    rec2(c, tm, t1, pm, p1, chord_tol, depth + 1, out);
}

#[allow(clippy::too_many_arguments)]
fn rec3(
    c: &NurbsCurve3,
    t0: f64,
    t1: f64,
    p0: Point3,
    p1: Point3,
    chord_tol: f64,
    depth: u32,
    out: &mut Vec<Point3>,
) {
    let tm = 0.5 * (t0 + t1);
    let pm = c.eval(tm);
    let good = pm.distance(p0.midpoint(p1)) <= chord_tol || (t1 - t0).abs() <= 1e-12 || depth >= 24;
    if good {
        out.push(p1);
        return;
    }
    rec3(c, t0, tm, p0, pm, chord_tol, depth + 1, out);
    rec3(c, tm, t1, pm, p1, chord_tol, depth + 1, out);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame::Frame;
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
    fn degree1_line_eval() {
        let c = NurbsCurve3::from_line(Point3::ORIGIN, Point3::new(10.0, 0.0, 0.0)).unwrap();
        assert_p3(c.eval(0.0), 0.0, 0.0, 0.0, 1e-12);
        assert_p3(c.eval(1.0), 10.0, 0.0, 0.0, 1e-12);
        assert_p3(c.eval(0.5), 5.0, 0.0, 0.0, 1e-12);
        let d = c.deriv(0.5);
        assert!((d.x - 10.0).abs() < 1e-9);
        assert!(c.curvature(0.5).abs() < 1e-9);
    }

    #[test]
    fn quadratic_circle_eval() {
        let c = NurbsCurve2::circle(Point2::ORIGIN, 2.0).unwrap();
        let p0 = c.eval(0.0);
        assert!((p0.x - 2.0).abs() < 1e-9 && p0.y.abs() < 1e-9);
        let p1 = c.eval(0.25);
        assert!(p1.x.abs() < 1e-8 && (p1.y - 2.0).abs() < 1e-8);
        let p2 = c.eval(0.5);
        assert!((p2.x + 2.0).abs() < 1e-8 && p2.y.abs() < 1e-8);
        // Radius is constant.
        for i in 0..=32 {
            let t = i as f64 / 32.0;
            let p = c.eval(t);
            assert!((p.distance(Point2::ORIGIN) - 2.0).abs() < 1e-6, "t={t} r={}", p.distance(Point2::ORIGIN));
        }
        let k = c.curvature(0.0);
        assert!((k.abs() - 0.5).abs() < 1e-4, "κ={k}");
    }

    #[test]
    fn knot_insertion_preserves_shape() {
        let c = NurbsCurve3::interpolate(&[
            Point3::ORIGIN,
            Point3::new(1.0, 2.0, 0.0),
            Point3::new(3.0, 1.0, 0.0),
            Point3::new(4.0, 0.0, 1.0),
        ])
        .unwrap();
        let d = c.insert_knot(0.5, 1).unwrap();
        for i in 0..=20 {
            let t = i as f64 / 20.0;
            assert!(c.eval(t).distance(d.eval(t)) < 1e-8);
        }
    }

    #[test]
    fn raise_degree_preserves_shape() {
        let c = NurbsCurve2::polyline(vec![
            Point2::ORIGIN,
            Point2::new(1.0, 0.0),
            Point2::new(1.0, 1.0),
        ])
        .unwrap();
        let d = c.raise_degree(2).unwrap();
        assert_eq!(d.degree, 3);
        for i in 0..=16 {
            let t = i as f64 / 16.0;
            assert!(c.eval(t).distance(d.eval(t)) < 1e-8);
        }
    }

    #[test]
    fn bilinear_surface_corners() {
        let s = NurbsSurface::bilinear(
            Point3::ORIGIN,
            Point3::new(2.0, 0.0, 0.0),
            Point3::new(0.0, 3.0, 0.0),
            Point3::new(2.0, 3.0, 0.0),
        )
        .unwrap();
        assert_p3(s.eval(0.0, 0.0), 0.0, 0.0, 0.0, 1e-12);
        assert_p3(s.eval(1.0, 0.0), 2.0, 0.0, 0.0, 1e-12);
        assert_p3(s.eval(0.0, 1.0), 0.0, 3.0, 0.0, 1e-12);
        assert_p3(s.eval(1.0, 1.0), 2.0, 3.0, 0.0, 1e-12);
        assert!(s.is_planar(1e-9));
        let n = s.normal(0.5, 0.5);
        assert!((n.z.abs() - 1.0) < 1e-9);
    }

    #[test]
    fn ruled_loft_is_degree1_v() {
        let a = NurbsCurve3::from_line(Point3::ORIGIN, Point3::new(1.0, 0.0, 0.0)).unwrap();
        let b = NurbsCurve3::from_line(Point3::new(0.0, 0.0, 2.0), Point3::new(1.0, 0.0, 2.0)).unwrap();
        let s = NurbsSurface::ruled(&a, &b).unwrap();
        assert_eq!(s.degree_v, 1);
        assert_p3(s.eval(0.5, 0.5), 0.5, 0.0, 1.0, 1e-9);
    }

    #[test]
    fn space_circle_on_xy() {
        let c = NurbsCurve3::circle(Frame::world_xy(), 5.0).unwrap();
        for i in 0..=16 {
            let t = i as f64 / 16.0;
            let p = c.eval(t);
            assert!((p.distance(Point3::ORIGIN) - 5.0).abs() < 1e-6);
            assert!(p.z.abs() < 1e-9);
        }
        let tan = c.tangent(0.0).unwrap();
        assert!(tan.x.abs() < 1e-5 && (tan.y.abs() - 1.0) < 1e-4);
    }

    #[test]
    fn tessellate_circle_chord() {
        let c = NurbsCurve2::circle(Point2::ORIGIN, 10.0).unwrap();
        let poly = c.tessellate(0.05).unwrap();
        assert!(poly.points.len() >= 8);
        for p in &poly.points {
            assert!((p.distance(Point2::ORIGIN) - 10.0).abs() < 0.06);
        }
    }

    #[test]
    fn g0_g1_g2_line() {
        let a = NurbsCurve3::from_line(Point3::ORIGIN, Point3::new(1.0, 0.0, 0.0)).unwrap();
        let b = NurbsCurve3::from_line(Point3::new(1.0, 0.0, 0.0), Point3::new(2.0, 0.0, 0.0)).unwrap();
        let r = curve_continuity(&a, 1.0, &b, 0.0, 1e-9, 1e-6, 1e-6);
        assert!(r.g0 && r.g1 && r.g2);
    }

    #[test]
    fn move_cv_changes_eval() {
        let c = NurbsCurve3::from_line(Point3::ORIGIN, Point3::new(1.0, 0.0, 0.0)).unwrap();
        let d = c.move_control_point(1, Point3::new(1.0, 2.0, 0.0)).unwrap();
        assert!(c.eval(1.0).distance(d.eval(1.0)) > 1.0);
    }
}
