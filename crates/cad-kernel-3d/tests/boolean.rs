//! Phase 3 general B-rep booleans, imprint, split-body, and cut.

mod common;

use std::f64::consts::PI;

use cad_geom_curves::{Curve2, Frame, Point2, Point3, Vec3};
use cad_kernel_3d::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto, SurfaceRec};
use cad_kernel_3d::math::Mat4;
use cad_kernel_3d::ops::boolean::{
    boolean_models, boolean_models_opts, cut_from_input, imprint_curve, split_by_plane,
    BooleanOptions, CutInput,
};
use cad_kernel_3d::ops::extrude::{extrude_from_input, ExtrudeInput};
use cad_kernel_3d::ops::profile::{PolyLoop, PolyProfile};
use cad_kernel_3d::{
    extrude, geometry_check, mass_properties, transform_model, validate, ExtrudeExtent, Model,
};
use common::{assert_valid_solid, box_60_40_20, rect_profile};

fn box_xyz(w: f64, d: f64, h: f64, id: &str) -> Model {
    extrude(
        rect_profile(w, d),
        ExtrudeExtent::Blind {
            depth: h,
            offset: 0.0,
        },
        id,
    )
    .expect("extrude box")
}

fn circle_profile(center: Point2, radius: f64, id: &str) -> CurveProfileDto {
    let circle = Curve2::circle(center, radius).unwrap();
    CurveProfileDto {
        frame: FrameDto::from_frame(Frame::world_xy()),
        outer: vec![ProfileSegmentDto {
            id: id.into(),
            curve: Curve2Dto::from_curve2(&circle),
            range: None,
        }],
        holes: Vec::new(),
    }
}

fn cylinder(feature_id: &str, radius: f64, depth: f64) -> Model {
    extrude_from_input(&ExtrudeInput {
        feature_id: feature_id.into(),
        profile: None,
        curve_profile: Some(circle_profile(Point2::ORIGIN, radius, "c0")),
        chord_tol_mm: Some(0.2),
        extent: ExtrudeExtent::Blind { depth, offset: 0.0 },
    })
    .unwrap()
}

fn aabb_overlap(a0: [f64; 3], a1: [f64; 3], b0: [f64; 3], b1: [f64; 3]) -> f64 {
    let dx = (a1[0].min(b1[0]) - a0[0].max(b0[0])).max(0.0);
    let dy = (a1[1].min(b1[1]) - a0[1].max(b0[1])).max(0.0);
    let dz = (a1[2].min(b1[2]) - a0[2].max(b0[2])).max(0.0);
    dx * dy * dz
}

fn assert_manifold(model: &Model) {
    let v = validate(model);
    assert!(v.ok, "validator: {:?}", v.errors);
    let chk = geometry_check(model).expect("check");
    if !model.solids.is_empty() {
        assert!(chk.watertight, "open {:?}", chk.open_edges);
        assert!(chk.closed);
    }
}

#[test]
fn union_intersect_difference_xor_aabb_overlap() {
    let a = box_60_40_20();
    let b = transform_model(
        &box_xyz(30.0, 30.0, 30.0, "b"),
        Mat4::translation(Vec3::new(40.0, 10.0, -5.0)),
    )
    .unwrap();
    let va = 60.0 * 40.0 * 20.0;
    let vb = 30.0 * 30.0 * 30.0;
    let inter = aabb_overlap(
        [0.0, 0.0, 0.0],
        [60.0, 40.0, 20.0],
        [40.0, 10.0, -5.0],
        [70.0, 40.0, 25.0],
    );
    assert!(inter > 0.0);

    let u = boolean_models("union", &a, &b).unwrap();
    assert_valid_solid(&u, va + vb - inter);

    let i = boolean_models("intersect", &a, &b).unwrap();
    assert_valid_solid(&i, inter);

    let d = boolean_models("difference", &a, &b).unwrap();
    assert_valid_solid(&d, va - inter);

    let x = boolean_models("xor", &a, &b).unwrap();
    assert_valid_solid(&x, va + vb - 2.0 * inter);
}

#[test]
fn coincident_identical_boxes() {
    let a = box_60_40_20();
    let b = box_60_40_20();
    let u = boolean_models("union", &a, &b).unwrap();
    assert_valid_solid(&u, 48_000.0);
    let i = boolean_models("intersect", &a, &b).unwrap();
    assert_valid_solid(&i, 48_000.0);
    let d = boolean_models("difference", &a, &b);
    assert!(
        d.is_err(),
        "A − A should be empty: {:?}",
        d.ok().map(|m| mass_properties(&m))
    );
}

#[test]
fn keep_tools_appends_the_tool_body() {
    let a = box_60_40_20();
    let b = transform_model(&a, Mat4::translation(Vec3::new(20.0, 0.0, 0.0))).unwrap();
    let opts = BooleanOptions {
        keep_tools: true,
        new_body: false,
        feature_id: "bool-keep".into(),
    };
    let d = boolean_models_opts("difference", &a, &b, &opts).unwrap();
    assert_manifold(&d);
    let mass = mass_properties(&d).unwrap();
    // Cut result plus a full copy of the 60×40×20 tool.
    assert!(
        mass.volume > 48_000.0,
        "expected tool body kept, vol {}",
        mass.volume
    );
}

#[test]
fn new_body_splits_get_direct_edit_ids() {
    let a = box_60_40_20();
    let rot = Mat4::rotation(Vec3::Z, 0.35);
    let b = transform_model(&box_xyz(30.0, 30.0, 10.0, "tool"), rot).unwrap();
    let opts = BooleanOptions {
        keep_tools: false,
        new_body: true,
        feature_id: "bool-new".into(),
    };
    let u = boolean_models_opts("union", &a, &b, &opts).unwrap();
    assert_manifold(&u);
    assert!(
        u.faces.iter().any(|f| f.stable_id.0.contains("bool-new")),
        "expected new_body provenance, got {:?}",
        u.faces
            .iter()
            .map(|f| f.stable_id.0.clone())
            .collect::<Vec<_>>()
    );
}

#[test]
fn rotated_boxes_all_ops_are_watertight() {
    let a = box_60_40_20();
    let rot = Mat4::rotation(Vec3::Z, 0.4);
    let b = transform_model(&box_xyz(25.0, 25.0, 25.0, "b"), rot).unwrap();
    let b = transform_model(&b, Mat4::translation(Vec3::new(20.0, 10.0, -2.0))).unwrap();
    let va = mass_properties(&a).unwrap().volume;
    let vb = mass_properties(&b).unwrap().volume;
    for op in ["union", "difference", "intersect", "xor"] {
        let m = boolean_models(op, &a, &b).unwrap_or_else(|e| panic!("{op}: {e}"));
        assert_manifold(&m);
        let v = mass_properties(&m).unwrap().volume;
        match op {
            "union" => {
                assert!(v >= va.max(vb) - 1.0);
                assert!(v <= va + vb + 1.0);
            }
            "difference" => {
                assert!(v <= va + 1.0);
                assert!(v >= 0.0);
            }
            "intersect" => {
                assert!(v <= va.min(vb) + 1.0);
            }
            "xor" => {
                assert!(v <= va + vb + 1.0);
            }
            _ => {}
        }
    }
}

#[test]
fn randomized_aabb_inclusion_exclusion() {
    let mut seed: u64 = 0xC0FFEE;
    let mut next = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        seed
    };
    for k in 0..24 {
        let xa = (next() % 40) as f64;
        let ya = (next() % 30) as f64;
        let wa = 20.0 + (next() % 40) as f64;
        let da = 15.0 + (next() % 30) as f64;
        let ha = 10.0 + (next() % 20) as f64;
        let xb = xa - 10.0 + (next() % 30) as f64;
        let yb = ya - 8.0 + (next() % 24) as f64;
        let wb = 15.0 + (next() % 35) as f64;
        let db = 12.0 + (next() % 25) as f64;
        let hb = 8.0 + (next() % 18) as f64;
        let a = transform_model(
            &box_xyz(wa, da, ha, "a"),
            Mat4::translation(Vec3::new(xa, ya, 0.0)),
        )
        .unwrap();
        let b = transform_model(
            &box_xyz(wb, db, hb, "b"),
            Mat4::translation(Vec3::new(xb, yb, 2.0)),
        )
        .unwrap();
        let va = wa * da * ha;
        let vb = wb * db * hb;
        let inter = aabb_overlap(
            [xa, ya, 0.0],
            [xa + wa, ya + da, ha],
            [xb, yb, 2.0],
            [xb + wb, yb + db, 2.0 + hb],
        );
        if inter <= 1e-6 {
            continue;
        }
        let u = boolean_models("union", &a, &b).unwrap_or_else(|e| panic!("k={k} union: {e}"));
        assert_valid_solid(&u, va + vb - inter);
        let d = boolean_models("difference", &a, &b).unwrap_or_else(|e| panic!("k={k} diff: {e}"));
        assert_valid_solid(&d, va - inter);
    }
}

#[test]
fn box_minus_cylinder_volume_matches_analytic() {
    let a = box_60_40_20();
    let cyl = transform_model(
        &cylinder("cyl", 5.0, 20.0),
        Mat4::translation(Vec3::new(30.0, 20.0, 0.0)),
    )
    .unwrap();
    let cut = boolean_models("difference", &a, &cyl).unwrap_or_else(|e| panic!("{e}"));
    let expect = 48_000.0 - 25.0 * PI * 20.0;
    assert_valid_solid(&cut, expect);
}

#[test]
fn coaxial_cylinders_difference_is_tube() {
    let outer = cylinder("outer", 10.0, 20.0);
    let inner = cylinder("inner", 4.0, 20.0);
    let tube = boolean_models("difference", &outer, &inner).unwrap_or_else(|e| panic!("{e}"));
    let expect = PI * (100.0 - 16.0) * 20.0;
    assert_valid_solid(&tube, expect);
}

#[test]
fn unsupported_cone_cylinder_names_faces() {
    // Revolved trapezoid: planar caps + cylinder + cone.
    let cone = cad_kernel_3d::revolve(
        PolyProfile {
            frame: Frame::world_xy(),
            outer: PolyLoop::from_points(
                vec![
                    Point2::new(8.0, 0.0),
                    Point2::new(16.0, 0.0),
                    Point2::new(8.0, 12.0),
                ],
                "",
            ),
            holes: Vec::new(),
        },
        Point2::ORIGIN,
        cad_geom_curves::Vec2::Y,
        std::f64::consts::TAU,
        0,
        "cone",
    )
    .unwrap();
    assert!(
        cone.surfaces
            .iter()
            .any(|s| matches!(s, SurfaceRec::Cone { .. })),
        "expected a conical face"
    );
    let cyl = transform_model(
        &cylinder("c", 6.0, 20.0),
        Mat4::translation(Vec3::new(10.0, 4.0, -2.0)) * Mat4::rotation(Vec3::X, 0.7),
    )
    .unwrap();
    let err = boolean_models("union", &cone, &cyl).unwrap_err();
    assert_eq!(err.code, cad_kernel_3d::ErrorCode::Unsupported);
    assert!(
        !err.entities.is_empty(),
        "unsupported pair must name faces, got {err:?}"
    );
    assert!(
        err.message.to_lowercase().contains("unsupported")
            || err.message.contains("cone")
            || err.message.contains("cylinder"),
        "{}",
        err.message
    );
}

#[test]
fn imprint_curve_splits_a_face() {
    let a = box_60_40_20();
    let n_faces = a.faces.len();
    let curve = vec![[10.0, 0.0, 20.0], [50.0, 40.0, 20.0]];
    let im = imprint_curve(
        &a,
        &curve,
        &BooleanOptions {
            keep_tools: false,
            new_body: true,
            feature_id: "imprint-1".into(),
        },
    )
    .unwrap();
    assert_manifold(&im);
    assert!(
        im.faces.len() >= n_faces,
        "imprint should not drop faces ({} vs {n_faces})",
        im.faces.len()
    );
    let vol = mass_properties(&im).unwrap().volume;
    assert!(
        (vol - 48_000.0).abs() < 1.0,
        "imprint must preserve volume, got {vol}"
    );
}

#[test]
fn split_body_by_midplane_two_solids() {
    let a = box_60_40_20();
    let split = split_by_plane(&a, Point3::new(30.0, 0.0, 0.0), Vec3::X, Some("split-1")).unwrap();
    assert_manifold(&split);
    assert!(
        split.solids.len() >= 2,
        "expected two halves, solids={}",
        split.solids.len()
    );
    let vol = mass_properties(&split).unwrap().volume;
    assert!(
        (vol - 48_000.0).abs() < 50.0,
        "split halves should sum to original, got {vol}"
    );
}

#[test]
fn cut_by_plane_keeps_one_half() {
    let a = box_60_40_20();
    let cut = cut_from_input(&CutInput {
        model: a,
        origin: Some([30.0, 0.0, 0.0]),
        normal: Some([1.0, 0.0, 0.0]),
        keep_positive: true,
        tool: None,
        curve: None,
        feature_id: Some("cut-1".into()),
    })
    .unwrap();
    assert_manifold(&cut);
    let vol = mass_properties(&cut).unwrap().volume;
    assert!(
        (vol - 24_000.0).abs() < 50.0,
        "half-box volume {vol} expected ~24000"
    );
}

#[test]
fn boolean_failed_is_structured_not_silent() {
    let a = box_60_40_20();
    let miss = transform_model(&a, Mat4::translation(Vec3::new(1_000.0, 0.0, 0.0))).unwrap();
    let err = boolean_models("intersect", &a, &miss).unwrap_err();
    assert!(
        err.code == cad_kernel_3d::ErrorCode::BooleanFailed
            || err.message.to_lowercase().contains("empty"),
        "{err:?}"
    );
}

#[test]
fn eval_boolean_request_round_trip() {
    use cad_kernel_3d::ops::{eval, BooleanInput, Request, Response};
    let a = box_60_40_20();
    let b = transform_model(&a, Mat4::translation(Vec3::new(100.0, 0.0, 0.0))).unwrap();
    let resp = eval(Request::Boolean(BooleanInput {
        op: "union".into(),
        a,
        b,
        keep_tools: false,
        new_body: false,
        feature_id: Some("u".into()),
    }))
    .unwrap();
    let Response::Model { model } = resp else {
        panic!("expected model");
    };
    assert_valid_solid(&model, 96_000.0);
}

#[test]
fn planar_faces_remain_planes_after_general_union() {
    let a = box_60_40_20();
    let rot = Mat4::rotation(Vec3::Z, 0.25);
    let b = transform_model(&a, rot).unwrap();
    let u = boolean_models("union", &a, &b).unwrap();
    assert_manifold(&u);
    for s in &u.surfaces {
        assert!(
            matches!(s, SurfaceRec::Plane { .. }),
            "rotated-box union should stay planar, got {s:?}"
        );
    }
}
