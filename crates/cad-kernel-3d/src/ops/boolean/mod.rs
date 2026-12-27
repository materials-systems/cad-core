//! B-rep boolean solver: union, difference, intersection, xor, plus imprint,
//! cut, and split-body on the same pipeline.

mod arrange2;
mod assemble;
mod classify;
mod fast;
pub mod imprint;
mod intersect;
mod solver;

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::ops::builder::append_model;
use crate::ops::poly2::BoolOp;
use crate::topo::Model;

pub(crate) use assemble::{assemble_pieces, assemble_pieces_snap, BodySide, EdgeSpec, FacePiece};
pub(crate) use classify::{face_outward_normal, face_sample_point};
pub use classify::{classify_point, strictly_inside, SolidClass};
pub use imprint::{
    cut_from_input, imprint_body, imprint_curve, imprint_from_input, split_body_from_input,
    split_body_with, split_by_plane, CutInput, ImprintInput, SplitBodyInput,
};
pub use solver::boolean_general;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BooleanInput {
    pub op: String,
    pub a: Model,
    pub b: Model,
    #[serde(default)]
    pub keep_tools: bool,
    #[serde(default)]
    pub new_body: bool,
    #[serde(default)]
    pub feature_id: Option<String>,
}

#[derive(Clone, Debug)]
pub struct BooleanOptions {
    pub keep_tools: bool,
    pub new_body: bool,
    pub feature_id: String,
}

impl Default for BooleanOptions {
    fn default() -> Self {
        Self {
            keep_tools: false,
            new_body: false,
            feature_id: "boolean".into(),
        }
    }
}

impl BooleanOptions {
    fn from_input(input: &BooleanInput) -> Self {
        Self {
            keep_tools: input.keep_tools,
            new_body: input.new_body,
            feature_id: input.feature_id.clone().unwrap_or_else(|| "boolean".into()),
        }
    }
}

pub fn boolean_models(op_s: &str, a: &Model, b: &Model) -> Result<Model, KernelError> {
    boolean_models_opts(op_s, a, b, &BooleanOptions::default())
}

pub fn boolean_models_opts(
    op_s: &str,
    a: &Model,
    b: &Model,
    opts: &BooleanOptions,
) -> Result<Model, KernelError> {
    let op = BoolOp::parse(op_s)?;
    let mut result = match fast::try_fast_boolean(op, a, b, &opts.feature_id) {
        Some(Ok(m)) => m,
        Some(Err(e)) => return Err(e),
        None => boolean_general(op, a, b, opts)?,
    };
    if opts.keep_tools {
        result = append_model(&result, b)?;
    }
    Ok(result)
}

pub fn boolean_from_input(input: &BooleanInput) -> Result<Model, KernelError> {
    boolean_models_opts(
        &input.op,
        &input.a,
        &input.b,
        &BooleanOptions::from_input(input),
    )
}
