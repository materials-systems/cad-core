//! Closed curve profiles: loops of bounded curve segments on a plane.
//!
//! Phase 1 tessellates these to polygons for planar-face solids. The curve
//! profile itself stays the source of truth for later exact cylinders/circles.

use crate::curve2::Curve2;
use crate::error::CurveError;
use crate::frame::Frame;
use crate::tessellate::{tessellate_curve2, Polyline2};
use crate::vec2::Point2;

/// One bounded curve segment in a profile loop, with a stable id.
#[derive(Clone, Debug, PartialEq)]
pub struct ProfileSegment {
    pub id: String,
    pub curve: Curve2,
    /// Parameter range. `None` uses the curve's natural bounded domain
    /// (required for unbounded lines).
    pub range: Option<(f64, f64)>,
}

/// A closed loop of curve segments. Endpoints of consecutive segments must meet.
#[derive(Clone, Debug, PartialEq)]
pub struct ProfileLoop {
    pub segments: Vec<ProfileSegment>,
}

/// Planar profile: one outer loop and zero or more holes, all on `frame`.
#[derive(Clone, Debug, PartialEq)]
pub struct CurveProfile {
    pub frame: Frame,
    pub outer: ProfileLoop,
    pub holes: Vec<ProfileLoop>,
}

/// A closed circular loop (editor `CircleLoop`): one exact circle, not a polygon.
#[derive(Clone, Debug, PartialEq)]
pub struct CircleLoop {
    pub center: Point2,
    pub radius: f64,
    pub id: String,
}

impl CircleLoop {
    pub fn new(center: Point2, radius: f64, id: impl Into<String>) -> Result<Self, CurveError> {
        let _ = crate::curve2::Circle2::new(center, radius)?;
        Ok(Self {
            center,
            radius,
            id: id.into(),
        })
    }

    pub fn to_profile_loop(&self) -> Result<ProfileLoop, CurveError> {
        Ok(ProfileLoop {
            segments: vec![ProfileSegment {
                id: self.id.clone(),
                curve: Curve2::circle(self.center, self.radius)?,
                range: None,
            }],
        })
    }

    pub fn to_curve_profile(&self, frame: Frame) -> Result<CurveProfile, CurveError> {
        Ok(CurveProfile {
            frame,
            outer: self.to_profile_loop()?,
            holes: Vec::new(),
        })
    }
}

impl ProfileLoop {
    pub fn from_circle(loop_: &CircleLoop) -> Result<Self, CurveError> {
        loop_.to_profile_loop()
    }

    /// Closed loop from line/arc/bulge segments. `bulge == 0` is a straight
    /// chord; non-zero bulge is an exact circular arc (AutoCAD convention).
    pub fn from_bulge_polyline(
        vertices: &[(Point2, f64)],
        closed: bool,
        id_prefix: &str,
    ) -> Result<Self, CurveError> {
        if !closed {
            return Err(CurveError::Degenerate(
                "profile loop from bulge polyline must be closed",
            ));
        }
        if vertices.len() < 2 {
            return Err(CurveError::Degenerate(
                "bulge polyline needs at least 2 vertices",
            ));
        }
        let n = vertices.len();
        let mut segments = Vec::with_capacity(n);
        for i in 0..n {
            let (a, bulge) = vertices[i];
            let (b, _) = vertices[(i + 1) % n];
            let id = format!("{id_prefix}e{i}");
            if bulge.abs() <= 1e-15 {
                let curve = Curve2::line_from_points(a, b)?;
                let len = a.distance(b);
                segments.push(ProfileSegment {
                    id,
                    curve,
                    range: Some((0.0, len)),
                });
            } else {
                let arc = crate::curve2::Arc2::from_bulge(a, b, bulge)?;
                segments.push(ProfileSegment {
                    id,
                    curve: Curve2::Arc(arc),
                    range: None,
                });
            }
        }
        Ok(ProfileLoop { segments })
    }
}

/// One straight edge produced by tessellating a [`ProfileSegment`].
#[derive(Clone, Debug, PartialEq)]
pub struct TessEdge {
    pub start: Point2,
    pub end: Point2,
    pub source_id: String,
    /// Index of this chord within the source segment's tessellation.
    pub source_seg: u32,
}

/// Polygon derived from a [`CurveProfile`] at a recorded chord tolerance.
#[derive(Clone, Debug, PartialEq)]
pub struct TessellatedProfile {
    pub frame: Frame,
    pub outer: Vec<TessEdge>,
    pub holes: Vec<Vec<TessEdge>>,
    pub chord_tol_mm: f64,
}

impl TessellatedProfile {
    pub fn outer_points(&self) -> Vec<Point2> {
        self.outer.iter().map(|e| e.start).collect()
    }

    pub fn hole_points(&self) -> Vec<Vec<Point2>> {
        self.holes
            .iter()
            .map(|h| h.iter().map(|e| e.start).collect())
            .collect()
    }
}

impl CurveProfile {
    pub fn tessellate(&self, chord_tol: f64) -> Result<TessellatedProfile, CurveError> {
        let outer = tessellate_loop(&self.outer, chord_tol)?;
        let mut holes = Vec::with_capacity(self.holes.len());
        for h in &self.holes {
            holes.push(tessellate_loop(h, chord_tol)?);
        }
        Ok(TessellatedProfile {
            frame: self.frame,
            outer,
            holes,
            chord_tol_mm: chord_tol,
        })
    }
}

fn tessellate_loop(loop_: &ProfileLoop, chord_tol: f64) -> Result<Vec<TessEdge>, CurveError> {
    if loop_.segments.is_empty() {
        return Err(CurveError::Degenerate("profile loop has no segments"));
    }
    let mut edges = Vec::new();
    let nseg = loop_.segments.len();
    for (si, seg) in loop_.segments.iter().enumerate() {
        let poly = tessellate_curve2(&seg.curve, chord_tol, seg.range)?;
        let pts = closed_or_open_points(&poly);
        if pts.len() < 2 {
            return Err(CurveError::Degenerate(
                "segment tessellation produced too few points",
            ));
        }
        let n = if poly.closed {
            pts.len()
        } else {
            pts.len() - 1
        };
        // A single closed curve (circle/ellipse) uses all chords including last→first.
        let count = if poly.closed && nseg == 1 {
            pts.len()
        } else if poly.closed {
            // Closed curve as one of several segments is invalid; treat as open.
            pts.len() - 1
        } else {
            n
        };
        for i in 0..count {
            let a = pts[i];
            let b = pts[(i + 1) % pts.len()];
            edges.push(TessEdge {
                start: a,
                end: b,
                source_id: seg.id.clone(),
                source_seg: i as u32,
            });
        }
        if si + 1 < nseg {
            let next = tessellate_curve2(
                &loop_.segments[si + 1].curve,
                chord_tol,
                loop_.segments[si + 1].range,
            )?;
            let next_start = next.points[0];
            let this_end = edges.last().map(|e| e.end).unwrap_or(pts[pts.len() - 1]);
            if this_end.distance(next_start) > chord_tol {
                return Err(CurveError::Degenerate(
                    "profile segment endpoints do not meet",
                ));
            }
        }
    }
    if edges.len() < 3 {
        return Err(CurveError::Degenerate(
            "tessellated loop needs at least 3 edges",
        ));
    }
    let first = edges[0].start;
    let last = edges[edges.len() - 1].end;
    if first.distance(last) > chord_tol {
        return Err(CurveError::Degenerate("profile loop is not closed"));
    }
    Ok(edges)
}

fn closed_or_open_points(poly: &Polyline2) -> Vec<Point2> {
    poly.points.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::curve2::Curve2;
    use crate::vec2::Point2;
    use std::f64::consts::FRAC_PI_2;

    #[test]
    fn rectangle_of_lines_tessellates_to_four_edges() {
        let segs = [
            ((0.0, 0.0), (60.0, 0.0), "e0"),
            ((60.0, 0.0), (60.0, 40.0), "e1"),
            ((60.0, 40.0), (0.0, 40.0), "e2"),
            ((0.0, 40.0), (0.0, 0.0), "e3"),
        ];
        let mut segments = Vec::new();
        for (a, b, id) in segs {
            let pa = Point2::new(a.0, a.1);
            let pb = Point2::new(b.0, b.1);
            let curve = Curve2::line_from_points(pa, pb).unwrap();
            let len = pa.distance(pb);
            segments.push(ProfileSegment {
                id: id.into(),
                curve,
                range: Some((0.0, len)),
            });
        }
        let profile = CurveProfile {
            frame: Frame::world_xy(),
            outer: ProfileLoop { segments },
            holes: Vec::new(),
        };
        let tess = profile.tessellate(0.1).unwrap();
        assert_eq!(tess.outer.len(), 4);
        assert_eq!(tess.chord_tol_mm, 0.1);
        assert_eq!(tess.outer[0].source_id, "e0");
    }

    #[test]
    fn circle_loop_is_one_closed_segment() {
        let cl = CircleLoop::new(Point2::new(3.0, 4.0), 5.0, "c0").unwrap();
        let loop_ = cl.to_profile_loop().unwrap();
        assert_eq!(loop_.segments.len(), 1);
        assert!(matches!(loop_.segments[0].curve, Curve2::Circle(_)));
        assert_eq!(loop_.segments[0].id, "c0");
    }

    #[test]
    fn bulge_polyline_slot_has_two_arcs() {
        // Stadium: two lines and two semicircles (bulge = 1).
        let verts = [
            (Point2::new(0.0, 0.0), 0.0),
            (Point2::new(10.0, 0.0), 1.0),
            (Point2::new(10.0, 4.0), 0.0),
            (Point2::new(0.0, 4.0), 1.0),
        ];
        let loop_ = ProfileLoop::from_bulge_polyline(&verts, true, "").unwrap();
        assert_eq!(loop_.segments.len(), 4);
        assert!(matches!(loop_.segments[0].curve, Curve2::Line(_)));
        assert!(matches!(loop_.segments[1].curve, Curve2::Arc(_)));
        assert!(matches!(loop_.segments[2].curve, Curve2::Line(_)));
        assert!(matches!(loop_.segments[3].curve, Curve2::Arc(_)));
        let tess = CurveProfile {
            frame: Frame::world_xy(),
            outer: loop_,
            holes: Vec::new(),
        }
        .tessellate(0.05)
        .unwrap();
        assert!(tess.outer.len() >= 4);
    }

    #[test]
    fn circle_profile_records_chord_tolerance() {
        let curve = Curve2::circle(Point2::new(0.0, 0.0), 10.0).unwrap();
        let profile = CurveProfile {
            frame: Frame::world_xy(),
            outer: ProfileLoop {
                segments: vec![ProfileSegment {
                    id: "c0".into(),
                    curve,
                    range: None,
                }],
            },
            holes: Vec::new(),
        };
        let tess = profile.tessellate(0.05).unwrap();
        assert!(tess.outer.len() >= 8);
        assert!(tess.outer.iter().all(|e| e.source_id == "c0"));
        assert_eq!(tess.chord_tol_mm, 0.05);
    }

    #[test]
    fn quarter_arcs_and_lines_close() {
        let r = 5.0;
        let arc = Curve2::arc(Point2::ORIGIN, r, 0.0, FRAC_PI_2).unwrap();
        let top = Curve2::line_from_points(Point2::new(0.0, r), Point2::ORIGIN).unwrap();
        let bot = Curve2::line_from_points(Point2::ORIGIN, Point2::new(r, 0.0)).unwrap();
        let profile = CurveProfile {
            frame: Frame::world_xy(),
            outer: ProfileLoop {
                segments: vec![
                    ProfileSegment {
                        id: "arc".into(),
                        curve: arc,
                        range: None,
                    },
                    ProfileSegment {
                        id: "top".into(),
                        curve: top,
                        range: Some((0.0, r)),
                    },
                    ProfileSegment {
                        id: "bot".into(),
                        curve: bot,
                        range: Some((0.0, r)),
                    },
                ],
            },
            holes: Vec::new(),
        };
        let tess = profile.tessellate(0.02).unwrap();
        assert!(tess.outer.len() >= 3);
        assert_eq!(tess.outer.last().unwrap().source_id, "bot");
    }
}
