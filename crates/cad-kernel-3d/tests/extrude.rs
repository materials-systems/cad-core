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

fn line_seg(id: &str, a: Point2, b: Point2) -> ProfileSegmentDto {
    let curve = Curve2::line_from_points(a, b).unwrap();
    ProfileSegmentDto {
        id: id.into(),
        curve: Curve2Dto::from_curve2(&curve),
        range: Some([0.0, a.distance(b)]),
    }
}

fn extrude_circle(feature_id: &str, radius: f64, depth: f64) -> cad_kernel_3d::Model {
    extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: feature_id.into(),
        profile: None,
        curve_profile: Some(circle_profile(Point2::ORIGIN, radius, "c0")),
        chord_tol_mm: Some(0.2),
        extent: ExtrudeExtent::Blind {
            depth,
            offset: 0.0,
        },
    })
    .unwrap()
}

#[test]
fn curve_profile_circle_is_exact_cylinder() {
    let m = extrude_circle("cyl", 10.0, 5.0);
    assert_eq!(m.curve_profiles.len(), 1);
    assert!((m.curve_profiles[0].chord_tol_mm - 0.2).abs() < 1e-12);
    // OCCT cylinder: 3 faces (two planar caps + one cylindrical side).
    assert_eq!(m.faces.len(), 3);
    let cyl_faces = m
        .surfaces
        .iter()
        .filter(|s| matches!(s, cad_kernel_3d::geom::SurfaceRec::Cylinder { .. }))
        .count();
    assert_eq!(cyl_faces, 1);
    assert!(m.find_face("f:feat/cyl/cap/top").is_some());
    assert!(m.find_face("f:feat/cyl/cap/bottom").is_some());
    assert!(m.find_face("f:feat/cyl/side/c0").is_some());
    let exact = std::f64::consts::PI * 100.0 * 5.0;
    let mass = mass_properties(&m).unwrap();
    assert!(
        (mass.volume - exact).abs() / exact < 1e-9,
        "volume {} expected exact {exact} (not faceted)",
        mass.volume
    );
    assert_valid_solid(&m, exact);
}

#[test]
fn box_through_hole_d10_is_exact() {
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
            curve: Curve2Dto::from_curve2(&Curve2::circle(Point2::new(30.0, 20.0), 5.0).unwrap()),
            range: None,
        }]],
    };
    let m = extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: "box-hole".into(),
        profile: None,
        curve_profile: Some(dto),
        chord_tol_mm: Some(0.1),
        extent: ExtrudeExtent::Blind {
            depth: 20.0,
            offset: 0.0,
        },
    })
    .unwrap();
    // OCCT: 7 faces (6 box + 1 cylindrical hole).
    assert_eq!(m.faces.len(), 7);
    let cyl_faces = m
        .surfaces
        .iter()
        .filter(|s| matches!(s, cad_kernel_3d::geom::SurfaceRec::Cylinder { .. }))
        .count();
    assert_eq!(cyl_faces, 1);
    let exact = 60.0 * 40.0 * 20.0 - std::f64::consts::PI * 25.0 * 20.0;
    let mass = mass_properties(&m).unwrap();
    assert!(
        (mass.volume - exact).abs() / exact < 1e-9,
        "volume {} expected exact {exact}",
        mass.volume
    );
    assert_valid_solid(&m, exact);
}

#[test]
fn cylinder_tessellation_keeps_face_and_edge_ids() {
    let m = extrude_circle("cyl", 10.0, 5.0);
    let mesh = tessellate(
        &m,
        TessellateOptions {
            chord_tol_mm: 0.2,
            angle_tol_rad: 0.2,
        },
    )
    .unwrap();
    assert_eq!(mesh.face_groups.len(), 3);
    for g in &mesh.face_groups {
        assert!(g.face_id.as_str().starts_with("f:feat/cyl/"));
        assert!(g.tri_count >= 1);
    }
    let side = mesh
        .face_groups
        .iter()
        .find(|g| g.face_id.as_str().contains("/side/"))
        .unwrap();
    assert!(
        side.tri_count > 2,
        "cylindrical side should tessellate to many tris, got {}",
        side.tri_count
    );
    assert_eq!(mesh.edge_polylines.len(), m.edges.len());
    for e in &mesh.edge_polylines {
        assert!(e.edge_id.as_str().starts_with("e:feat/"));
        assert!(e.positions.len() >= 6);
    }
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
    assert_eq!(mesh.vertices.len(), m.vertices.len());
    for v in &mesh.vertices {
        assert!(v.vertex_id.as_str().starts_with("v:feat/"));
        assert!(v.position.iter().all(|c| c.is_finite()));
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
