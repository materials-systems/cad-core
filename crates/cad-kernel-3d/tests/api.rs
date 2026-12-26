//! Version / capability API (Phase 2 operations list).

use cad_kernel_3d::{capabilities, version, API_VERSION};

#[test]
fn reports_api_version_two() {
    let v = version();
    assert_eq!(v.api, API_VERSION);
    assert_eq!(v.api, 2);
    assert_eq!(v.crate_version, env!("CARGO_PKG_VERSION"));
}

#[test]
fn reports_phase_2_operations() {
    let caps = capabilities();
    for op in [
        "extrude",
        "revolve",
        "transform",
        "mirror",
        "linear_pattern",
        "circular_pattern",
        "boolean",
        "offset_face",
        "move_face",
        "move_edge",
        "face_frame",
        "tessellate",
        "mass_properties",
        "geometry_check",
        "serialize",
    ] {
        assert!(caps.iter().any(|c| c == op), "missing capability {op}");
    }
    assert!(!caps.iter().any(|c| c.contains("fillet")));
    assert!(!caps.iter().any(|c| c.contains("step")));
}
