//! Extrude: depth, offset, midplane, two-direction, holes, curve profiles.

mod common;

use cad_geom_curves::{Curve2, Frame, Point2};
use cad_kernel_3d::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
use cad_kernel_3d::ops::extrude::extrude_from_input;
use cad_kernel_3d::ops::profile::PolyLoop;
use cad_kernel_3d::{extrude, mass_properties, tessellate, ExtrudeExtent, TessellateOptions};
use common::{assert_valid_solid, box_60_40_20, rect_profile};

#[test]
fn box_60x40x20_volume() {
    let m = box_60_40_20();
    assert_eq!(m.faces.len(), 6);
    assert_eq!(m.vertices.len(), 8);
    assert!(m.find_face("f:feat/extrude-1/cap/top").is_some());
    assert!(m.find_face("f:feat/extrude-1/cap/bottom").is_some());
    assert!(m.find_face("f:feat/extrude-1/side/e0").is_some());
    assert_valid_solid(&m, 48_000.0);
}

#[test]
fn midplane_is_symmetric() {
    let m = extrude(
        rect_profile(10.0, 10.0),
        ExtrudeExtent::Midplane {
            depth: 4.0,
            offset: 0.0,
        },
        "mid",
    )
    .unwrap();
    let mass = mass_properties(&m).unwrap();
    assert!((mass.volume - 400.0).abs() < 1e-6);
    assert!((mass.bbox_min[2] + 2.0).abs() < 1e-6);
    assert!((mass.bbox_max[2] - 2.0).abs() < 1e-6);
    assert_valid_solid(&m, 400.0);
}

#[test]
fn two_direction_and_offset() {
    let m = extrude(
        rect_profile(10.0, 8.0),
        ExtrudeExtent::TwoDirection {
            positive: 3.0,
            negative: 1.0,
            offset: 2.0,
        },
        "td",
    )
    .unwrap();
    assert_valid_solid(&m, 10.0 * 8.0 * 4.0);
    let mass = mass_properties(&m).unwrap();
    assert!((mass.bbox_min[2] - 1.0).abs() < 1e-6); // offset 2 - negative 1
    assert!((mass.bbox_max[2] - 5.0).abs() < 1e-6); // offset 2 + positive 3
}

#[test]
fn profile_with_rectangular_hole() {
    let mut p = rect_profile(60.0, 40.0);
    p.holes.push(PolyLoop::from_points(
        vec![
            Point2::new(20.0, 10.0),
            Point2::new(40.0, 10.0),
            Point2::new(40.0, 30.0),
            Point2::new(20.0, 30.0),
        ],
        "h",
    ));
    // Hole must be CW after normalize; from_points is CCW so normalize will reverse.
    let m = extrude(
        p,
        ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
        "hole",
    )
    .unwrap();
    let expect = (60.0 * 40.0 - 20.0 * 20.0) * 20.0;
    assert_valid_solid(&m, expect);
}

#[test]
fn curve_profile_circle_is_faceted_and_kept() {
    let circle = Curve2::circle(Point2::new(0.0, 0.0), 10.0).unwrap();
    let dto = CurveProfileDto {
        frame: FrameDto::from_frame(Frame::world_xy()),
        outer: vec![ProfileSegmentDto {
            id: "c0".into(),
            curve: Curve2Dto::from_curve2(&circle),
            range: None,
        }],
        holes: Vec::new(),
    };
    let m = extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: "cyl".into(),
        profile: None,
        curve_profile: Some(dto),
        chord_tol_mm: Some(0.2),
        extent: ExtrudeExtent::Blind {
            depth: 5.0,
            offset: 0.0,
        },
    })
    .unwrap();
    assert_eq!(m.curve_profiles.len(), 1);
    assert!((m.curve_profiles[0].chord_tol_mm - 0.2).abs() < 1e-12);
    let mass = mass_properties(&m).unwrap();
    let exact = std::f64::consts::PI * 100.0 * 5.0;
    assert!(mass.volume > 0.0);
    assert!(mass.volume < exact);
    assert!((exact - mass.volume) / exact < 0.05);
    let v = cad_kernel_3d::validate(&m);
    assert!(v.ok, "{:?}", v.errors);
}

#[test]
fn tessellation_has_face_groups_and_edge_polylines() {
    let m = box_60_40_20();
    let mesh = tessellate(&m, TessellateOptions::default()).unwrap();
    assert_eq!(mesh.face_groups.len(), 6);
    assert_eq!(mesh.edge_polylines.len(), m.edges.len());
    assert!(mesh.indices.len() >= 12 * 3 / 1); // at least 12 triangles for a box? 6 faces * 2 = 12 tris, 36 indices
    assert_eq!(mesh.indices.len(), 36);
    for g in &mesh.face_groups {
        assert!(g.face_id.as_str().starts_with("f:feat/extrude-1/"));
        assert!(g.tri_count >= 1);
    }
    for e in &mesh.edge_polylines {
        assert!(e.edge_id.as_str().starts_with("e:feat/"));
        assert_eq!(e.positions.len(), 6);
    }
}

#[test]
fn zero_depth_is_invalid() {
    let err = extrude(
        rect_profile(10.0, 10.0),
        ExtrudeExtent::Blind {
            depth: 0.0,
            offset: 0.0,
        },
        "z",
    )
    .unwrap_err();
    assert_eq!(err.code, cad_kernel_3d::ErrorCode::InvalidInput);
}
