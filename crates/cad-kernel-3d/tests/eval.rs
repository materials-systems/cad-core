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
