//! Versioned kernel API: requests/results and error types.
//!
//! Phase 6 adds NURBS curves/surfaces, loft/sweep/pipe, surfacing tools, and
//! STEP B-splines. Existing Phase 0–5 calls keep their meaning; the list is additive.

use serde::{Deserialize, Serialize};

/// Kernel API version. `6` is Phase 6 (NURBS surfaces). Existing
/// calls keep their meaning once a version is released; new calls are added
/// additively.
pub const API_VERSION: u32 = 6;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KernelVersion {
    pub api: u32,
    #[serde(rename = "crate")]
    pub crate_version: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidInput,
    Unsupported,
    ToleranceConflict,
    NonManifold,
    SelfIntersecting,
    Degenerate,
    BooleanFailed,
    NotImplemented,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KernelError {
    pub code: ErrorCode,
    pub message: String,
    pub entities: Vec<String>,
}

impl KernelError {
    pub fn not_implemented(operation: &str) -> Self {
        Self {
            code: ErrorCode::NotImplemented,
            message: format!("{operation} is not implemented in this kernel version"),
            entities: Vec::new(),
        }
    }

    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::InvalidInput,
            message: message.into(),
            entities: Vec::new(),
        }
    }

    pub fn unsupported(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::Unsupported,
            message: message.into(),
            entities: Vec::new(),
        }
    }

    pub fn degenerate(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::Degenerate,
            message: message.into(),
            entities: Vec::new(),
        }
    }

    pub fn boolean_failed(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::BooleanFailed,
            message: message.into(),
            entities: Vec::new(),
        }
    }

    pub fn non_manifold(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::NonManifold,
            message: message.into(),
            entities: Vec::new(),
        }
    }

    pub fn with_entities(mut self, entities: Vec<String>) -> Self {
        self.entities = entities;
        self
    }
}

impl std::fmt::Display for KernelError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for KernelError {}

/// Crate version plus API version. No modelling capability is implied.
pub fn version() -> KernelVersion {
    KernelVersion {
        api: API_VERSION,
        crate_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

/// Operations this build supports. Phase 6: NURBS + loft/sweep/pipe + surfacing.
pub fn capabilities() -> Vec<String> {
    [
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
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_phase_6() {
        let v = version();
        assert_eq!(v.api, 6);
        assert_eq!(v.crate_version, "0.1.0");
    }

    #[test]
    fn capabilities_list_phase_6_ops() {
        let caps = capabilities();
        assert!(caps.contains(&"extrude".to_string()));
        assert!(caps.contains(&"revolve".to_string()));
        assert!(caps.contains(&"boolean".to_string()));
        assert!(caps.contains(&"imprint".to_string()));
        assert!(caps.contains(&"split_body".to_string()));
        assert!(caps.contains(&"cut".to_string()));
        assert!(caps.contains(&"offset_face".to_string()));
        assert!(caps.contains(&"export_step".to_string()));
        assert!(caps.contains(&"import_step".to_string()));
        assert!(caps.contains(&"fillet".to_string()));
        assert!(caps.contains(&"chamfer".to_string()));
        assert!(caps.contains(&"shell".to_string()));
        assert!(caps.contains(&"thicken".to_string()));
        assert!(caps.contains(&"draft_face".to_string()));
        assert!(caps.contains(&"delete_face".to_string()));
        assert!(caps.contains(&"loft".to_string()));
        assert!(caps.contains(&"sweep".to_string()));
        assert!(caps.contains(&"pipe".to_string()));
        assert!(caps.contains(&"nurbs".to_string()));
    }
}
