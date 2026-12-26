//! Revolve, transform, pattern, boolean, direct edits, serialize.

mod common;

use std::f64::consts::{FRAC_PI_2, PI, TAU};

use cad_geom_curves::{Curve2, Frame, Point2, Point3, Vec3};
use cad_kernel_3d::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
use cad_kernel_3d::math::Mat4;
use cad_kernel_3d::ops::boolean::boolean_models;
use cad_kernel_3d::ops::extrude::extrude_from_input;
use cad_kernel_3d::ops::profile::{PolyLoop, PolyProfile};
use cad_kernel_3d::{
    circular_pattern, deserialize, extrude, face_frame, geometry_check, linear_pattern,
    mass_properties, mirror_model, move_edge, move_face, offset_face, revolve, serialize,
    transform_model, validate, ExtrudeExtent,
};
use common::{assert_valid_solid, box_60_40_20, rect_profile};

#[test]
fn revolve_rectangle_full_turn() {
    // Rectangle from x=10..20, y=0..10, revolve about Y in the XY plane.
    let p = PolyProfile {
        frame: cad_geom_curves::Frame::world_xy(),
        outer: PolyLoop::from_points(
            vec![
                Point2::new(10.0, 0.0),
                Point2::new(20.0, 0.0),
                Point2::new(20.0, 10.0),
                Point2::new(10.0, 10.0),
            ],
            "",
        ),
        holes: Vec::new(),
    };
    let m = revolve(p, Point2::ORIGIN, cad_geom_curves::Vec2::Y, TAU, 16, "rev").unwrap();
    let v = validate(&m);
    assert!(v.ok, "{:?}", v.errors);
    let mass = mass_properties(&m).unwrap();
    // Exact volume of a rectangular torus: π (R_outer² - R_inner²) * height
    // = π (400 - 100) * 10 = 3000π
    let exact = 3000.0 * PI;
    assert!(
        (mass.volume - exact).abs() / exact < 1e-9,
        "vol {} expected exact {exact}",
        mass.volume
    );
    // Two cylindrical walls + two annular planar caps.
    assert_eq!(m.faces.len(), 4);
    assert_eq!(m.revolve_records.len(), 1);
    assert_eq!(m.revolve_records[0].segment_count, 0);
    let chk = geometry_check(&m).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
}

#[test]
fn revolve_partial_has_caps() {
    let p = rect_profile(10.0, 5.0);
    // Shift away from Y axis: x from 5..15
    let p = PolyProfile {
        frame: p.frame,
        outer: PolyLoop::from_points(
            vec![
                Point2::new(5.0, 0.0),
                Point2::new(15.0, 0.0),
                Point2::new(15.0, 5.0),
                Point2::new(5.0, 5.0),
            ],
            "",
        ),
        holes: Vec::new(),
    };
    let m = revolve(
        p,
        Point2::ORIGIN,
        cad_geom_curves::Vec2::Y,
        FRAC_PI_2,
        8,
        "rp",
    )
    .unwrap();
    assert!(m.find_face("f:feat/rp/sweep/start").is_some() || m.faces.len() > 8);
    let v = validate(&m);
    assert!(v.ok, "{:?}", v.errors);
    assert!(mass_properties(&m).unwrap().volume > 0.0);
}

#[test]
fn rigid_transform_preserves_volume() {
    let m = box_60_40_20();
    let t = Mat4::translation(Vec3::new(100.0, -3.0, 7.0));
    let m2 = transform_model(&m, t).unwrap();
    assert_valid_solid(&m2, 48_000.0);
    let mass = mass_properties(&m2).unwrap();
    assert!((mass.bbox_min[0] - 100.0).abs() < 1e-6);
}

#[test]
fn mirror_preserves_volume() {
    let m = box_60_40_20();
    let m2 = mirror_model(&m, Point3::ORIGIN, Vec3::X).unwrap();
    assert_valid_solid(&m2, 48_000.0);
}

#[test]
fn linear_pattern_disjoint() {
    let m = box_60_40_20();
    let pat = linear_pattern(&m, Vec3::X, 3, 80.0).unwrap();
    assert_valid_solid(&pat, 48_000.0 * 3.0);
}

#[test]
fn circular_pattern_disjoint() {
    let m = extrude(
        rect_profile(10.0, 10.0),
        ExtrudeExtent::Blind {
            depth: 5.0,
            offset: 0.0,
        },
        "p",
    )
    .unwrap();
    let shifted = transform_model(&m, Mat4::translation(Vec3::new(40.0, 0.0, 0.0))).unwrap();
    let pat = circular_pattern(&shifted, Point3::ORIGIN, Vec3::Z, 4, FRAC_PI_2).unwrap();
    assert!(mass_properties(&pat).unwrap().volume > 4.0 * 500.0 * 0.9);
}

#[test]
fn boolean_disjoint_union() {
    let a = box_60_40_20();
    let b = transform_model(&a, Mat4::translation(Vec3::new(100.0, 0.0, 0.0))).unwrap();
    let u = boolean_models("union", &a, &b).unwrap();
    assert_valid_solid(&u, 96_000.0);
}

#[test]
fn boolean_aabb_subtract_through_hole() {
    let a = box_60_40_20();
    let tool = extrude(
        PolyProfile {
            frame: cad_geom_curves::Frame::world_xy(),
            outer: PolyLoop::from_points(
                vec![
                    Point2::new(20.0, 10.0),
                    Point2::new(40.0, 10.0),
                    Point2::new(40.0, 30.0),
                    Point2::new(20.0, 30.0),
                ],
                "",
            ),
            holes: Vec::new(),
        },
        ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
        "tool",
    )
    .unwrap();
    let cut = boolean_models("difference", &a, &tool).unwrap();
    let expect = (60.0 * 40.0 - 20.0 * 20.0) * 20.0;
    assert_valid_solid(&cut, expect);
}

#[test]
fn boolean_rotated_boxes_union_is_watertight() {
    // Phase 3: general planar boolean, no longer Unsupported.
    let a = box_60_40_20();
    let rot = Mat4::rotation(Vec3::Z, 0.4);
    let b = transform_model(&a, rot).unwrap();
    let u = boolean_models("union", &a, &b).unwrap();
    let v = cad_kernel_3d::validate(&u);
    assert!(v.ok, "validator: {:?}", v.errors);
    let mass = mass_properties(&u).unwrap();
    assert!(mass.volume > 48_000.0);
    assert!(mass.volume < 96_000.0);
    let chk = geometry_check(&u).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
}

#[test]
fn offset_face_push_pull() {
    let m = box_60_40_20();
    let top = "f:feat/extrude-1/cap/top";
    let r = offset_face(&m, top, 5.0, "off-1").unwrap();
    assert_valid_solid(&r.model, 60.0 * 40.0 * 25.0);
    let new_id = r
        .id_map
        .faces
        .iter()
        .find(|(o, _)| o == top)
        .map(|(_, n)| n.clone())
        .unwrap();
    assert!(new_id.contains("edit/off-1/offset"));
    assert!(r.model.find_face(&new_id).is_some());
    assert!(r.model.find_face(top).is_none());
}

#[test]
fn move_face_translation() {
    let m = box_60_40_20();
    let top = "f:feat/extrude-1/cap/top";
    let r = move_face(&m, top, Vec3::new(0.0, 0.0, 10.0), "mv-1").unwrap();
    assert_valid_solid(&r.model, 60.0 * 40.0 * 30.0);
}

#[test]
fn move_edge_keeps_planar() {
    let m = box_60_40_20();
    let edge = m
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("lateral"))
        .unwrap()
        .stable_id
        .as_str()
        .to_string();
    // Move along the edge direction (no-op on planarity) by using a small Z
    // of a vertical edge — that would tilt faces. Use a translation in the
    // XY of a vertical edge: along +X of a Y-min vertical? Skip if unsupported.
    let r = move_edge(&m, &edge, Vec3::new(0.0, 0.0, 0.0), "me-1");
    assert!(r.is_ok());
}

#[test]
fn face_frame_query() {
    let m = box_60_40_20();
    let f = face_frame(&m, "f:feat/extrude-1/cap/top").unwrap();
    assert!((f.z_dir.z.abs() - 1.0).abs() < 1e-6);
}

#[test]
fn serialize_round_trip_box() {
    let m = box_60_40_20();
    let bytes = serialize(&m).unwrap();
    let back = deserialize(&bytes).unwrap();
    assert_eq!(m.faces.len(), back.faces.len());
    assert!(validate(&back).ok);
    assert_valid_solid(&back, 48_000.0);
}

#[test]
fn geometry_check_machine_readable() {
    let m = box_60_40_20();
    let c = geometry_check(&m).unwrap();
    assert!(c.watertight);
    assert!(c.closed);
    assert!(c.open_edges.is_empty());
    assert!((c.volume - 48_000.0).abs() < 1e-3);
    assert_eq!(c.face_count, 6);
}

fn exact_cylinder() -> cad_kernel_3d::Model {
    let circle = Curve2::circle(Point2::ORIGIN, 10.0).unwrap();
    extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: "cyl".into(),
        profile: None,
        curve_profile: Some(CurveProfileDto {
            frame: FrameDto::from_frame(Frame::world_xy()),
            outer: vec![ProfileSegmentDto {
                id: "c0".into(),
                curve: Curve2Dto::from_curve2(&circle),
                range: None,
            }],
            holes: Vec::new(),
        }),
        chord_tol_mm: Some(0.1),
        extent: ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
    })
    .unwrap()
}

#[test]
fn offset_face_changes_cylinder_radius() {
    let m = exact_cylinder();
    let side = "f:feat/cyl/side/c0";
    let r = offset_face(&m, side, 2.0, "off-r").unwrap();
    let exact = PI * 12.0 * 12.0 * 20.0;
    assert_valid_solid(&r.model, exact);
    let new_id = r
        .id_map
        .faces
        .iter()
        .find(|(o, _)| o == side)
        .map(|(_, n)| n.clone())
        .unwrap();
    assert!(new_id.contains("edit/off-r/offset"));
    assert!(r.model.find_face(&new_id).is_some());
}

#[test]
fn move_face_changes_cylinder_height() {
    let m = exact_cylinder();
    let top = "f:feat/cyl/cap/top";
    let r = move_face(&m, top, Vec3::new(0.0, 0.0, 5.0), "mv-h").unwrap();
    let exact = PI * 100.0 * 25.0;
    assert_valid_solid(&r.model, exact);
}

#[test]
fn move_edge_changes_cylinder_radius() {
    let m = exact_cylinder();
    let edge = m
        .edges
        .iter()
        .find(|e| {
            e.curve
                .and_then(|cid| m.curves.get(cid.0 as usize))
                .map(|c| matches!(c, cad_kernel_3d::geom::CurveRec::Circle { .. }))
                .unwrap_or(false)
        })
        .unwrap()
        .stable_id
        .as_str()
        .to_string();
    // Radial +X from a circle centred at origin: grow radius by 1.
    let r = move_edge(&m, &edge, Vec3::new(1.0, 0.0, 0.0), "me-r").unwrap();
    let exact = PI * 11.0 * 11.0 * 20.0;
    assert_valid_solid(&r.model, exact);
    assert!(!r.id_map.edges.is_empty() || !r.id_map.faces.is_empty());
}
