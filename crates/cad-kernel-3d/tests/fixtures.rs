//! Fixture cases: serialize, validate, and check expected metrics.

mod common;

use std::fs;
use std::path::PathBuf;

use cad_kernel_3d::{deserialize, geometry_check, serialize, validate};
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
