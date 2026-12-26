//! Tagged `ops::eval` request JSON (WASM/native).

use cad_kernel_3d::ops::{eval, Request};
use cad_kernel_3d::{geometry_check, validate};

#[test]
fn eval_extrude_box_from_json() {
    let req: Request = serde_json::from_str(
        r#"{
          "op": "extrude",
          "args": {
            "feature_id": "extrude-1",
            "profile": {
              "frame": {
                "origin": [0, 0, 0],
                "x_dir": [1, 0, 0],
                "y_dir": [0, 1, 0],
                "z_dir": [0, 0, 1]
              },
              "outer": {
                "points": [[0, 0], [60, 0], [60, 40], [0, 40]]
              }
            },
            "extent": { "kind": "blind", "depth": 20, "offset": 0 }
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
    assert!((chk.volume - 48_000.0).abs() < 1e-3);
    assert!(chk.watertight);
}

fn extruded_box() -> cad_kernel_3d::Model {
    let req: Request = serde_json::from_str(
        r#"{
          "op": "extrude",
          "args": {
            "feature_id": "extrude-1",
            "profile": {
              "frame": {
                "origin": [0, 0, 0],
                "x_dir": [1, 0, 0],
                "y_dir": [0, 1, 0],
                "z_dir": [0, 0, 1]
              },
              "outer": { "points": [[0, 0], [60, 0], [60, 40], [0, 40]] }
            },
            "extent": { "kind": "blind", "depth": 20, "offset": 0 }
          }
        }"#,
    )
    .unwrap();
    match eval(req).unwrap() {
        cad_kernel_3d::ops::Response::Model { model } => model,
        _ => panic!("expected model"),
    }
}

fn edit_of(resp: cad_kernel_3d::ops::Response) -> cad_kernel_3d::ops::EditResult {
    match resp {
        cad_kernel_3d::ops::Response::Edit(r) => r,
        other => panic!("expected edit, got {other:?}"),
    }
}

#[test]
fn eval_chamfer_and_shell_via_tagged_request() {
    let model = extruded_box();
    let edge = model
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("lateral"))
        .unwrap()
        .stable_id
        .0
        .clone();
    let chamfer = serde_json::json!({
        "op": "chamfer",
        "args": {
            "model": model,
            "edge_ids": [edge],
            "distance": 5.0,
            "feature_id": "ch-eval"
        }
    });
    let req: Request = serde_json::from_value(chamfer).unwrap();
    let r = edit_of(eval(req).unwrap());
    assert!(validate(&r.model).ok);
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight);
    assert!((chk.volume - (48_000.0 - 0.5 * 5.0 * 5.0 * 20.0)).abs() < 1e-3);
    assert!(r
        .id_map
        .faces
        .iter()
        .any(|(_, n)| n.contains("chamfer") || n.contains("ch-eval")));

    let shell = serde_json::json!({
        "op": "shell",
        "args": {
            "model": extruded_box(),
            "thickness": 2.0,
            "direction": "inward",
            "open_face_ids": [],
            "feature_id": "sh-eval"
        }
    });
    let req: Request = serde_json::from_value(shell).unwrap();
    let r = edit_of(eval(req).unwrap());
    let chk = geometry_check(&r.model).unwrap();
    assert!(chk.watertight);
    assert!((chk.volume - 15_744.0).abs() < 1.0);
}

#[test]
fn eval_fillet_corner_blend_is_unsupported() {
    let model = extruded_box();
    let lateral = model
        .edges
        .iter()
        .find(|e| e.stable_id.as_str().contains("lateral"))
        .unwrap();
    let corner = lateral.start;
    let other = model
        .edges
        .iter()
        .find(|o| o.stable_id != lateral.stable_id && (o.start == corner || o.end == corner))
        .unwrap();
    let req = serde_json::json!({
        "op": "fillet",
        "args": {
            "model": model,
            "edge_ids": [lateral.stable_id.0.clone(), other.stable_id.0.clone()],
            "radius": 2.0,
            "feature_id": "fil-c"
        }
    });
    let req: Request = serde_json::from_value(req).unwrap();
    let err = eval(req).unwrap_err();
    assert_eq!(err.code, cad_kernel_3d::ErrorCode::Unsupported);
    assert!(!err.entities.is_empty());
}
