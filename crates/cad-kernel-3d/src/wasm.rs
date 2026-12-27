//! wasm-bindgen boundary only. Converts serializable API types; no modelling.

use wasm_bindgen::prelude::*;

use crate::api;
use crate::ops;

#[cfg(feature = "console_error_panic_hook")]
#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

/// `{ api: u32, crate: string }`
#[wasm_bindgen]
pub fn kernel3d_version() -> Result<JsValue, JsValue> {
    serde_wasm_bindgen::to_value(&api::version()).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// List of supported Phase 7b operation names.
#[wasm_bindgen]
pub fn kernel3d_capabilities() -> Result<JsValue, JsValue> {
    serde_wasm_bindgen::to_value(&api::capabilities())
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Evaluate a tagged Phase 7b request `{ op, args }`.
#[wasm_bindgen]
pub fn kernel3d_eval(input: JsValue) -> Result<JsValue, JsValue> {
    let req: ops::Request = serde_wasm_bindgen::from_value(input)
        .map_err(|e| JsValue::from_str(&format!("invalid request: {e}")))?;
    match ops::eval(req) {
        Ok(resp) => {
            serde_wasm_bindgen::to_value(&resp).map_err(|e| JsValue::from_str(&e.to_string()))
        }
        Err(e) => {
            Err(serde_wasm_bindgen::to_value(&e)
                .unwrap_or_else(|_| JsValue::from_str(&e.to_string())))
        }
    }
}
