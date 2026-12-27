//! Real-world STEP stress: clean-room Apache-2.0 fixtures, import → heal →
//! tessellate → export → import round-trip.
//!
//! Write (or refresh) committed files:
//! `WRITE_STEP_STRESS=1 cargo test -p cad-kernel-3d --test step_stress -- --ignored`

mod common;

use std::f64::consts::PI;
use std::path::PathBuf;

use cad_geom_curves::{Curve2, Frame, Point2, Vec3};
use cad_kernel_3d::geom::{Curve2Dto, Curve3Dto, CurveProfileDto, FrameDto, ProfileSegmentDto};
use cad_kernel_3d::math::Mat4;
use cad_kernel_3d::ops::boolean::boolean_models;
use cad_kernel_3d::ops::builder::append_model;
use cad_kernel_3d::ops::extrude::extrude_from_input;
use cad_kernel_3d::ops::nurbs::loft_from_input;
use cad_kernel_3d::ops::nurbs::pipe_from_input;
use cad_kernel_3d::ops::profile::{PolyLoopDto, PolyProfileDto};
use cad_kernel_3d::topo::{Body, BodyKind, SolidId};
use cad_kernel_3d::{add_instance, create_assembly, InstanceTarget, Transform3};
use cad_kernel_3d::{
    export_step, extrude, flatten_assembly, geometry_check, heal_model, import_step,
    import_step_with_options, mesh_manifold, tessellate, transform_model, validate, ExtrudeExtent,
    HealOptions, LoftInput, PipeInput, StepImportOptions, TessellateOptions,
};
use common::{box_60_40_20, rect_profile};

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/step-stress")
}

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

fn cylinder() -> cad_kernel_3d::Model {
    extrude_from_input(&cad_kernel_3d::ops::ExtrudeInput {
        feature_id: "cyl".into(),
        profile: None,
        curve_profile: Some(CurveProfileDto {
            frame: FrameDto::from_frame(Frame::world_xy()),
            outer: vec![ProfileSegmentDto {
                id: "c0".into(),
                curve: Curve2Dto::from_curve2(&Curve2::circle(Point2::ORIGIN, 10.0).unwrap()),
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

fn rect_dto(z: f64, w: f64, h: f64) -> PolyProfileDto {
    PolyProfileDto {
        frame: FrameDto {
            origin: [0.0, 0.0, z],
            x_dir: [1.0, 0.0, 0.0],
            y_dir: [0.0, 1.0, 0.0],
            z_dir: [0.0, 0.0, 1.0],
        },
        outer: PolyLoopDto {
            points: vec![[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]],
            edge_ids: Vec::new(),
            vertex_ids: Vec::new(),
        },
        holes: Vec::new(),
    }
}

struct Fixture {
    name: &'static str,
    step: String,
    expect_volume: Option<f64>,
    vol_tol: f64,
}

fn two_body_boxes() -> cad_kernel_3d::Model {
    let mut a = box_60_40_20();
    if let Some(b) = a.bodies.first_mut() {
        b.name = "BlockA".into();
    }
    let mut b = transform_model(
        &extrude(
            rect_profile(20.0, 16.0),
            ExtrudeExtent::Blind {
                depth: 12.0,
                offset: 0.0,
            },
            "b",
        )
        .unwrap(),
        Mat4::translation(Vec3::new(80.0, 0.0, 0.0)),
    )
    .unwrap();
    if let Some(body) = b.bodies.first_mut() {
        body.name = "BlockB".into();
    }
    let mut combined = append_model(&a, &b).unwrap();
    combined.bodies = vec![
        Body {
            kind: BodyKind::Solid,
            solids: vec![SolidId(0)],
            sheets: Vec::new(),
            name: "BlockA".into(),
        },
        Body {
            kind: BodyKind::Solid,
            solids: vec![SolidId(1)],
            sheets: Vec::new(),
            name: "BlockB".into(),
        },
    ];
    combined
}

fn flattened_assembly() -> cad_kernel_3d::Model {
    let model = box_60_40_20();
    let (model, asm) = create_assembly(&model, "asm").unwrap();
    let body = cad_kernel_3d::topo::BodyId(0);
    let (model, _) = add_instance(
        &model,
        asm,
        "i0",
        InstanceTarget::Body { id: body },
        Transform3::identity(),
    )
    .unwrap();
    let (model, _) = add_instance(
        &model,
        asm,
        "i1",
        InstanceTarget::Body { id: body },
        Transform3::translation(80.0, 0.0, 0.0),
    )
    .unwrap();
    flatten_assembly(&model, asm).unwrap()
}

fn gappy_box_step(clean: &str) -> String {
    // Nudge a CARTESIAN_POINT by 0.4 µm — above MODEL_TOL (1e-6 mm) so strict
    // import sees a gap, below SEW_TOL (1e-3 mm) so heal_body can sew it.
    let needle = "CARTESIAN_POINT('',(0.,0.,0.))";
    let repl = "CARTESIAN_POINT('',(0.0004,0.,0.))";
    if clean.contains(needle) {
        clean.replacen(needle, repl, 1)
    } else {
        clean.replace("(0.,0.,0.)", "(0.0004,0.,0.)")
    }
}

fn make_fixtures() -> Vec<Fixture> {
    let boxm = box_60_40_20();
    let hole = box_through_hole();
    let cyl = cylinder();
    let cut = {
        let tool = transform_model(
            &extrude(
                rect_profile(20.0, 20.0),
                ExtrudeExtent::Blind {
                    depth: 20.0,
                    offset: 0.0,
                },
                "tool",
            )
            .unwrap(),
            Mat4::translation(Vec3::new(20.0, 10.0, 0.0)),
        )
        .unwrap();
        boolean_models("difference", &boxm, &tool).unwrap()
    };
    let loft = loft_from_input(&LoftInput {
        feature_id: "loft".into(),
        profiles: vec![rect_dto(0.0, 60.0, 40.0), rect_dto(20.0, 50.0, 30.0)],
        smooth: true,
        cap: true,
    })
    .unwrap();
    let pipe = pipe_from_input(&PipeInput {
        feature_id: "pipe".into(),
        path: Curve3Dto::Line {
            origin: [0.0, 0.0, 0.0],
            direction: [0.0, 40.0, 10.0],
        },
        radius: 6.0,
        inner_radius: Some(3.0),
        cap: true,
    })
    .unwrap();
    let two = two_body_boxes();
    let asm = flattened_assembly();
    let box_step = export_step(&boxm, Some("Box")).unwrap();

    vec![
        Fixture {
            name: "box-60x40x20.step",
            step: box_step.clone(),
            expect_volume: Some(48_000.0),
            vol_tol: 1.0,
        },
        Fixture {
            name: "box-through-hole-d10.step",
            step: export_step(&hole, Some("BoxHole")).unwrap(),
            expect_volume: Some(48_000.0 - 500.0 * PI),
            vol_tol: 1.0,
        },
        Fixture {
            name: "cylinder.step",
            step: export_step(&cyl, Some("Cylinder")).unwrap(),
            expect_volume: Some(PI * 100.0 * 20.0),
            vol_tol: 1.0,
        },
        Fixture {
            name: "boolean-cut.step",
            step: export_step(&cut, Some("BooleanCut")).unwrap(),
            expect_volume: Some(40_000.0),
            vol_tol: 1.0,
        },
        Fixture {
            name: "nurbs-loft.step",
            step: export_step(&loft, Some("NurbsLoft")).unwrap(),
            expect_volume: None,
            vol_tol: 50.0,
        },
        Fixture {
            name: "annular-pipe.step",
            step: export_step(&pipe, Some("AnnularPipe")).unwrap(),
            expect_volume: None,
            vol_tol: 80.0,
        },
        Fixture {
            name: "two-body-boxes.step",
            step: export_step(&two, Some("TwoBody")).unwrap(),
            expect_volume: Some(48_000.0 + 20.0 * 16.0 * 12.0),
            vol_tol: 2.0,
        },
        Fixture {
            name: "flattened-assembly.step",
            step: export_step(&asm, Some("AsmFlat")).unwrap(),
            expect_volume: Some(96_000.0),
            vol_tol: 2.0,
        },
        Fixture {
            name: "gappy-box.step",
            step: gappy_box_step(&box_step),
            expect_volume: Some(48_000.0),
            vol_tol: 50.0,
        },
    ]
}

fn round_trip(step: &str, heal: bool) -> cad_kernel_3d::Model {
    let imported = import_step_with_options(step, &StepImportOptions { heal })
        .unwrap_or_else(|e| panic!("import: {e}"));
    let mut model = imported.model;
    if heal {
        let _ = heal_model(&mut model, HealOptions::default());
    }
    let v = validate(&model);
    assert!(v.ok, "validate after import: {:?}", v.errors);
    let mesh = tessellate(
        &model,
        TessellateOptions {
            chord_tol_mm: 0.3,
            angle_tol_rad: 0.15,
        },
    )
    .expect("tessellate");
    assert!(
        mesh.indices.len() >= 3,
        "tessellation produced no triangles"
    );
    let man = mesh_manifold(&mesh, 1e-3);
    if !model.solids.is_empty() {
        assert!(
            man.non_manifold_edges == 0,
            "non-manifold tessellation {man:?}"
        );
    }
    let exported = export_step(&model, Some("RoundTrip")).expect("export");
    let again = import_step(&exported).expect("re-import");
    assert!(
        validate(&again.model).ok,
        "re-import validate: {:?}",
        validate(&again.model).errors
    );
    again.model
}

#[test]
fn step_stress_generated_round_trips() {
    for fx in make_fixtures() {
        let model = round_trip(&fx.step, fx.name.contains("gappy"));
        if let Some(expect) = fx.expect_volume {
            let chk = geometry_check(&model).expect("check");
            assert!(
                (chk.volume - expect).abs() <= fx.vol_tol,
                "{} volume {} expected {expect} ±{}",
                fx.name,
                chk.volume,
                fx.vol_tol
            );
        }
    }
}

#[test]
fn committed_step_stress_files_round_trip() {
    let dir = fixtures_dir();
    assert!(
        dir.exists(),
        "missing STEP stress fixtures at {} — run WRITE_STEP_STRESS=1 cargo test -p cad-kernel-3d --test step_stress write_step_stress_fixtures -- --ignored --nocapture",
        dir.display()
    );
    let mut seen = 0usize;
    for fx in make_fixtures() {
        let path = dir.join(fx.name);
        if !path.exists() {
            continue;
        }
        seen += 1;
        let step = std::fs::read_to_string(&path).unwrap();
        assert!(step.contains("ISO-10303-21"), "{} is not STEP", fx.name);
        let heal = fx.name.contains("gappy");
        let model = round_trip(&step, heal);
        if let Some(expect) = fx.expect_volume {
            let chk = geometry_check(&model).expect("check");
            assert!(
                (chk.volume - expect).abs() <= fx.vol_tol.max(50.0),
                "{} file volume {} expected {expect}",
                fx.name,
                chk.volume
            );
        }
    }
    assert!(seen >= 6, "expected committed STEP fixtures, saw {seen}");
}

#[test]
#[ignore]
fn write_step_stress_fixtures() {
    let dir = fixtures_dir();
    std::fs::create_dir_all(&dir).unwrap();
    for fx in make_fixtures() {
        std::fs::write(dir.join(fx.name), fx.step).unwrap();
    }
}
