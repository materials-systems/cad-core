//! Version / capability API (Phase 6 operations list).

use cad_kernel_3d::{capabilities, version, API_VERSION};

#[test]
fn reports_api_version_six() {
    let v = version();
    assert_eq!(v.api, API_VERSION);
    assert_eq!(v.api, 6);
    assert_eq!(v.crate_version, env!("CARGO_PKG_VERSION"));
}

#[test]
fn reports_phase_6_operations() {
    let caps = capabilities();
    for op in [
        "extrude",
        "revolve",
        "transform",
        "mirror",
        "linear_pattern",
        "circular_pattern",
        "boolean",
        "imprint",
        "split_body",
        "cut",
        "offset_face",
        "move_face",
        "move_edge",
        "face_frame",
        "tessellate",
        "mass_properties",
        "geometry_check",
        "serialize",
        "export_step",
        "import_step",
        "chamfer",
        "fillet",
        "shell",
        "thicken",
        "draft_face",
        "delete_face",
        "remove_redundant_edges",
        "offset_edge",
        "offset_face_loop",
        "loft",
        "sweep",
        "pipe",
        "patch",
        "bridge",
        "extend_surface",
        "untrim_face",
        "move_control_point",
        "insert_knot",
        "raise_degree",
        "rebuild",
        "continuity",
        "project_curve",
        "nurbs",
    ] {
        assert!(caps.iter().any(|c| c == op), "missing capability {op}");
    }
}
