//! STEP AP214 export/import round-trips (Phase 4).

mod common;

use std::f64::consts::PI;

use cad_geom_curves::{Curve2, Frame, Point2};
use cad_kernel_3d::geom::{Curve2Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
use cad_kernel_3d::math::Mat4;
use cad_kernel_3d::ops::boolean::boolean_models;
use cad_kernel_3d::ops::extrude::extrude_from_input;
use cad_kernel_3d::ops::profile::{PolyLoop, PolyProfile};
use cad_kernel_3d::{
    export_step, extrude, geometry_check, import_step, transform_model, validate, ErrorCode,
    ExtrudeExtent,
};
use common::{assert_valid_solid, box_60_40_20};

fn line_seg(id: &str, a: Point2, b: Point2) -> ProfileSegmentDto {
    let curve = Curve2::line_from_points(a, b).unwrap();
    ProfileSegmentDto {
        id: id.into(),
        curve: Curve2Dto::from_curve2(&curve),
        range: Some([0.0, a.distance(b)]),
    }
}

fn box_through_hole() -> cad_kernel_3d::Model {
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
    .unwrap()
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

fn assert_round_trip(model: &cad_kernel_3d::Model, name: &str, volume: f64, faces: u32) {
    let step = export_step(model, Some(name)).expect("export");
    assert!(
        step.contains("MANIFOLD_SOLID_BREP") || step.contains("SHELL_BASED_SURFACE_MODEL"),
        "missing B-Rep entity"
    );
    assert!(step.contains("SI_UNIT(.MILLI.,.METRE.)"), "units must be mm");
    assert!(step.contains(name), "product name {name}");
    let imported = import_step(&step).expect("import");
    assert!(
        imported.model.bodies.iter().any(|b| b.name == name),
        "body name {name} got {:?}",
        imported.model.bodies.iter().map(|b| &b.name).collect::<Vec<_>>()
    );
    let v = validate(&imported.model);
    assert!(v.ok, "validator: {:?}", v.errors);
    let chk = geometry_check(&imported.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert_eq!(chk.face_count, faces, "face count");
    let tol = 1e-3 * volume.max(1.0);
    assert!(
        (chk.volume - volume).abs() < tol,
        "volume {} expected {volume}",
        chk.volume
    );
    assert_valid_solid(&imported.model, volume);
}

#[test]
fn export_box_is_ap214_mm_named_solid() {
    let m = box_60_40_20();
    let step = export_step(&m, Some("BoxBody")).unwrap();
    assert!(step.starts_with("ISO-10303-21;"));
    assert!(step.contains("AUTOMOTIVE_DESIGN"));
    assert!(step.contains("MANIFOLD_SOLID_BREP"));
    assert!(step.contains("CLOSED_SHELL"));
    assert!(step.contains("ADVANCED_FACE"));
    assert!(step.contains("FACE_OUTER_BOUND"));
    assert!(step.contains("EDGE_CURVE"));
    assert!(step.contains("ORIENTED_EDGE"));
    assert!(step.contains("PLANE"));
    assert!(step.contains("LINE"));
    assert!(step.contains("SI_UNIT(.MILLI.,.METRE.)"));
    assert!(step.contains("BoxBody"));
    assert!(!step.contains("B_SPLINE"));
}

#[test]
fn rust_round_trip_box() {
    assert_round_trip(&box_60_40_20(), "Box", 48_000.0, 6);
}

#[test]
fn rust_round_trip_box_with_hole() {
    let m = box_through_hole();
    let exact = 60.0 * 40.0 * 20.0 - PI * 25.0 * 20.0;
    assert_round_trip(&m, "BoxHole", exact, 7);
    let step = export_step(&m, Some("BoxHole")).unwrap();
    assert!(step.contains("CYLINDRICAL_SURFACE"));
    assert!(step.contains("CIRCLE"));
    assert!(step.contains("FACE_BOUND"));
}

#[test]
fn rust_round_trip_cylinder() {
    let m = exact_cylinder();
    let exact = PI * 100.0 * 20.0;
    assert_round_trip(&m, "Cylinder", exact, 3);
    let step = export_step(&m, Some("Cylinder")).unwrap();
    assert!(step.contains("CYLINDRICAL_SURFACE"));
    assert!(step.contains("CIRCLE"));
}

#[test]
fn occt_exported_boolean_cut_volume() {
    // OCCT writes FACE_BOUND (not FACE_OUTER_BOUND) and ADVANCED_FACE
    // same_sense=.F. on planes whose origin is not at pn=0. Inner walls of
    // a rectangular through-hole must subtract, not add, the tool volume.
    let step = include_str!("fixtures/occt-box-cut.step");
    let imported = import_step(step).expect("import OCCT cut");
    assert!(
        imported.model.bodies.iter().any(|b| b.name == "BooleanCut"),
        "product name, got {:?}",
        imported.model.bodies.iter().map(|b| &b.name).collect::<Vec<_>>()
    );
    let chk = geometry_check(&imported.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert_eq!(chk.face_count, 10);
    let expect = (60.0 * 40.0 - 20.0 * 20.0) * 20.0;
    assert!(
        (chk.volume - expect).abs() < 1e-3 * expect,
        "volume {} expected {expect}",
        chk.volume
    );
}

#[test]
fn rust_round_trip_boolean_cut() {
    let a = box_60_40_20();
    let tool = extrude(
        PolyProfile {
            frame: Frame::world_xy(),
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
    assert_round_trip(&cut, "BooleanCut", expect, geometry_check(&cut).unwrap().face_count);
}

#[test]
fn rust_round_trip_disjoint_union() {
    let a = box_60_40_20();
    let b = transform_model(&a, Mat4::translation(cad_geom_curves::Vec3::new(100.0, 0.0, 0.0)))
        .unwrap();
    let u = boolean_models("union", &a, &b).unwrap();
    let step = export_step(&u, Some("TwoBoxes")).unwrap();
    let imported = import_step(&step).unwrap();
    assert_valid_solid(&imported.model, 96_000.0);
}

#[test]
fn nurbs_face_is_structured_error() {
    let m = box_60_40_20();
    let step = export_step(&m, Some("Box")).unwrap();
    let bad = step.replacen("PLANE(", "B_SPLINE_SURFACE(", 1);
    let err = import_step(&bad).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(
        err.message.to_ascii_uppercase().contains("B_SPLINE")
            || err.message.to_ascii_lowercase().contains("nurbs"),
        "{}",
        err.message
    );
    assert!(!err.entities.is_empty());
}

#[test]
fn colour_and_assembly_are_warnings_not_corruption() {
    let m = box_60_40_20();
    let step = export_step(&m, Some("Box")).unwrap();
    let injected = step.replace(
        "ENDSEC;\nEND-ISO-10303-21;",
        "#99901=COLOUR_RGB('',1.,0.,0.);\n#99902=NEXT_ASSEMBLY_USAGE_OCCURRENCE('a','a','a',$,$,$);\nENDSEC;\nEND-ISO-10303-21;",
    );
    let imported = import_step(&injected).unwrap();
    assert!(imported.warnings.iter().any(|w| w.code == "colour"));
    assert!(imported.warnings.iter().any(|w| w.code == "assembly"));
    assert_valid_solid(&imported.model, 48_000.0);
}

#[test]
fn empty_model_export_fails() {
    let err = export_step(&cad_kernel_3d::Model::new(), None).unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
}

#[test]
fn eval_export_import_step() {
    use cad_kernel_3d::ops::{eval, Request, Response};
    let m = box_60_40_20();
    let Response::StepFile { step } = eval(Request::ExportStep {
        model: m.clone(),
        name: Some("EvalBox".into()),
    })
    .unwrap()
    else {
        panic!("expected step file");
    };
    assert!(step.contains("EvalBox"));
    let Response::StepImport { model, warnings: _ } =
        eval(Request::ImportStep { step, options: None }).unwrap()
    else {
        panic!("expected step import");
    };
    assert_valid_solid(&model, 48_000.0);
}

#[test]
fn sheet_exports_open_shell_when_present() {
    // A single planar face sheet: three vertices of a triangle.
    use cad_kernel_3d::ops::builder::ModelBuilder;
    use cad_kernel_3d::provenance::{Cap, FeatureRole, Provenance};
    use cad_geom_curves::{Point3, Vec3};
    let mut b = ModelBuilder::new();
    let prov_v = |i: &str| Provenance::Feature {
        feature_id: "sh".into(),
        source: Some(i.into()),
        role: FeatureRole::ProfileVertex {
            profile_vertex_id: i.into(),
        },
    };
    let v0 = b.add_vertex(Point3::new(0.0, 0.0, 0.0), prov_v("0"));
    let v1 = b.add_vertex(Point3::new(10.0, 0.0, 0.0), prov_v("1"));
    let v2 = b.add_vertex(Point3::new(0.0, 10.0, 0.0), prov_v("2"));
    let face_prov = Provenance::Feature {
        feature_id: "sh".into(),
        source: None,
        role: FeatureRole::Cap {
            which: Cap::Top,
        },
    };
    b.add_polygon_face(
        &[v0, v1, v2],
        Frame::from_origin_xy(Point3::ORIGIN, Vec3::X, Vec3::Y).unwrap(),
        face_prov,
        |i| Provenance::Feature {
            feature_id: "sh".into(),
            source: Some(format!("e{i}")),
            role: FeatureRole::ProfileEdge {
                profile_edge_id: format!("{i}"),
            },
        },
    )
    .unwrap();
    let sheet = b.finish_sheet().unwrap();
    let step = export_step(&sheet, Some("Triangle")).unwrap();
    assert!(step.contains("OPEN_SHELL") || step.contains("SHELL_BASED_SURFACE_MODEL"));
    assert!(step.contains("Triangle"));
    let imported = import_step(&step).unwrap();
    assert_eq!(imported.model.faces.len(), 1);
    assert!(!imported.model.sheets.is_empty() || !imported.model.solids.is_empty());
}
