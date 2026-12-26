//! Shared helpers for Phase 1 integration tests.

use cad_geom_curves::{Frame, Point2};
use cad_kernel_3d::ops::profile::{PolyLoop, PolyProfile};
use cad_kernel_3d::{extrude, geometry_check, mass_properties, validate, ExtrudeExtent, Model};

pub fn rect_profile(w: f64, h: f64) -> PolyProfile {
    PolyProfile {
        frame: Frame::world_xy(),
        outer: PolyLoop::from_points(
            vec![
                Point2::new(0.0, 0.0),
                Point2::new(w, 0.0),
                Point2::new(w, h),
                Point2::new(0.0, h),
            ],
            "",
        ),
        holes: Vec::new(),
    }
}

pub fn box_60_40_20() -> Model {
    extrude(
        rect_profile(60.0, 40.0),
        ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
        "extrude-1",
    )
    .expect("extrude box")
}

#[allow(dead_code)]
pub fn assert_valid_solid(model: &Model, expect_volume: f64) {
    let v = validate(model);
    assert!(v.ok, "validator: {:?}", v.errors);
    let mass = mass_properties(model).expect("mass");
    assert!(
        (mass.volume - expect_volume).abs() < 1e-3 * expect_volume.max(1.0),
        "volume {} expected {expect_volume}",
        mass.volume
    );
    let chk = geometry_check(model).expect("check");
    assert!(chk.watertight, "not watertight: {:?}", chk.open_edges);
    assert!(chk.closed);
}
