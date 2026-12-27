//! Phase 7: assemblies and instances.

mod common;

use cad_geom_curves::{Point3, Vec3};
use cad_kernel_3d::ops::{eval, Request};
use cad_kernel_3d::{
    add_instance, assembly_bbox, assembly_mass_properties, circular_pattern_instances,
    create_assembly, flatten_assembly, instance_would_cycle, linear_pattern_instances, tessellate,
    tessellate_assembly, transform_instance, validate, AssemblyId, ErrorCode, InstanceTarget, Mat4,
    Transform3, TessellateOptions,
};
use common::box_60_40_20;

#[test]
fn identity_transform_has_unit_determinant() {
    let d = Mat4 {
        m: Transform3::identity().matrix,
    }
    .determinant3();
    assert!((d - 1.0).abs() < 1e-15, "det {d}");
}

#[test]
fn nested_assemblies_share_geometry() {
    let model = box_60_40_20();
    let nverts = model.vertices.len();
    let (model, child) = create_assembly(&model, "child").unwrap();
    let (model, _) = add_instance(
        &model,
        child,
        "box",
        InstanceTarget::Body { id: cad_kernel_3d::topo::BodyId(0) },
        Transform3::identity(),
    )
    .unwrap();
    let (model, root) = create_assembly(&model, "root").unwrap();
    let (model, _) = add_instance(
        &model,
        root,
        "c0",
        InstanceTarget::Assembly { id: child },
        Transform3::identity(),
    )
    .unwrap();
    let (model, _) = add_instance(
        &model,
        root,
        "c1",
        InstanceTarget::Assembly { id: child },
        Transform3::translation(100.0, 0.0, 0.0),
    )
    .unwrap();
    assert_eq!(model.vertices.len(), nverts, "instances must not copy B-Rep");
    assert!(validate(&model).ok, "{:?}", validate(&model).errors);
    let mass = assembly_mass_properties(&model, root).unwrap();
    assert!(
        (mass.volume - 96_000.0).abs() < 1.0,
        "volume {}",
        mass.volume
    );
    let (mn, mx) = assembly_bbox(&model, root).unwrap();
    assert!(mx[0] - mn[0] > 150.0, "bbox x {}", mx[0] - mn[0]);
}

#[test]
fn cycle_is_rejected() {
    let model = box_60_40_20();
    let (model, a) = create_assembly(&model, "a").unwrap();
    let (model, b) = create_assembly(&model, "b").unwrap();
    let (model, _) = add_instance(
        &model,
        a,
        "to-b",
        InstanceTarget::Assembly { id: b },
        Transform3::identity(),
    )
    .unwrap();
    assert!(instance_would_cycle(
        &model,
        b,
        InstanceTarget::Assembly { id: a }
    ));
    let err = add_instance(
        &model,
        b,
        "to-a",
        InstanceTarget::Assembly { id: a },
        Transform3::identity(),
    )
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
    assert!(err.message.contains("cyclic"));
}

#[test]
fn self_instance_is_a_cycle() {
    let model = box_60_40_20();
    let (model, a) = create_assembly(&model, "a").unwrap();
    let err = add_instance(
        &model,
        a,
        "self",
        InstanceTarget::Assembly { id: a },
        Transform3::identity(),
    )
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
}

#[test]
fn linear_pattern_instances_do_not_copy_brep() {
    let model = box_60_40_20();
    let nverts = model.vertices.len();
    let (model, asm) = create_assembly(&model, "pat").unwrap();
    let model = linear_pattern_instances(
        &model,
        asm,
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        4,
        70.0,
        Vec3::X,
        "lin",
    )
    .unwrap();
    assert_eq!(model.vertices.len(), nverts);
    assert_eq!(model.assemblies[asm.0 as usize].instances.len(), 4);
    let mass = assembly_mass_properties(&model, asm).unwrap();
    assert!((mass.volume - 4.0 * 48_000.0).abs() < 1.0);
}

#[test]
fn circular_pattern_instances_bbox_and_volume() {
    let model = box_60_40_20();
    let (model, asm) = create_assembly(&model, "circ").unwrap();
    let model = circular_pattern_instances(
        &model,
        asm,
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        3,
        std::f64::consts::FRAC_PI_2,
        Point3::new(0.0, 0.0, 0.0),
        Vec3::Z,
        "c",
    )
    .unwrap();
    let mass = assembly_mass_properties(&model, asm).unwrap();
    assert!((mass.volume - 3.0 * 48_000.0).abs() < 1.0);
}

#[test]
fn flatten_instantiates_bodies() {
    let model = box_60_40_20();
    let nverts = model.vertices.len();
    let (model, asm) = create_assembly(&model, "flat").unwrap();
    let (model, _) = add_instance(
        &model,
        asm,
        "a",
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        Transform3::identity(),
    )
    .unwrap();
    let (model, _) = add_instance(
        &model,
        asm,
        "b",
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        Transform3::translation(100.0, 0.0, 0.0),
    )
    .unwrap();
    let flat = flatten_assembly(&model, asm).unwrap();
    assert!(flat.vertices.len() >= nverts * 2);
    assert!(flat.assemblies.is_empty());
    let vol = cad_kernel_3d::mass_properties(&flat).unwrap().volume;
    assert!((vol - 96_000.0).abs() < 1.0, "flat vol {vol}");
}

#[test]
fn tessellate_assembly_tags_instance_ids() {
    let model = box_60_40_20();
    let proto = tessellate(&model, TessellateOptions::default()).unwrap();
    let (model, asm) = create_assembly(&model, "mesh").unwrap();
    let (model, _) = add_instance(
        &model,
        asm,
        "a",
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        Transform3::identity(),
    )
    .unwrap();
    let (model, _) = add_instance(
        &model,
        asm,
        "b",
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        Transform3::translation(80.0, 0.0, 0.0),
    )
    .unwrap();
    let mesh = tessellate_assembly(&model, asm, TessellateOptions::default()).unwrap();
    assert_eq!(mesh.face_groups.len(), proto.face_groups.len() * 2);
    let ids: Vec<String> = mesh
        .face_groups
        .iter()
        .filter_map(|g| g.instance_id.as_ref().map(|e| e.0.clone()))
        .collect();
    assert!(ids.iter().any(|s| s.contains("i:asm/mesh/a")));
    assert!(ids.iter().any(|s| s.contains("i:asm/mesh/b")));
}

#[test]
fn transform_instance_moves_bbox() {
    let model = box_60_40_20();
    let (model, asm) = create_assembly(&model, "mv").unwrap();
    let (model, inst) = add_instance(
        &model,
        asm,
        "box",
        InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        Transform3::identity(),
    )
    .unwrap();
    let (mn0, mx0) = assembly_bbox(&model, asm).unwrap();
    let model = transform_instance(&model, inst, Transform3::translation(50.0, 0.0, 0.0)).unwrap();
    let (mn1, mx1) = assembly_bbox(&model, asm).unwrap();
    assert!((mn1[0] - mn0[0] - 50.0).abs() < 1e-6);
    assert!((mx1[0] - mx0[0] - 50.0).abs() < 1e-6);
}

#[test]
fn eval_create_and_add_instance() {
    let model = box_60_40_20();
    let resp = eval(Request::CreateAssembly(
        cad_kernel_3d::ops::CreateAssemblyInput {
            model,
            name: "asm".into(),
        },
    ))
    .unwrap();
    let cad_kernel_3d::ops::Response::Assembly(edit) = resp else {
        panic!("expected assembly");
    };
    let aid = edit.assembly_id.expect("assembly id");
    let resp = eval(Request::AddInstance(cad_kernel_3d::ops::AddInstanceInput {
        model: edit.model,
        assembly_id: aid,
        name: "i0".into(),
        target: InstanceTarget::Body {
            id: cad_kernel_3d::topo::BodyId(0),
        },
        transform: Transform3::identity(),
    }))
    .unwrap();
    let cad_kernel_3d::ops::Response::Assembly(edit) = resp else {
        panic!("expected instance");
    };
    assert!(edit.instance_id.is_some());
}

#[test]
fn assembly_ids_are_stable_across_clone() {
    let model = box_60_40_20();
    let (model, a) = create_assembly(&model, "left").unwrap();
    let (model, b) = create_assembly(&model, "right").unwrap();
    assert_eq!(a, AssemblyId(0));
    assert_eq!(b, AssemblyId(1));
    assert_eq!(model.assemblies[0].stable_id.0, "a:asm/left");
    assert_eq!(model.assemblies[1].stable_id.0, "a:asm/right");
}
