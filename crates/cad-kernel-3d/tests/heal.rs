//! Phase 7: per-entity tolerances, explicit `heal_body`, STEP import heal.

mod common;

use cad_geom_curves::{Frame, Point3, Vec3};
use cad_kernel_3d::ops::builder::{plane_frame_from_poly, ModelBuilder};
use cad_kernel_3d::provenance::{Cap, FeatureRole, Provenance};
use cad_kernel_3d::{
    clamp_model_tolerances, clamp_tolerance, export_step, geometry_check, heal_body, import_step,
    import_step_with_options, mass_properties, validate, HealOptions, MODEL_TOL_MM, SEW_TOL_MM,
    StepImportOptions,
};
use common::{assert_valid_solid, box_60_40_20};

fn feat_v(tag: &str, i: usize) -> Provenance {
    Provenance::Feature {
        feature_id: tag.into(),
        source: Some(format!("v{i}")),
        role: FeatureRole::ProfileVertex {
            profile_vertex_id: format!("{i}"),
        },
    }
}

fn feat_e(tag: &str, i: usize) -> Provenance {
    Provenance::Feature {
        feature_id: tag.into(),
        source: Some(format!("e{i}")),
        role: FeatureRole::ProfileEdge {
            profile_edge_id: format!("{i}"),
        },
    }
}

fn feat_f(tag: &str) -> Provenance {
    Provenance::Feature {
        feature_id: tag.into(),
        source: None,
        role: FeatureRole::Cap { which: Cap::Top },
    }
}

fn add_quad(b: &mut ModelBuilder, pts: [Point3; 4], outward: Vec3, tag: &str) {
    let verts: Vec<_> = pts
        .iter()
        .enumerate()
        .map(|(i, p)| b.add_vertex(*p, feat_v(tag, i)))
        .collect();
    let frame = plane_frame_from_poly(pts[0], outward, pts[1] - pts[0]).expect("frame");
    b.add_polygon_face(&verts, frame, feat_f(tag), |i| feat_e(tag, i))
        .expect("quad");
}

/// Six unique-vertex faces of a 60×40×20 box. `gap` shifts the +X face.
fn unshared_box(gap: f64) -> cad_kernel_3d::Model {
    let w = 60.0;
    let d = 40.0;
    let h = 20.0;
    let mut b = ModelBuilder::new();
    // bottom, outward −Z
    add_quad(
        &mut b,
        [
            Point3::new(0.0, 0.0, 0.0),
            Point3::new(0.0, d, 0.0),
            Point3::new(w, d, 0.0),
            Point3::new(w, 0.0, 0.0),
        ],
        -Vec3::Z,
        "bottom",
    );
    // top, outward +Z
    add_quad(
        &mut b,
        [
            Point3::new(0.0, 0.0, h),
            Point3::new(w, 0.0, h),
            Point3::new(w, d, h),
            Point3::new(0.0, d, h),
        ],
        Vec3::Z,
        "top",
    );
    // front y=0, outward −Y
    add_quad(
        &mut b,
        [
            Point3::new(0.0, 0.0, 0.0),
            Point3::new(w, 0.0, 0.0),
            Point3::new(w, 0.0, h),
            Point3::new(0.0, 0.0, h),
        ],
        -Vec3::Y,
        "front",
    );
    // back y=d, outward +Y
    add_quad(
        &mut b,
        [
            Point3::new(0.0, d, 0.0),
            Point3::new(0.0, d, h),
            Point3::new(w, d, h),
            Point3::new(w, d, 0.0),
        ],
        Vec3::Y,
        "back",
    );
    // left x=0, outward −X
    add_quad(
        &mut b,
        [
            Point3::new(0.0, 0.0, 0.0),
            Point3::new(0.0, 0.0, h),
            Point3::new(0.0, d, h),
            Point3::new(0.0, d, 0.0),
        ],
        -Vec3::X,
        "left",
    );
    // right x=w+gap, outward +X
    let x = w + gap;
    add_quad(
        &mut b,
        [
            Point3::new(x, 0.0, 0.0),
            Point3::new(x, d, 0.0),
            Point3::new(x, d, h),
            Point3::new(x, 0.0, h),
        ],
        Vec3::X,
        "right",
    );
    b.finish_sheet().expect("sheet")
}

#[test]
fn clamp_tolerance_never_below_model() {
    assert_eq!(clamp_tolerance(1e-12), MODEL_TOL_MM);
    assert_eq!(clamp_tolerance(f64::NAN), MODEL_TOL_MM);
    assert_eq!(clamp_tolerance(-1.0), MODEL_TOL_MM);
    assert_eq!(clamp_tolerance(1e-3), 1e-3);
}

#[test]
fn validator_rejects_sub_model_tolerance() {
    let mut m = box_60_40_20();
    m.vertices[0].tolerance = 1e-12;
    let r = validate(&m);
    assert!(!r.ok);
    assert!(r.errors.iter().any(|e| e.code == "tolerance"));
    clamp_model_tolerances(&mut m);
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
}

#[test]
fn native_box_entity_tolerances_are_model() {
    let m = box_60_40_20();
    assert!(m.vertices.iter().all(|v| v.tolerance >= MODEL_TOL_MM));
    assert!(m.edges.iter().all(|e| e.tolerance >= MODEL_TOL_MM));
    assert!(m.faces.iter().all(|f| f.tolerance >= MODEL_TOL_MM));
    assert!(validate(&m).ok);
}

#[test]
fn heal_sews_unshared_box_into_solid() {
    let mut m = unshared_box(0.0);
    assert!(m.solids.is_empty());
    let chk = geometry_check(&m).unwrap();
    assert!(!chk.watertight);
    let (body, report) = heal_body(&mut m, HealOptions::default()).expect("heal");
    assert_eq!(body.0, 0);
    assert!(!report.vertices_merged.is_empty());
    assert!(!report.edges_sewn.is_empty());
    assert!(report.remaining_open_boundaries.is_empty(), "{report:?}");
    assert_valid_solid(&m, 48_000.0);
}

#[test]
fn heal_sews_small_geometric_gap() {
    let mut m = unshared_box(0.05);
    let opts = HealOptions {
        sew_tolerance: 0.1,
        ..HealOptions::default()
    };
    let (_, report) = heal_body(&mut m, opts).expect("heal");
    assert!(!report.vertices_merged.is_empty());
    assert!(!report.edges_sewn.is_empty());
    assert!(report.remaining_open_boundaries.is_empty(), "{report:?}");
    let chk = geometry_check(&m).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert!(chk.volume > 0.0);
}

#[test]
fn heal_does_not_sew_beyond_tolerance() {
    let mut m = unshared_box(1.0);
    let opts = HealOptions {
        sew_tolerance: SEW_TOL_MM,
        ..HealOptions::default()
    };
    let (_, report) = heal_body(&mut m, opts).expect("heal");
    assert!(!report.remaining_open_boundaries.is_empty());
    assert!(m.solids.is_empty() || !geometry_check(&m).unwrap().watertight);
}

#[test]
fn heal_fixes_inverted_orientation() {
    let mut m = box_60_40_20();
    for c in &mut m.coedges {
        std::mem::swap(&mut c.next, &mut c.prev);
        c.reversed = !c.reversed;
    }
    let vol = mass_properties(&m).unwrap().volume;
    assert!(vol < 0.0, "expected inverted volume, got {vol}");
    let (_, report) = heal_body(&mut m, HealOptions::default()).expect("heal");
    assert!(!report.orientations_flipped.is_empty());
    assert_valid_solid(&m, 48_000.0);
}

#[test]
fn heal_removes_sliver_face() {
    let mut b = ModelBuilder::new();
    add_quad(
        &mut b,
        [
            Point3::new(0.0, 0.0, 0.0),
            Point3::new(10.0, 0.0, 0.0),
            Point3::new(10.0, 10.0, 0.0),
            Point3::new(0.0, 10.0, 0.0),
        ],
        Vec3::Z,
        "big",
    );
    add_quad(
        &mut b,
        [
            Point3::new(20.0, 0.0, 0.0),
            Point3::new(20.0 + 1e-6, 0.0, 0.0),
            Point3::new(20.0, 1e-6, 0.0),
            Point3::new(20.0, 0.5e-6, 0.0),
        ],
        Vec3::Z,
        "sliver",
    );
    let mut m = b.finish_sheet().unwrap();
    assert_eq!(m.faces.len(), 2);
    let (_, report) = heal_body(&mut m, HealOptions::default()).expect("heal");
    assert!(!report.small_faces_removed.is_empty());
    assert_eq!(m.faces.len(), 1);
}

#[test]
fn heal_removes_degenerate_edge() {
    let mut b = ModelBuilder::new();
    let tag = "degen";
    let pts = [
        Point3::new(0.0, 0.0, 0.0),
        Point3::new(1e-9, 0.0, 0.0),
        Point3::new(10.0, 0.0, 0.0),
        Point3::new(10.0, 10.0, 0.0),
        Point3::new(0.0, 10.0, 0.0),
    ];
    let verts: Vec<_> = pts
        .iter()
        .enumerate()
        .map(|(i, p)| b.add_vertex(*p, feat_v(tag, i)))
        .collect();
    let frame = Frame::from_origin_xy(Point3::ORIGIN, Vec3::X, Vec3::Y).unwrap();
    b.add_polygon_face(&verts, frame, feat_f(tag), |i| feat_e(tag, i))
        .unwrap();
    let mut m = b.finish_sheet().unwrap();
    assert_eq!(m.edges.len(), 5);
    let (_, report) = heal_body(&mut m, HealOptions::default()).expect("heal");
    assert!(!report.degenerate_edges_removed.is_empty());
    assert!(m.edges.len() <= 4);
}

#[test]
fn heal_is_deterministic() {
    let src = unshared_box(0.02);
    let mut a = src.clone();
    let mut b = src;
    let opts = HealOptions {
        sew_tolerance: 0.1,
        ..HealOptions::default()
    };
    let (_, ra) = heal_body(&mut a, opts.clone()).unwrap();
    let (_, rb) = heal_body(&mut b, opts).unwrap();
    assert_eq!(ra, rb);
    assert_eq!(a.vertices.len(), b.vertices.len());
    assert_eq!(
        a.faces.iter().map(|f| f.stable_id.0.clone()).collect::<Vec<_>>(),
        b.faces.iter().map(|f| f.stable_id.0.clone()).collect::<Vec<_>>()
    );
}

#[test]
fn step_import_heal_false_preserves_open_sheet() {
    let sheet = unshared_box(0.0);
    let step = export_step(&sheet, Some("OpenBox")).unwrap();
    let imported = import_step(&step).unwrap();
    assert!(imported.model.solids.is_empty());
    assert!(!imported.warnings.iter().any(|w| w.code == "healed"));
}

#[test]
fn step_import_with_healing_closes_unshared_box() {
    let sheet = unshared_box(0.0);
    let step = export_step(&sheet, Some("OpenBox")).unwrap();
    let imported = import_step_with_options(
        &step,
        &StepImportOptions { heal: true },
    )
    .unwrap();
    let chk = geometry_check(&imported.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert!((chk.volume - 48_000.0).abs() < 1.0, "vol {}", chk.volume);
}

#[test]
fn heal_raises_merged_vertex_tolerance() {
    let mut m = unshared_box(0.05);
    m.vertices[0].tolerance = 2e-3;
    let opts = HealOptions {
        sew_tolerance: 0.1,
        ..HealOptions::default()
    };
    heal_body(&mut m, opts).unwrap();
    assert!(m.vertices.iter().all(|v| v.tolerance >= MODEL_TOL_MM));
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
}

#[test]
fn eval_heal_body_request() {
    use cad_kernel_3d::ops::{eval, Request};
    let model = unshared_box(0.0);
    let resp = eval(Request::HealBody(cad_kernel_3d::ops::HealBodyInput {
        model,
        options: None,
    }))
    .unwrap();
    let cad_kernel_3d::ops::Response::Heal(r) = resp else {
        panic!("expected heal response");
    };
    assert!(geometry_check(&r.model).unwrap().watertight);
}
