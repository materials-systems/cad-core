//! Imprint, cut, and split-body operations on the boolean pipeline.

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Frame, Point3, Vec3};

use crate::api::KernelError;
use crate::math::MODEL_TOL_MM;
use crate::ops::boolean::assemble::{assemble_pieces, BodySide};
use crate::ops::boolean::classify::{classify_point, SolidClass};
use crate::ops::boolean::intersect::{curve_to_face_cut, IsectCurve};
use crate::ops::boolean::solver::{split_model_pub, split_model_with_cuts};
use crate::ops::builder::ModelBuilder;
use crate::provenance::{Cap, FeatureRole, Provenance};
use crate::topo::{FaceId, Model};

use super::BooleanOptions;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ImprintInput {
    pub target: Model,
    #[serde(default)]
    pub tool: Option<Model>,
    /// Polyline in millimetres, imprinted onto faces it lies on.
    #[serde(default)]
    pub curve: Option<Vec<[f64; 3]>>,
    #[serde(default)]
    pub feature_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SplitBodyInput {
    pub model: Model,
    /// Plane origin.
    pub origin: [f64; 3],
    /// Plane normal.
    pub normal: [f64; 3],
    #[serde(default)]
    pub feature_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CutInput {
    pub model: Model,
    /// Plane origin (cut by plane).
    #[serde(default)]
    pub origin: Option<[f64; 3]>,
    #[serde(default)]
    pub normal: Option<[f64; 3]>,
    /// Keep the positive half-space (`n · (p - o) >= 0`) when cutting by a plane.
    #[serde(default = "default_keep_positive")]
    pub keep_positive: bool,
    /// Optional tool body (sheet or solid) used as the cutter.
    #[serde(default)]
    pub tool: Option<Model>,
    #[serde(default)]
    pub curve: Option<Vec<[f64; 3]>>,
    #[serde(default)]
    pub feature_id: Option<String>,
}

fn default_keep_positive() -> bool {
    true
}

fn opts_from_id(feature_id: Option<&String>) -> BooleanOptions {
    BooleanOptions {
        keep_tools: false,
        new_body: true,
        feature_id: feature_id.cloned().unwrap_or_else(|| "imprint".to_string()),
    }
}

pub fn imprint_from_input(input: &ImprintInput) -> Result<Model, KernelError> {
    let opts = opts_from_id(input.feature_id.as_ref());
    if let Some(tool) = &input.tool {
        imprint_body(&input.target, tool, &opts)
    } else if let Some(curve) = &input.curve {
        imprint_curve(&input.target, curve, &opts)
    } else {
        Err(KernelError::invalid_input("imprint requires tool or curve"))
    }
}

pub fn imprint_body(
    target: &Model,
    tool: &Model,
    opts: &BooleanOptions,
) -> Result<Model, KernelError> {
    let pieces = split_model_pub(target, tool, opts)?;
    if pieces.is_empty() {
        return Ok(target.clone());
    }
    let as_sheet = target.solids.is_empty();
    assemble_pieces(&pieces, as_sheet)
}

pub fn imprint_curve(
    target: &Model,
    curve: &[[f64; 3]],
    opts: &BooleanOptions,
) -> Result<Model, KernelError> {
    if curve.len() < 2 {
        return Err(KernelError::invalid_input("imprint curve needs ≥ 2 points"));
    }
    let pts: Vec<Point3> = curve
        .iter()
        .map(|p| Point3::new(p[0], p[1], p[2]))
        .collect();
    let isect = IsectCurve {
        points: pts.clone(),
        closed: match (pts.first(), pts.last()) {
            (Some(a), Some(b)) => a.distance(*b) <= MODEL_TOL_MM * 20.0,
            _ => false,
        },
        exact: None,
    };
    let mut cuts: Vec<Vec<crate::ops::boolean::intersect::FaceCut>> =
        vec![Vec::new(); target.faces.len()];
    for i in 0..target.faces.len() {
        if let Some(c) = curve_to_face_cut(target, FaceId(i as u32), &isect)? {
            cuts[i].push(c);
        }
    }
    let pieces = split_model_with_cuts(target, &cuts, BodySide::A, opts)?;
    assemble_pieces(&pieces, target.solids.is_empty())
}

pub fn split_body_from_input(input: &SplitBodyInput) -> Result<Model, KernelError> {
    let origin = Point3::new(input.origin[0], input.origin[1], input.origin[2]);
    let n = Vec3::new(input.normal[0], input.normal[1], input.normal[2]);
    split_by_plane(&input.model, origin, n, input.feature_id.as_deref())
}

pub fn cut_from_input(input: &CutInput) -> Result<Model, KernelError> {
    let opts = opts_from_id(input.feature_id.as_ref());
    if let Some(tool) = &input.tool {
        return split_body_with(&input.model, tool, &opts);
    }
    if let Some(curve) = &input.curve {
        return imprint_curve(&input.model, curve, &opts);
    }
    let origin = input
        .origin
        .map(|o| Point3::new(o[0], o[1], o[2]))
        .ok_or_else(|| KernelError::invalid_input("cut requires origin+normal, tool, or curve"))?;
    let n = input
        .normal
        .map(|n| Vec3::new(n[0], n[1], n[2]))
        .ok_or_else(|| KernelError::invalid_input("cut requires a plane normal"))?;
    keep_half_of_plane_split(
        &input.model,
        origin,
        n,
        input.keep_positive,
        input.feature_id.as_deref(),
    )
}

pub fn split_body_with(
    solid: &Model,
    tool: &Model,
    opts: &BooleanOptions,
) -> Result<Model, KernelError> {
    // Difference with a sheet-like cutter: keep all pieces of the solid after
    // splitting, assembled as a compound if they separate.
    let pieces = split_model_pub(solid, tool, opts)?;
    if pieces.is_empty() {
        return Ok(solid.clone());
    }
    assemble_pieces(&pieces, false)
}

pub fn split_by_plane(
    model: &Model,
    origin: Point3,
    normal: Vec3,
    feature_id: Option<&str>,
) -> Result<Model, KernelError> {
    let n = normal
        .normalized()
        .map_err(|_| KernelError::invalid_input("split plane normal is zero"))?;
    if let Some(r) = crate::ops::boolean::fast::split_aabb_by_plane(
        model,
        origin,
        n,
        feature_id.unwrap_or("split"),
    ) {
        return r;
    }
    let opts = BooleanOptions {
        keep_tools: false,
        new_body: true,
        feature_id: feature_id.unwrap_or("split").to_string(),
    };
    // Boolean difference against a huge slab on the negative side would drop
    // one half. Instead split faces along the plane and cap both halves.
    let (pos_all, neg_all) = split_pieces_by_plane(model, origin, n, &opts)?;
    let pa = if pos_all.is_empty() {
        None
    } else {
        Some(assemble_pieces(&pos_all, false)?)
    };
    let na = if neg_all.is_empty() {
        None
    } else {
        Some(assemble_pieces(&neg_all, false)?)
    };
    match (pa, na) {
        (Some(p), Some(n)) => crate::ops::builder::append_model(&p, &n),
        (Some(p), None) => Ok(p),
        (None, Some(n)) => Ok(n),
        (None, None) => Err(KernelError::boolean_failed("split body is empty")),
    }
}

fn split_pieces_by_plane(
    model: &Model,
    origin: Point3,
    n: Vec3,
    opts: &BooleanOptions,
) -> Result<
    (
        Vec<crate::ops::boolean::assemble::FacePiece>,
        Vec<crate::ops::boolean::assemble::FacePiece>,
    ),
    KernelError,
> {
    let sheet = infinite_sheet(origin, n, model)?;
    let pieces = split_model_pub(model, &sheet, opts)?;
    let mut pos = Vec::new();
    let mut neg = Vec::new();
    for p in pieces {
        let at = p.outer.first().map(|e| e.start).unwrap_or(origin);
        let s = (at - origin).dot(n);
        if s > MODEL_TOL_MM * 20.0 {
            pos.push(p);
        } else if s < -MODEL_TOL_MM * 20.0 {
            neg.push(p);
        }
        // |s| ≤ tol: the piece lies on the cut plane; the cap replaces it.
    }
    let cap_pieces = split_model_pub(&sheet, model, opts)?;
    let mut cap_kept = Vec::new();
    for p in cap_pieces {
        let at = p.outer.first().map(|e| e.start).unwrap_or(origin);
        if classify_point(model, at)? != SolidClass::Out {
            cap_kept.push(p);
        }
    }
    for c in &cap_kept {
        let mut cp = c.clone();
        cp.reversed = false;
        pos.push(cp.clone());
        cp.reversed = true;
        neg.push(cp);
    }
    Ok((pos, neg))
}

fn keep_half_of_plane_split(
    model: &Model,
    origin: Point3,
    normal: Vec3,
    keep_positive: bool,
    feature_id: Option<&str>,
) -> Result<Model, KernelError> {
    let n = normal
        .normalized()
        .map_err(|_| KernelError::invalid_input("cut plane normal is zero"))?;
    if let Some(r) = crate::ops::boolean::fast::clip_aabb_by_plane(
        model,
        origin,
        n,
        keep_positive,
        feature_id.unwrap_or("cut"),
    ) {
        return r;
    }
    let opts = BooleanOptions {
        keep_tools: false,
        new_body: true,
        feature_id: feature_id.unwrap_or("cut").to_string(),
    };
    let (pos, neg) = split_pieces_by_plane(model, origin, n, &opts)?;
    let kept = if keep_positive { pos } else { neg };
    if kept.is_empty() {
        return Err(KernelError::boolean_failed("cut result is empty"));
    }
    assemble_pieces(&kept, model.solids.is_empty())
}

fn infinite_sheet(origin: Point3, n: Vec3, model: &Model) -> Result<Model, KernelError> {
    let mass = crate::ops::mass::mass_properties(model)?;
    let diag = ((mass.bbox_max[0] - mass.bbox_min[0]).powi(2)
        + (mass.bbox_max[1] - mass.bbox_min[1]).powi(2)
        + (mass.bbox_max[2] - mass.bbox_min[2]).powi(2))
    .sqrt()
    .max(10.0);
    let s = diag * 2.0 + 10.0;
    let x = if n.cross(Vec3::X).length() > 0.2 {
        Vec3::X
    } else {
        Vec3::Y
    };
    let frame = Frame::from_origin_xy(origin, x, n.cross(x))
        .map_err(|e| KernelError::degenerate(e.to_string()))?;
    let pts = [
        frame.to_world(cad_geom_curves::Point2::new(-s, -s)),
        frame.to_world(cad_geom_curves::Point2::new(s, -s)),
        frame.to_world(cad_geom_curves::Point2::new(s, s)),
        frame.to_world(cad_geom_curves::Point2::new(-s, s)),
    ];
    let mut b = ModelBuilder::new();
    let prov_v = |i: usize| Provenance::Feature {
        feature_id: "cut-plane".into(),
        source: Some(format!("v{i}")),
        role: FeatureRole::ProfileVertex {
            profile_vertex_id: format!("v{i}"),
        },
    };
    let vs: Vec<_> = pts
        .iter()
        .enumerate()
        .map(|(i, p)| b.add_vertex(*p, prov_v(i)))
        .collect();
    let face_prov = Provenance::Feature {
        feature_id: "cut-plane".into(),
        source: None,
        role: FeatureRole::Cap { which: Cap::Top },
    };
    b.add_polygon_face(&vs, frame, face_prov, |i| Provenance::Feature {
        feature_id: "cut-plane".into(),
        source: Some(format!("e{i}")),
        role: FeatureRole::ProfileEdge {
            profile_edge_id: format!("e{i}"),
        },
    })?;
    b.finish_sheet()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::extrude::extrude;
    use crate::ops::mass::mass_properties;
    use crate::ops::poly2::BoolOp;
    use crate::ops::profile::{PolyLoop, PolyProfile};
    use crate::ops::{boolean_models, ExtrudeExtent};
    use crate::validate::validate;
    use cad_geom_curves::{Point2, Vec3};

    fn box_solid() -> crate::topo::Model {
        extrude(
            PolyProfile {
                frame: Frame::world_xy(),
                outer: PolyLoop::from_points(
                    vec![
                        Point2::new(0.0, 0.0),
                        Point2::new(60.0, 0.0),
                        Point2::new(60.0, 40.0),
                        Point2::new(0.0, 40.0),
                    ],
                    "",
                ),
                holes: Vec::new(),
            },
            ExtrudeExtent::Blind {
                depth: 20.0,
                offset: 0.0,
            },
            "box",
        )
        .unwrap()
    }

    fn xy_sheet() -> crate::topo::Model {
        infinite_sheet(Point3::new(30.0, 20.0, 10.0), Vec3::Z, &box_solid()).unwrap()
    }

    #[test]
    fn sheet_intersect_solid_is_a_sheet() {
        let solid = box_solid();
        let sheet = xy_sheet();
        let clip = boolean_models("intersect", &sheet, &solid).unwrap();
        assert!(clip.solids.is_empty(), "sheet ∩ solid must stay a sheet");
        assert!(
            !clip.sheets.is_empty()
                || clip
                    .bodies
                    .iter()
                    .any(|b| matches!(b.kind, crate::topo::BodyKind::Sheet))
        );
        let v = validate(&clip);
        assert!(v.ok, "{:?}", v.errors);
        let _ = BoolOp::Intersect;
    }

    #[test]
    fn sheet_union_imprints_the_solid() {
        let solid = box_solid();
        let sheet = xy_sheet();
        let u = boolean_models("union", &solid, &sheet).unwrap();
        let v = validate(&u);
        assert!(v.ok, "{:?}", v.errors);
        let vol = mass_properties(&u).unwrap().volume;
        assert!(
            (vol - 48_000.0).abs() < 1.0,
            "imprint union keeps solid volume, got {vol}"
        );
    }

    #[test]
    fn solid_cut_by_sheet_returns_pieces() {
        let solid = box_solid();
        let sheet = xy_sheet();
        let cut = boolean_models("difference", &solid, &sheet).unwrap();
        let v = validate(&cut);
        assert!(v.ok, "{:?}", v.errors);
        let vol = mass_properties(&cut).unwrap().volume;
        assert!(vol > 0.0);
    }
}
