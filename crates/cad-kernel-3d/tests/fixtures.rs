//! Fixture cases: serialize, validate, and check expected metrics.

mod common;

use std::fs;
use std::path::PathBuf;

use cad_geom_curves::{Curve2, Frame, Point2};
use cad_kernel_3d::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
use cad_kernel_3d::ops::extrude::extrude_from_input;
use cad_kernel_3d::{deserialize, geometry_check, serialize, shell, validate, ExtrudeExtent};
use common::box_60_40_20;
use serde::Deserialize;

#[derive(Deserialize)]
struct Expected {
    volume_mm3: f64,
    face_count: u32,
    bbox_min: [f64; 3],
    bbox_max: [f64; 3],
    watertight: bool,
}

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

#[test]
fn box_60x40x20_matches_fixture() {
    let model = box_60_40_20();
    assert!(validate(&model).ok);
    let bytes = serialize(&model).unwrap();
    let back = deserialize(&bytes).unwrap();
    assert!(validate(&back).ok);
    let chk = geometry_check(&back).unwrap();
    let path = fixtures_dir().join("box-60x40x20/expected.json");
    let exp: Expected = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    assert!((chk.volume - exp.volume_mm3).abs() < 1e-3);
    assert_eq!(chk.face_count, exp.face_count);
    assert_eq!(chk.watertight, exp.watertight);
    for i in 0..3 {
        assert!((chk.bbox_min[i] - exp.bbox_min[i]).abs() < 1e-6);
        assert!((chk.bbox_max[i] - exp.bbox_max[i]).abs() < 1e-6);
    }
}

fn line_seg(id: &str, a: Point2, b: Point2) -> ProfileSegmentDto {
    let curve = Curve2::line_from_points(a, b).unwrap();
    ProfileSegmentDto {
        id: id.into(),
        curve: Curve2Dto::from_curve2(&curve),
        range: Some([0.0, a.distance(b)]),
    }
}

fn box_through_hole_d10() -> cad_kernel_3d::Model {
    let dto = CurveProfileDto {
        frame: FrameDto::from_frame(Frame::world_xy()),
        outer: vec![
            line_seg("e0", Point2::new(0.0, 0.0), Point2::new(60.0, 0.0)),
            line_seg("e1", Point2::new(60.0, 0.0), Point2::new(60.0, 40.0)),
            line_seg("e2", Point2::new(60.0, 40.0), Point2::new(0.0, 40.0)),
            line_seg("e3", Point2::new(0.0, 40.0), Point2::new(0.0, 0.0)),
        ],
        holes: vec![vec![ProfileSegmentDto {
            id: "h0".into(),
            curve: Curve2Dto::from_curve2(
                &Curve2::circle(Point2::new(30.0, 20.0), 5.0).unwrap(),
            ),
            range: None,
        }]],
    };
    extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: "box-hole".into(),
        profile: None,
        curve_profile: Some(dto),
        chord_tol_mm: Some(0.1),
        extent: ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
    })
    .expect("extrude box with hole")
}

#[test]
fn box_through_hole_d10_matches_fixture() {
    let model = box_through_hole_d10();
    assert!(validate(&model).ok, "{:?}", validate(&model).errors);
    let bytes = serialize(&model).unwrap();
    let back = deserialize(&bytes).unwrap();
    assert!(validate(&back).ok);
    let chk = geometry_check(&back).unwrap();
    let path = fixtures_dir().join("box-through-hole-d10/expected.json");
    let exp: Expected = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    assert!(
        (chk.volume - exp.volume_mm3).abs() < 1e-6,
        "volume {} expected {}",
        chk.volume,
        exp.volume_mm3
    );
    assert_eq!(chk.face_count, exp.face_count);
    assert_eq!(chk.watertight, exp.watertight);
    for i in 0..3 {
        assert!((chk.bbox_min[i] - exp.bbox_min[i]).abs() < 1e-6);
        assert!((chk.bbox_max[i] - exp.bbox_max[i]).abs() < 1e-6);
    }
}

#[test]
fn shell_2mm_60x40x20_matches_fixture() {
    let r = shell(&box_60_40_20(), 2.0, "inward", &[], "shell-2mm").unwrap();
    assert!(validate(&r.model).ok, "{:?}", validate(&r.model).errors);
    let bytes = serialize(&r.model).unwrap();
    let back = deserialize(&bytes).unwrap();
    assert!(validate(&back).ok);
    let chk = geometry_check(&back).unwrap();
    let path = fixtures_dir().join("shell-2mm-60x40x20/expected.json");
    let exp: Expected = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    assert!(
        (chk.volume - exp.volume_mm3).abs() < 1.0,
        "volume {} expected {} (15.74 cm³)",
        chk.volume,
        exp.volume_mm3
    );
    assert_eq!(chk.face_count, exp.face_count);
    assert_eq!(chk.watertight, exp.watertight);
    for i in 0..3 {
        assert!((chk.bbox_min[i] - exp.bbox_min[i]).abs() < 1e-6);
        assert!((chk.bbox_max[i] - exp.bbox_max[i]).abs() < 1e-6);
    }
}
