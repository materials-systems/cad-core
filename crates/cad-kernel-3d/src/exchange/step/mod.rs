//! STEP AP214/AP242 analytic B-Rep import and export.
//!
//! Entity mapping is documented in `crates/cad-kernel-3d/docs/step-mapping.md`.

mod parse;
mod read;
mod write;

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::topo::Model;

pub use parse::{parse_step, Entity, Value};
pub use read::import_step_file;
pub use write::write_step;

/// One structured warning or skipped entity from STEP import.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StepIssue {
    /// Stable machine code: `unsupported_nurbs`, `assembly`, `colour`, `pmi`,
    /// `unknown_entity`, `unit`.
    pub code: String,
    pub message: String,
    /// STEP entity ids (`#12`) and/or type names.
    pub entities: Vec<String>,
}

/// Result of a successful STEP import. Unsupported core B-Rep (NURBS faces,
/// missing analytic geometry) is a [`KernelError`], not a warning.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StepImport {
    pub model: Model,
    pub warnings: Vec<StepIssue>,
}

/// Options for [`import_step_with_options`]. Defaults preserve strict
/// reconstruct-and-validate behaviour (`heal: false`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct StepImportOptions {
    /// Run [`crate::ops::heal_body`] after reconstruct. Default `false`.
    pub heal: bool,
}

/// Write a millimetre AP214 `MANIFOLD_SOLID_BREP` (and sheet `OPEN_SHELL`
/// models) STEP file. `name` fills empty body names (default `Solid` / `Sheet`).
pub fn export_step(model: &Model, name: Option<&str>) -> Result<String, KernelError> {
    write_step(model, name)
}

/// Parse ISO 10303-21 and reconstruct analytic B-Rep solids/sheets.
/// Strict: no healing (`StepImportOptions::default()`).
pub fn import_step(text: &str) -> Result<StepImport, KernelError> {
    import_step_with_options(text, &StepImportOptions::default())
}

/// Parse ISO 10303-21. When `opts.heal` is true, run explicit `heal_body`
/// after reconstruct (still never a silent repair of modelling ops).
pub fn import_step_with_options(
    text: &str,
    opts: &StepImportOptions,
) -> Result<StepImport, KernelError> {
    import_step_file(text, opts)
}
