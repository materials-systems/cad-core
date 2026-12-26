//! Phase 5: fillet, chamfer, shell, thicken, draft, delete-face, cleanup.

mod common;

use std::f64::consts::PI;

use cad_geom_curves::{Point3, Vec3};
use cad_kernel_3d::ops::boolean::imprint_curve;
use cad_kernel_3d::ops::builder::ModelBuilder;
use cad_kernel_3d::provenance::{Cap, FeatureRole, Provenance};
use cad_kernel_3d::{
    chamfer, delete_face, draft_face, fillet, geometry_check, mass_properties, offset_edge,
    offset_face_loop, remove_redundant_edges, shell, thicken, validate, BooleanOptions, Model,
};
use cad_kernel_3d::ErrorCode;
use common::{assert_valid_solid, box_60_40_20};

fn lateral_edge_at_origin(model: &Model) -> String {
    let mut best = None;
    let mut best_d = f64::INFINITY;
    for e in &model.edges {
        if !e.stable_id.as_str().contains("lateral") {
            continue;
        }
        let a = model.vertex_point(e.start).unwrap();
        let b = model.vertex_point(e.end).unwrap();
        let mid = a.midpoint(b);
        let d = mid.x.abs() + mid.y.abs();
        if d < best_d {
            best_d = d;
            best = Some(e.stable_id.0.clone());
        }
    }
    best.expect("lateral edge near origin")
}

fn top_face_id() -> &'static str {
    "f:feat/extrude-1/cap/top"
}

#[test]
fn chamfer_straight_edge_matches_prism_volume() {
    let m = box_60_40_20();
    let edge = lateral_edge_at_origin(&m);
    let r = chamfer(&m, &[edge.clone()], 5.0, None, "ch-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    // Symmetric chamfer of a 20 mm vertical edge: triangular prism 0.5*5*5*20.
    let expect = 48_000.0 - 0.5 * 5.0 * 5.0 * 20.0;
    assert!(
        (chk.volume - expect).abs() < 1e-3,
        "volume {} expected {expect}",
        chk.volume
    );
    assert!(chk.face_count >= 7);
    assert!(r
        .id_map
        .faces
        .iter()
        .any(|(o, n)| o == &edge || n.contains("chamfer") || n.contains("ch-1")));
}

#[test]
fn chamfer_two_distance_volume() {
    let m = box_60_40_20();
    let edge = lateral_edge_at_origin(&m);
    let r = chamfer(&m, &[edge], 3.0, Some(4.0), "ch-2").unwrap();
    assert_valid_solid(&r.model, 48_000.0 - 0.5 * 3.0 * 4.0 * 20.0);
}

#[test]
fn fillet_straight_edge_cylindrical_volume() {
    let m = box_60_40_20();
    let edge = lateral_edge_at_origin(&m);
    let r = fillet(&m, &[edge.clone()], 5.0, "fil-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    let expect = 48_000.0 - 20.0 * 25.0 * (1.0 - PI / 4.0);
    assert!(
        (chk.volume - expect).abs() < 1e-3,
        "volume {} expected {expect}",
        chk.volume
    );
    assert!(r.model.faces.iter().any(|f| f.stable_id.0.contains("fillet")));
}

#[test]
fn fillet_shared_vertex_is_unsupported() {
    let m = box_60_40_20();
    let lateral = lateral_edge_at_origin(&m);
    let eid = m.find_edge(&lateral).expect("lateral");
    let e = &m.edges[eid.0 as usize];
    let corner = e.start;
    let other = m
        .edges
        .iter()
        .find(|o| {
            o.stable_id.0 != lateral && (o.start == corner || o.end == corner)
        })
        .expect("edge sharing a vertex with the lateral")
        .stable_id
        .0
        .clone();
    let err = fillet(&m, &[lateral, other], 2.0, "fil-c").unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(!err.entities.is_empty());
}

#[test]
fn shell_closed_inward_matches_occt_15_74_cm3() {
    let m = box_60_40_20();
    let r = shell(&m, 2.0, "inward", &[], "sh-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    // Outer 60×40×20 minus inner 56×36×16 = 15_744 mm³ = 15.74 cm³.
    let expect = 60.0 * 40.0 * 20.0 - 56.0 * 36.0 * 16.0;
    assert!(
        (chk.volume - expect).abs() < 1.0,
        "volume {} expected {expect} (15.74 cm³)",
        chk.volume
    );
    assert_eq!(expect, 15_744.0);
}

#[test]
fn shell_closed_outward_volume() {
    let m = box_60_40_20();
    let r = shell(&m, 2.0, "outward", &[], "sh-out").unwrap();
    assert_valid_solid(&r.model, 64.0 * 44.0 * 24.0 - 60.0 * 40.0 * 20.0);
}

#[test]
fn shell_open_top_inward_volume() {
    let m = box_60_40_20();
    let r = shell(&m, 2.0, "inward", &[top_face_id().into()], "sh-open").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    // 48 − 56×36×18/1000 cm³ → 11.712 cm³
    let expect = 48_000.0 - 56.0 * 36.0 * 18.0;
    assert!(
        (chk.volume - expect).abs() < 1.0,
        "volume {} expected {expect}",
        chk.volume
    );
}

#[test]
fn thicken_planar_sheet_makes_box() {
    let mut b = ModelBuilder::new();
    let frame = cad_geom_curves::Frame::world_xy();
    let pts = [
        Point3::new(0.0, 0.0, 0.0),
        Point3::new(60.0, 0.0, 0.0),
        Point3::new(60.0, 40.0, 0.0),
        Point3::new(0.0, 40.0, 0.0),
    ];
    let vs: Vec<_> = pts
        .iter()
        .enumerate()
        .map(|(i, p)| {
            b.add_vertex(
                *p,
                Provenance::Feature {
                    feature_id: "sheet".into(),
                    source: Some(format!("v{i}")),
                    role: FeatureRole::Cap { which: Cap::Bottom },
                },
            )
        })
        .collect();
    let _ = b
        .add_polygon_face(
            &vs,
            frame,
            Provenance::Feature {
                feature_id: "sheet".into(),
                source: None,
                role: FeatureRole::Cap { which: Cap::Bottom },
            },
            |_| Provenance::Feature {
                feature_id: "sheet".into(),
                source: None,
                role: FeatureRole::Cap { which: Cap::Bottom },
            },
        )
        .unwrap();
    let sheet = b.finish_sheet().unwrap();
    let r = thicken(&sheet, 20.0, "th-1").unwrap();
    assert_valid_solid(&r.model, 48_000.0);
}

#[test]
fn draft_planar_face_changes_volume() {
    let m = box_60_40_20();
    // Draft the +X side (x=60) inward 10° with pull +Z, neutral z=0.
    let side = m
        .faces
        .iter()
        .find(|f| f.stable_id.as_str().contains("side"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let r = draft_face(
        &m,
        &side,
        Point3::ORIGIN,
        Vec3::Z,
        Vec3::Z,
        10.0,
        "dr-1",
    )
    .unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let vol = mass_properties(&r.model).unwrap().volume;
    assert!(vol > 0.0);
    assert!((vol - 48_000.0).abs() > 10.0, "draft should change volume");
    assert!(r.id_map.faces.iter().any(|(o, n)| o == &side && o != n));
}

#[test]
fn delete_face_yields_open_sheet() {
    let m = box_60_40_20();
    let r = delete_face(&m, top_face_id(), "del-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    assert!(r.model.solids.is_empty());
    assert!(!r.model.sheets.is_empty());
    let chk = geometry_check(&r.model).unwrap();
    assert!(!chk.watertight);
    assert_eq!(chk.face_count, 5);
}

#[test]
fn remove_redundant_edges_merges_imprinted_coplanar_faces() {
    let m = box_60_40_20();
    let n0 = m.faces.len();
    let im = imprint_curve(
        &m,
        &[[10.0, 0.0, 20.0], [50.0, 40.0, 20.0]],
        &BooleanOptions {
            keep_tools: false,
            new_body: true,
            feature_id: "imprint-1".into(),
        },
    )
    .unwrap();
    assert!(im.faces.len() > n0);
    let r = remove_redundant_edges(&im, "mrg-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight);
    assert!((chk.volume - 48_000.0).abs() < 1.0);
    assert!(
        r.model.faces.len() <= n0 + 1,
        "expected coplanar merge, faces={}",
        r.model.faces.len()
    );
}

#[test]
fn offset_face_loop_shrinks_rectangle() {
    let m = box_60_40_20();
    let r = offset_face_loop(&m, top_face_id(), -2.0, "off-loop").unwrap();
    assert!(!r.model.sheets.is_empty());
    let area = {
        let f = cad_kernel_3d::ops::mass::face_loop_points(&r.model, cad_kernel_3d::topo::FaceId(0))
            .unwrap();
        let frame = r.model.surface_frame(cad_kernel_3d::topo::FaceId(0)).unwrap();
        let pts: Vec<_> = f.0.iter().map(|p| frame.to_plane(*p)).collect();
        cad_kernel_3d::ops::poly2::signed_area(&pts).abs()
    };
    assert!((area - 56.0 * 36.0).abs() < 1.0, "area {area}");
}

#[test]
fn offset_edge_returns_planar_sheet() {
    let m = box_60_40_20();
    let edge = m
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("profile_top"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let r = offset_edge(&m, &edge, 5.0, "off-e").unwrap();
    assert!(!r.model.sheets.is_empty());
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
}

#[test]
fn shell_fixture_volume_is_15_74_cm3() {
    let m = box_60_40_20();
    let r = shell(&m, 2.0, "inward", &[], "shell-2mm").unwrap();
    let cm3 = mass_properties(&r.model).unwrap().volume / 1000.0;
    assert!(
        (cm3 - 15.74).abs() < 0.05,
        "shell regression {cm3} cm³ expected 15.74"
    );
}
