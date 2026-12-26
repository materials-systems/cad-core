//! Native serialization for tests and caching. STEP lives in `exchange::step`.

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::topo::Model;

/// Format name written into every native document.
pub const NATIVE_FORMAT: &str = "cad-kernel-3d-native";

/// Native format version. `0` is the Phase 0 empty-topology schema.
pub const NATIVE_FORMAT_VERSION: u32 = 0;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NativeDocument {
    pub format: String,
    pub version: u32,
    pub model: Model,
}

impl NativeDocument {
    pub fn empty() -> Self {
        Self {
            format: NATIVE_FORMAT.to_string(),
            version: NATIVE_FORMAT_VERSION,
            model: Model::new(),
        }
    }
}

/// Serialize a model to UTF-8 JSON. Deterministic key order is serde's struct
/// field order (not a map), so the same model yields the same bytes.
pub fn serialize(model: &Model) -> Result<Vec<u8>, KernelError> {
    let doc = NativeDocument {
        format: NATIVE_FORMAT.to_string(),
        version: NATIVE_FORMAT_VERSION,
        model: model.clone(),
    };
    serde_json::to_vec(&doc).map_err(|e| KernelError::invalid_input(e.to_string()))
}

pub fn deserialize(bytes: &[u8]) -> Result<Model, KernelError> {
    let doc: NativeDocument = serde_json::from_slice(bytes)
        .map_err(|e| KernelError::invalid_input(format!("native deserialize: {e}")))?;
    if doc.format != NATIVE_FORMAT {
        return Err(KernelError::invalid_input(format!(
            "unknown native format {:?}",
            doc.format
        )));
    }
    if doc.version != NATIVE_FORMAT_VERSION {
        return Err(KernelError::invalid_input(format!(
            "unsupported native format version {}",
            doc.version
        )));
    }
    Ok(doc.model)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::validate;

    #[test]
    fn empty_round_trip() {
        let model = Model::new();
        let bytes = serialize(&model).unwrap();
        let text = std::str::from_utf8(&bytes).unwrap();
        assert!(text.contains(NATIVE_FORMAT));
        let back = deserialize(&bytes).unwrap();
        assert_eq!(model, back);
        assert!(validate(&back).ok);
    }

    #[test]
    fn rejects_wrong_format() {
        let err = deserialize(br#"{"format":"nope","version":0,"model":{}}"#).unwrap_err();
        assert!(err.message.contains("unknown native format"));
    }
}
