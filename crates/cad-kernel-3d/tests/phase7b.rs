//! Phase 7b: variable-radius fillets, 3-edge corner blends, freeform
//! offset/thicken, cylindrical/conical draft, wrap/unwrap.

mod common;

use std::f64::consts::{PI, TAU};

use cad_geom_curves::{Frame, Point2, Point3, Vec3};
use cad_kernel_3d::geom::{Curve3Dto, SurfaceRec};
use cad_kernel_3d::ops::nurbs::{bridge_from_input, BridgeInput};
use cad_kernel_3d::ops::profile::{PolyLoop, PolyProfile};
use cad_kernel_3d::ops::{eval, Request};
use cad_kernel_3d::{
    draft_face, fillet, geometry_check, mass_properties, offset_surface, revolve, thicken_nurbs,
    unwrap_face, validate, variable_radius_fillet, wrap_curve_to_surface, ErrorCode,
};
use common::{assert_valid_solid, box_60_40_20};

fn edges_at(model: &cad_kernel_3d::Model, p: Point3) -> Vec<String> {
    let mut ids = Vec::new();
    for e in &model.edges {
        let a = model.vertex_point(e.start).unwrap();
        let b = model.vertex_point(e.end).unwrap();
        if a.distance(p) < 1e-6 || b.distance(p) < 1e-6 {
            ids.push(e.stable_id.0.clone());
        }
    }
    ids
}

fn face_id_with_surface(
    model: &cad_kernel_3d::Model,
    pred: impl Fn(&SurfaceRec) -> bool,
) -> String {
    for f in &model.faces {
        if let Some(sid) = f.surface {
            if pred(&model.surfaces[sid.0 as usize]) {
                return f.stable_id.0.clone();
            }
        }
    }
    panic!("no matching face");
}

fn revolved_tube() -> cad_kernel_3d::Model {
    let p = PolyProfile {
        frame: Frame::world_xy(),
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
    revolve(p, Point2::ORIGIN, cad_geom_curves::Vec2::Y, TAU, 16, "rev").unwrap()
}

fn nurbs_sheet() -> cad_kernel_3d::Model {
    bridge_from_input(&BridgeInput {
        feature_id: "sheet".into(),
        a: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [10.0, 0.0, 0.0],
        },
        b: Curve3Dto::Line {
            origin: [0.0, 10.0, 0.0],
            direction: [10.0, 0.0, 0.0],
        },
    })
    .expect("nurbs sheet")
}

#[test]
fn variable_radius_fillet_nurbs_blend_and_volume() {
    let m = box_60_40_20();
    let edge = m
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("lateral"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let r = variable_radius_fillet(&m, &edge, 3.0, 7.0, "vrf-1").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    assert!(r
        .model
        .surfaces
        .iter()
        .any(|s| matches!(s, SurfaceRec::Nurbs { .. })));
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    // Analytic constant-radius bounds: r=3 removes ~38.6 mm³, r=7 ~210 mm³.
    // NURBS triangle flux is a chord approximation of the circular sections,
    // so allow slack around the linear-r(t) integral (~113 mm³ removed).
    let removed = 48_000.0 - chk.volume;
    assert!(
        removed > 10.0 && removed < 250.0,
        "removed {removed} mm³ out of expected ~113"
    );
    assert!(chk.volume < 48_000.0);
}

#[test]
fn three_edge_corner_blend_box_vertex() {
    let m = box_60_40_20();
    let ids = edges_at(&m, Point3::ORIGIN);
    assert_eq!(ids.len(), 3, "box corner must have 3 edges, got {ids:?}");
    let r = 5.0;
    let out = fillet(&m, &ids, r, "corner-1").unwrap();
    let v = validate(&out.model);
    assert!(v.ok, "{:?}", v.errors);
    assert!(out
        .model
        .faces
        .iter()
        .any(|f| f.stable_id.0.contains("corner")));
    assert!(out
        .model
        .surfaces
        .iter()
        .any(|s| matches!(s, SurfaceRec::Sphere { .. })));
    let chk = geometry_check(&out.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    // Three trimmed cylinders plus a spherical octant at a 60×40×20 corner.
    let lens = [20.0 - r, 60.0 - r, 40.0 - r];
    let cyl = lens.iter().sum::<f64>() * r * r * (1.0 - PI / 4.0);
    let sph = r * r * r * (1.0 - PI / 6.0);
    let expect = 48_000.0 - cyl - sph;
    assert!(
        (chk.volume - expect).abs() < 25.0,
        "volume {} expected {expect}",
        chk.volume
    );
}

#[test]
fn two_edge_shared_vertex_still_unsupported() {
    let m = box_60_40_20();
    let mut ids = edges_at(&m, Point3::ORIGIN);
    ids.truncate(2);
    let err = fillet(&m, &ids, 2.0, "fil-2").unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(!err.entities.is_empty());
}

#[test]
fn degenerate_corner_radius_is_unsupported() {
    let m = box_60_40_20();
    let ids = edges_at(&m, Point3::ORIGIN);
    let err = fillet(&m, &ids, 25.0, "corner-big").unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(!err.entities.is_empty());
}

#[test]
fn offset_planar_nurbs_sheet() {
    let sheet = nurbs_sheet();
    let fid = sheet.faces[0].stable_id.0.clone();
    let r = offset_surface(&sheet, &fid, 2.0, "off-1", None).unwrap();
    assert!(validate(&r.model).ok, "{:?}", validate(&r.model).errors);
    assert!(!r.model.faces.is_empty());
}

#[test]
fn thicken_nurbs_sheet_is_solid() {
    let sheet = nurbs_sheet();
    let r = thicken_nurbs(&sheet, 3.0, "thn-1", None, None).unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert!(chk.volume > 100.0);
}

#[test]
fn offset_self_intersecting_cylinder_nurbs_is_unsupported() {
    let sheet = bridge_from_input(&BridgeInput {
        feature_id: "cyl".into(),
        a: Curve3Dto::Circle {
            origin: [0.0, 0.0, 0.0],
            x_dir: [1.0, 0.0, 0.0],
            y_dir: [0.0, 1.0, 0.0],
            z_dir: [0.0, 0.0, 1.0],
            radius: 5.0,
        },
        b: Curve3Dto::Circle {
            origin: [0.0, 0.0, 20.0],
            x_dir: [1.0, 0.0, 0.0],
            y_dir: [0.0, 1.0, 0.0],
            z_dir: [0.0, 0.0, 1.0],
            radius: 5.0,
        },
    })
    .unwrap();
    let fid = sheet.faces[0].stable_id.0.clone();
    let err = offset_surface(&sheet, &fid, -6.0, "off-fold", None).unwrap_err();
    assert!(
        err.code == ErrorCode::SelfIntersecting || err.code == ErrorCode::Unsupported,
        "{err:?}"
    );
    assert!(!err.entities.is_empty());
}

#[test]
fn draft_cylindrical_face() {
    let m = revolved_tube();
    let fid = face_id_with_surface(
        &m,
        |s| matches!(s, SurfaceRec::Cylinder { radius, .. } if (*radius - 20.0).abs() < 1e-6),
    );
    let r = draft_face(&m, &fid, Point3::ORIGIN, Vec3::Y, Vec3::Y, 5.0, "dr-cyl").unwrap();
    let v = validate(&r.model);
    assert!(v.ok, "{:?}", v.errors);
    assert!(r
        .model
        .surfaces
        .iter()
        .any(|s| matches!(s, SurfaceRec::Cone { .. })));
    let vol = mass_properties(&r.model).unwrap().volume;
    let orig = 3000.0 * PI;
    assert!((vol - orig).abs() > 1.0, "draft should change volume");
}

#[test]
fn draft_conical_face() {
    let m = revolved_tube();
    let fid = face_id_with_surface(
        &m,
        |s| matches!(s, SurfaceRec::Cylinder { radius, .. } if (*radius - 20.0).abs() < 1e-6),
    );
    let once = draft_face(&m, &fid, Point3::ORIGIN, Vec3::Y, Vec3::Y, 4.0, "dr-1").unwrap();
    let cone_id = face_id_with_surface(&once.model, |s| matches!(s, SurfaceRec::Cone { .. }));
    let twice = draft_face(
        &once.model,
        &cone_id,
        Point3::ORIGIN,
        Vec3::Y,
        Vec3::Y,
        3.0,
        "dr-2",
    )
    .unwrap();
    assert!(
        validate(&twice.model).ok,
        "{:?}",
        validate(&twice.model).errors
    );
    assert!(twice
        .model
        .surfaces
        .iter()
        .any(|s| matches!(s, SurfaceRec::Cone { .. })));
}

#[test]
fn wrap_curve_onto_cylinder_stays_on_surface() {
    let m = revolved_tube();
    let fid = face_id_with_surface(
        &m,
        |s| matches!(s, SurfaceRec::Cylinder { radius, .. } if (*radius - 20.0).abs() < 1e-6),
    );
    let curve = wrap_curve_to_surface(
        &m,
        &fid,
        None,
        Some(&[[0.0, 0.0], [20.0 * PI, 10.0]]),
        None,
        None,
    )
    .unwrap();
    match curve {
        cad_kernel_3d::geom::CurveRec::Nurbs { control_points, .. } => {
            assert!(control_points.len() >= 2);
            for p in &control_points {
                let radial = (p[0] * p[0] + p[2] * p[2]).sqrt();
                // Revolve about Y: cylinder of r=20 in the XZ plane.
                assert!(
                    (radial - 20.0).abs() < 0.5,
                    "wrapped point [{},{},{}] radial {radial}",
                    p[0],
                    p[1],
                    p[2]
                );
            }
        }
        other => panic!("expected NURBS curve, got {other:?}"),
    }
}

#[test]
fn unwrap_planar_face_preserves_area() {
    let m = box_60_40_20();
    let top = m
        .faces
        .iter()
        .find(|f| f.stable_id.as_str().contains("cap/top"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let u = unwrap_face(&m, &top, "unw-p").unwrap();
    assert!((u.source_area - 2400.0).abs() < 1e-3);
    assert!((u.unwrapped_area - 2400.0).abs() < 1e-3);
    assert!(validate(&u.model).ok);
}

#[test]
fn unwrap_cylinder_preserves_area() {
    let m = revolved_tube();
    let fid = face_id_with_surface(
        &m,
        |s| matches!(s, SurfaceRec::Cylinder { radius, .. } if (*radius - 20.0).abs() < 1e-6),
    );
    let u = unwrap_face(&m, &fid, "unw-c").unwrap();
    let expect = TAU * 20.0 * 10.0;
    assert!(
        (u.unwrapped_area - expect).abs() / expect < 1e-6,
        "unwrapped {} expected {expect}",
        u.unwrapped_area
    );
    assert!(
        (u.source_area - expect).abs() / expect < 1e-3,
        "source {} expected {expect}",
        u.source_area
    );
}

#[test]
fn unwrap_non_developable_saddle_is_unsupported() {
    let sheet = bridge_from_input(&BridgeInput {
        feature_id: "saddle".into(),
        a: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [10.0, 0.0, 0.0],
        },
        b: Curve3Dto::Line {
            origin: [0.0, 10.0, 5.0],
            direction: [10.0, 0.0, -5.0],
        },
    })
    .unwrap();
    let fid = sheet.faces[0].stable_id.0.clone();
    let err = unwrap_face(&sheet, &fid, "unw-s").unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(!err.entities.is_empty());
}

#[test]
fn eval_unwrap_and_variable_fillet_json() {
    let m = box_60_40_20();
    let top = m
        .faces
        .iter()
        .find(|f| f.stable_id.as_str().contains("cap/top"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let req = Request::UnwrapFace(cad_kernel_3d::UnwrapFaceInput {
        model: m.clone(),
        face_id: top,
        feature_id: "unw-eval".into(),
    });
    match eval(req).unwrap() {
        cad_kernel_3d::ops::Response::Unwrap(u) => {
            assert!((u.unwrapped_area - 2400.0).abs() < 1e-3);
        }
        other => panic!("expected unwrap, got {other:?}"),
    }
    let edge = m
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("lateral"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let req = Request::VariableRadiusFillet(cad_kernel_3d::VariableRadiusFilletInput {
        model: m,
        edge_id: edge,
        r_start: 3.0,
        r_end: 5.0,
        feature_id: "vrf-eval".into(),
    });
    match eval(req).unwrap() {
        cad_kernel_3d::ops::Response::Edit(r) => {
            assert_valid_solid(&r.model, mass_properties(&r.model).unwrap().volume);
        }
        other => panic!("expected edit, got {other:?}"),
    }
}
