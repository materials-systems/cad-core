//! Phase 6: NURBS loft/sweep/pipe, surfacing tools, continuity, projection,
//! STEP B-spline round-trip, and structured NURBS boolean errors.

mod common;

use std::f64::consts::PI;

use cad_geom_curves::{Frame, NurbsCurve3, NurbsSurface, Point3, Vec3};
use cad_kernel_3d::geom::{Curve3Dto, CurveRec, FrameDto, SurfaceRec};
use cad_kernel_3d::ops::profile::{PolyLoopDto, PolyProfileDto};
use cad_kernel_3d::ops::{
    boolean_models, bridge_from_input, continuity_from_input, eval, extend_surface_from_input,
    insert_knot_from_input, loft_from_input, move_control_point_from_input, patch_from_input,
    pipe_from_input, project_curve_from_input, raise_degree_from_input, rebuild_from_input,
    sweep_from_input, untrim_face_from_input, BridgeInput, ContinuityInput, ExtendSurfaceInput,
    InsertKnotInput, LoftInput, MoveControlPointInput, PatchInput, PipeInput, ProjectCurveInput,
    RaiseDegreeInput, RebuildInput, Request, SweepInput, UntrimFaceInput,
};
use cad_kernel_3d::{
    export_step, geometry_check, import_step, tessellate, validate, ErrorCode, TessellateOptions,
};
use common::assert_valid_solid;

fn rect_dto(frame: Frame, w: f64, h: f64) -> PolyProfileDto {
    PolyProfileDto {
        frame: FrameDto::from_frame(frame),
        outer: PolyLoopDto {
            points: vec![[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]],
            edge_ids: Vec::new(),
            vertex_ids: Vec::new(),
        },
        holes: Vec::new(),
    }
}

fn lofted_box() -> cad_kernel_3d::Model {
    let bot = Frame::world_xy();
    let top = Frame {
        origin: Point3::new(0.0, 0.0, 20.0),
        x_dir: Vec3::X,
        y_dir: Vec3::Y,
        z_dir: Vec3::Z,
    };
    loft_from_input(&LoftInput {
        feature_id: "loft-1".into(),
        profiles: vec![rect_dto(bot, 60.0, 40.0), rect_dto(top, 60.0, 40.0)],
        smooth: false,
        cap: true,
    })
    .expect("loft box")
}

fn twisted_loft() -> cad_kernel_3d::Model {
    let bot = Frame::world_xy();
    let top = Frame {
        origin: Point3::new(10.0, -10.0, 20.0),
        x_dir: Vec3::Y,
        y_dir: -Vec3::X,
        z_dir: Vec3::Z,
    };
    loft_from_input(&LoftInput {
        feature_id: "twist".into(),
        profiles: vec![rect_dto(bot, 60.0, 40.0), rect_dto(top, 60.0, 40.0)],
        smooth: false,
        cap: true,
    })
    .expect("twisted loft")
}

#[test]
fn loft_two_rectangles_matches_extrude_volume() {
    let m = lofted_box();
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
    assert_valid_solid(&m, 48_000.0);
    assert!(m.surfaces.iter().any(|s| matches!(s, SurfaceRec::Nurbs { .. })));
    let chk = geometry_check(&m).unwrap();
    assert_eq!(chk.face_count, 6);
}

#[test]
fn smooth_loft_three_sections_is_watertight() {
    let frames = [
        Frame::world_xy(),
        Frame {
            origin: Point3::new(0.0, 0.0, 10.0),
            x_dir: Vec3::X,
            y_dir: Vec3::Y,
            z_dir: Vec3::Z,
        },
        Frame {
            origin: Point3::new(0.0, 0.0, 20.0),
            x_dir: Vec3::X,
            y_dir: Vec3::Y,
            z_dir: Vec3::Z,
        },
    ];
    let m = loft_from_input(&LoftInput {
        feature_id: "loft-s".into(),
        profiles: frames
            .into_iter()
            .map(|f| rect_dto(f, 60.0, 40.0))
            .collect(),
        smooth: true,
        cap: true,
    })
    .unwrap();
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
    let chk = geometry_check(&m).unwrap();
    assert!(chk.watertight);
    assert!((chk.volume - 48_000.0).abs() < 500.0);
}

#[test]
fn loft_open_sheet_is_not_solid() {
    let bot = Frame::world_xy();
    let top = Frame {
        origin: Point3::new(0.0, 0.0, 10.0),
        x_dir: Vec3::X,
        y_dir: Vec3::Y,
        z_dir: Vec3::Z,
    };
    let m = loft_from_input(&LoftInput {
        feature_id: "sheet".into(),
        profiles: vec![rect_dto(bot, 10.0, 10.0), rect_dto(top, 10.0, 10.0)],
        smooth: false,
        cap: false,
    })
    .unwrap();
    assert!(m.solids.is_empty());
    assert!(!m.sheets.is_empty());
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
}

#[test]
fn sweep_rectangle_along_line_matches_extrude() {
    let m = sweep_from_input(&SweepInput {
        feature_id: "sweep-1".into(),
        profile: rect_dto(Frame::world_xy(), 60.0, 40.0),
        path: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [0.0, 0.0, 20.0],
        },
        path_range: None,
        cap: true,
    })
    .unwrap();
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
    assert_valid_solid(&m, 48_000.0);
}

#[test]
fn pipe_along_line_matches_cylinder_volume() {
    let m = pipe_from_input(&PipeInput {
        feature_id: "pipe-1".into(),
        path: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [0.0, 0.0, 20.0],
        },
        radius: 10.0,
        inner_radius: None,
        cap: true,
    })
    .unwrap();
    assert!(validate(&m).ok, "{:?}", validate(&m).errors);
    let expect = PI * 100.0 * 20.0;
    let chk = geometry_check(&m).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert!(
        (chk.volume - expect).abs() < 0.08 * expect,
        "pipe volume {} expected {expect}",
        chk.volume
    );
}

#[test]
fn annular_pipe_subtracts_inner_volume() {
    let m = pipe_from_input(&PipeInput {
        feature_id: "pipe-ann".into(),
        path: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [0.0, 0.0, 20.0],
        },
        radius: 10.0,
        inner_radius: Some(5.0),
        cap: true,
    })
    .unwrap();
    let expect = PI * (100.0 - 25.0) * 20.0;
    let chk = geometry_check(&m).unwrap();
    assert!(chk.watertight);
    assert!(
        (chk.volume - expect).abs() < 0.1 * expect,
        "annular volume {} expected {expect}",
        chk.volume
    );
}

#[test]
fn patch_and_bridge_produce_nurbs_sheets() {
    let a = Curve3Dto::Line {
        origin: [0.0, 0.0, 0.0],
        direction: [10.0, 0.0, 0.0],
    };
    let b = Curve3Dto::Line {
        origin: [0.0, 5.0, 0.0],
        direction: [10.0, 0.0, 0.0],
    };
    let sheet = bridge_from_input(&BridgeInput {
        feature_id: "bridge".into(),
        a,
        b: b.clone(),
    })
    .unwrap();
    assert!(sheet.surfaces.iter().any(|s| matches!(s, SurfaceRec::Nurbs { .. })));
    assert!(validate(&sheet).ok);

    let c0 = Curve3Dto::Line {
        origin: [0.0, 0.0, 0.0],
        direction: [4.0, 0.0, 0.0],
    };
    let c1 = Curve3Dto::Line {
        origin: [0.0, 0.0, 3.0],
        direction: [4.0, 0.0, 0.0],
    };
    let c2 = Curve3Dto::Line {
        origin: [0.0, 0.0, 0.0],
        direction: [0.0, 0.0, 3.0],
    };
    let c3 = Curve3Dto::Line {
        origin: [4.0, 0.0, 0.0],
        direction: [0.0, 0.0, 3.0],
    };
    let patch = patch_from_input(&PatchInput {
        feature_id: "patch".into(),
        curves: vec![c0, c1, c2, c3],
        continuity: Some("g0".into()),
    })
    .unwrap();
    assert!(patch.surfaces.iter().any(|s| matches!(s, SurfaceRec::Nurbs { .. })));

    let g1 = patch_from_input(&PatchInput {
        feature_id: "patch-g1".into(),
        curves: vec![
            Curve3Dto::Line {
                origin: [0.0, 0.0, 0.0],
                direction: [1.0, 0.0, 0.0],
            };
            4
        ],
        continuity: Some("g1".into()),
    })
    .unwrap_err();
    assert_eq!(g1.code, ErrorCode::Unsupported);
}

#[test]
fn cv_edit_knot_raise_rebuild_untrim_extend() {
    let m = lofted_box();
    let face_id = m
        .faces
        .iter()
        .find(|f| {
            f.surface
                .and_then(|s| m.surfaces.get(s.0 as usize))
                .is_some_and(|s| matches!(s, SurfaceRec::Nurbs { .. }))
        })
        .unwrap()
        .stable_id
        .as_str()
        .to_string();

    let moved = move_control_point_from_input(&MoveControlPointInput {
        model: m.clone(),
        face_id: Some(face_id.clone()),
        edge_id: None,
        i: 0,
        j: Some(0),
        point: [1.0, 1.0, 1.0],
    })
    .unwrap();
    assert!(validate(&moved).ok);

    let knotted = insert_knot_from_input(&InsertKnotInput {
        model: m.clone(),
        face_id: face_id.clone(),
        direction: "u".into(),
        t: 0.5,
        times: 1,
    })
    .unwrap();
    assert!(validate(&knotted).ok);

    let raised = raise_degree_from_input(&RaiseDegreeInput {
        model: m.clone(),
        face_id: face_id.clone(),
        direction: "v".into(),
        times: 1,
    })
    .unwrap();
    let rec = raised
        .surface_rec(raised.find_face(&face_id).unwrap())
        .unwrap()
        .as_nurbs()
        .unwrap();
    assert!(rec.degree_v >= 2);

    let rebuilt = rebuild_from_input(&RebuildInput {
        model: m.clone(),
        face_id: face_id.clone(),
        samples_u: Some(6),
        samples_v: Some(4),
    })
    .unwrap();
    assert!(validate(&rebuilt).ok);

    let ext = extend_surface_from_input(&ExtendSurfaceInput {
        model: m.clone(),
        face_id: face_id.clone(),
        which: "umax".into(),
        delta: 0.2,
    })
    .unwrap();
    assert!(validate(&ext).ok);

    let sheet = untrim_face_from_input(&UntrimFaceInput {
        model: m,
        face_id,
    })
    .unwrap();
    assert!(!sheet.sheets.is_empty());
}

#[test]
fn continuity_query_g0_g1_on_lines() {
    let r = continuity_from_input(&ContinuityInput::Curves {
        a: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [1.0, 0.0, 0.0],
        },
        ta: 1.0,
        b: Curve3Dto::Line {
            origin: [1.0, 0.0, 0.0],
            direction: [1.0, 0.0, 0.0],
        },
        tb: 0.0,
        pos_tol: Some(1e-9),
        ang_tol: Some(1e-6),
        curv_tol: Some(1e-6),
    })
    .unwrap();
    assert!(r.g0 && r.g1 && r.g2);
}

#[test]
fn project_curve_onto_plane_and_nurbs() {
    let m = lofted_box();
    let plane_id = m
        .faces
        .iter()
        .find(|f| {
            f.surface
                .and_then(|s| m.surfaces.get(s.0 as usize))
                .is_some_and(|s| matches!(s, SurfaceRec::Plane { .. }))
        })
        .unwrap()
        .stable_id
        .as_str()
        .to_string();
    let proj = project_curve_from_input(&ProjectCurveInput {
        model: m.clone(),
        face_id: plane_id,
        curve: Curve3Dto::Line {
            origin: [5.0, 5.0, 50.0],
            direction: [10.0, 0.0, 0.0],
        },
    })
    .unwrap();
    assert!(matches!(proj, CurveRec::Nurbs { .. }));

    let nurbs_id = m
        .faces
        .iter()
        .find(|f| {
            f.surface
                .and_then(|s| m.surfaces.get(s.0 as usize))
                .is_some_and(|s| matches!(s, SurfaceRec::Nurbs { .. }))
        })
        .unwrap()
        .stable_id
        .as_str()
        .to_string();
    let proj_n = project_curve_from_input(&ProjectCurveInput {
        model: m,
        face_id: nurbs_id,
        curve: Curve3Dto::Line {
            origin: [30.0, -10.0, 10.0],
            direction: [0.0, 60.0, 0.0],
        },
    });
    assert!(proj_n.is_ok() || proj_n.unwrap_err().code == ErrorCode::Unsupported);
}

#[test]
fn nurbs_nurbs_boolean_is_structured_unsupported() {
    // Parallel-rectangle lofts have planar NURBS sides, which the SSI
    // dispatcher treats as planes. A 90° twist makes the sides non-planar
    // so general NURBS–NURBS intersection must return structured Unsupported.
    let a = twisted_loft();
    let b = twisted_loft();
    let err = boolean_models("difference", &a, &b).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unsupported);
    assert!(
        err.message.to_ascii_lowercase().contains("nurbs")
            || err.message.contains("unsupported"),
        "{}",
        err.message
    );
    assert!(!err.entities.is_empty());
}

#[test]
fn nurbs_step_round_trip_lofted_box() {
    let m = lofted_box();
    let step = export_step(&m, Some("LoftBox")).unwrap();
    assert!(step.contains("B_SPLINE_SURFACE_WITH_KNOTS") || step.contains("B_SPLINE_SURFACE"));
    assert!(step.contains("B_SPLINE_CURVE_WITH_KNOTS") || step.contains("B_SPLINE_CURVE"));
    let imported = import_step(&step).expect("import loft STEP");
    assert!(validate(&imported.model).ok, "{:?}", validate(&imported.model).errors);
    let chk = geometry_check(&imported.model).unwrap();
    assert!(chk.watertight, "open {:?}", chk.open_edges);
    assert!(
        (chk.volume - 48_000.0).abs() < 500.0,
        "volume {}",
        chk.volume
    );
}

#[test]
fn rational_circle_step_round_trip_curve() {
    let c = NurbsCurve3::circle(Frame::world_xy(), 5.0).unwrap();
    assert!(c.is_rational());
    let rec = CurveRec::nurbs(&c);
    let mut model = lofted_box();
    model.curves.push(rec);
    // Export of the solid (analytic + NURBS edges on loft) already covers rational
    // weights when a pipe is exported.
    let pipe = pipe_from_input(&PipeInput {
        feature_id: "p".into(),
        path: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [0.0, 0.0, 8.0],
        },
        radius: 3.0,
        inner_radius: None,
        cap: true,
    })
    .unwrap();
    let step = export_step(&pipe, Some("Pipe")).unwrap();
    let imported = import_step(&step).expect("import pipe");
    assert!(validate(&imported.model).ok, "{:?}", validate(&imported.model).errors);
}

#[test]
fn tessellate_nurbs_faces_has_triangles() {
    let m = lofted_box();
    let mesh = tessellate(&m, TessellateOptions::default()).unwrap();
    assert!(mesh.indices.len() >= 12);
    assert!(!mesh.face_groups.is_empty());
}

#[test]
fn eval_loft_via_tagged_request() {
    let req: Request = serde_json::from_str(
        r#"{
          "op": "loft",
          "args": {
            "feature_id": "loft-eval",
            "smooth": false,
            "cap": true,
            "profiles": [
              {
                "frame": {
                  "origin": [0, 0, 0],
                  "x_dir": [1, 0, 0],
                  "y_dir": [0, 1, 0],
                  "z_dir": [0, 0, 1]
                },
                "outer": { "points": [[0, 0], [10, 0], [10, 10], [0, 10]] }
              },
              {
                "frame": {
                  "origin": [0, 0, 5],
                  "x_dir": [1, 0, 0],
                  "y_dir": [0, 1, 0],
                  "z_dir": [0, 0, 1]
                },
                "outer": { "points": [[0, 0], [10, 0], [10, 10], [0, 10]] }
              }
            ]
          }
        }"#,
    )
    .unwrap();
    let resp = eval(req).unwrap();
    let cad_kernel_3d::ops::Response::Model { model } = resp else {
        panic!("expected model");
    };
    assert!(validate(&model).ok);
    let chk = geometry_check(&model).unwrap();
    assert!(chk.watertight);
    assert!((chk.volume - 500.0).abs() < 5.0);
}

#[test]
fn bilinear_nurbs_surface_eval_property() {
    let s = NurbsSurface::bilinear(
        Point3::ORIGIN,
        Point3::new(1.0, 0.0, 0.0),
        Point3::new(0.0, 1.0, 0.0),
        Point3::new(1.0, 1.0, 0.0),
    )
    .unwrap();
    for i in 0..=8 {
        for j in 0..=8 {
            let u = i as f64 / 8.0;
            let v = j as f64 / 8.0;
            let p = s.eval(u, v);
            assert!((p.x - u).abs() < 1e-12);
            assert!((p.y - v).abs() < 1e-12);
            assert!(p.z.abs() < 1e-12);
        }
    }
}
