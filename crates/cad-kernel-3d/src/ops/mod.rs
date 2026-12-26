//! Solid operations: extrude/revolve, general B-rep booleans, imprint / cut /
//! split-body, STEP, Phase 5 finishing / direct-edit, and Phase 6 NURBS.

pub mod analytic;
pub mod boolean;
pub mod builder;
pub mod check;
pub mod edit;
pub mod extrude;
pub mod finish;
pub mod heal;
pub mod mass;
pub mod nurbs;
pub mod pieces;
pub mod poly2;
pub mod profile;
pub mod revolve;
pub mod transform;

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::FrameDto;
use crate::math::Mat4;
use crate::mesh::{tessellate, MeshBuffers, TessellateOptions};
use crate::topo::Model;

pub use boolean::{
    boolean_from_input, boolean_models, boolean_models_opts, cut_from_input, imprint_body,
    imprint_curve, imprint_from_input, split_body_from_input, split_by_plane, BooleanInput,
    BooleanOptions, CutInput, ImprintInput, SplitBodyInput,
};
pub use check::{geometry_check, GeometryCheckReport};
pub use edit::{
    face_frame, move_edge, move_face, offset_face, EditResult, IdMap, MoveEdgeInput, MoveFaceInput,
    OffsetFaceInput,
};
pub use extrude::{extrude, extrude_from_input, ExtrudeExtent, ExtrudeInput};
pub use finish::{
    chamfer, chamfer_from_input, fillet, fillet_from_input, shell, shell_from_input, thicken,
    thicken_from_input, ChamferInput, FilletInput, ShellInput, ThickenInput,
};
pub use heal::{
    delete_face, delete_face_from_input, draft_face, draft_from_input, offset_edge,
    offset_edge_from_input, offset_face_loop, offset_face_loop_from_input, remove_redundant_edges,
    remove_redundant_from_input, DeleteFaceInput, DraftFaceInput, OffsetEdgeInput,
    OffsetFaceLoopInput, RemoveRedundantInput,
};
pub use mass::{mass_properties, MassProperties};
pub use profile::{PolyLoop, PolyProfile, PolyProfileDto};
pub use revolve::{revolve, revolve_from_input, RevolveInput};
pub use transform::{circular_pattern, linear_pattern, mirror_model, transform_model};

pub use nurbs::{
    bridge_from_input, continuity_from_input, extend_surface_from_input, insert_knot_from_input,
    loft_from_input, move_control_point_from_input, patch_from_input, pipe_from_input,
    project_curve_from_input, raise_degree_from_input, rebuild_from_input, sweep_from_input,
    untrim_face_from_input, BridgeInput, ContinuityInput, ContinuityReport, ExtendSurfaceInput,
    InsertKnotInput, LoftInput, MoveControlPointInput, PatchInput, PipeInput, ProjectCurveInput,
    RaiseDegreeInput, RebuildInput, SweepInput, UntrimFaceInput,
};

/// Phase identifier. Phase 6 implements NURBS surfaces, loft/sweep/pipe, and STEP B-splines.
pub const PHASE: u32 = 6;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", content = "args", rename_all = "snake_case")]
pub enum Request {
    Extrude(ExtrudeInput),
    Revolve(RevolveInput),
    Transform {
        model: Model,
        matrix: [f64; 16],
    },
    Mirror {
        model: Model,
        origin: [f64; 3],
        normal: [f64; 3],
    },
    LinearPattern {
        model: Model,
        count: u32,
        spacing: f64,
        direction: [f64; 3],
    },
    CircularPattern {
        model: Model,
        count: u32,
        angle: f64,
        axis_origin: [f64; 3],
        axis_direction: [f64; 3],
    },
    Boolean(BooleanInput),
    Imprint(ImprintInput),
    SplitBody(SplitBodyInput),
    Cut(CutInput),
    OffsetFace(OffsetFaceInput),
    MoveFace(MoveFaceInput),
    MoveEdge(MoveEdgeInput),
    FaceFrame {
        model: Model,
        face_id: String,
    },
    Tessellate {
        model: Model,
        #[serde(default)]
        options: Option<TessellateOptions>,
    },
    MassProperties {
        model: Model,
    },
    GeometryCheck {
        model: Model,
    },
    Serialize {
        model: Model,
    },
    Deserialize {
        bytes: String,
    },
    Validate {
        model: Model,
    },
    ExportStep {
        model: Model,
        #[serde(default)]
        name: Option<String>,
    },
    ImportStep {
        step: String,
    },
    Chamfer(ChamferInput),
    Fillet(FilletInput),
    Shell(ShellInput),
    Thicken(ThickenInput),
    DraftFace(DraftFaceInput),
    DeleteFace(DeleteFaceInput),
    RemoveRedundantEdges(RemoveRedundantInput),
    OffsetEdge(OffsetEdgeInput),
    OffsetFaceLoop(OffsetFaceLoopInput),
    Loft(LoftInput),
    Sweep(SweepInput),
    Pipe(PipeInput),
    Patch(PatchInput),
    Bridge(BridgeInput),
    ExtendSurface(ExtendSurfaceInput),
    UntrimFace(UntrimFaceInput),
    MoveControlPoint(MoveControlPointInput),
    InsertKnot(InsertKnotInput),
    RaiseDegree(RaiseDegreeInput),
    Rebuild(RebuildInput),
    Continuity(ContinuityInput),
    ProjectCurve(ProjectCurveInput),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Response {
    /// `{ model, warnings }` — must stay before [`Response::Model`] so untagged
    /// serde does not drop the warnings field.
    StepImport {
        model: Model,
        warnings: Vec<crate::exchange::StepIssue>,
    },
    Model { model: Model },
    Edit(EditResult),
    Frame { frame: FrameDto },
    Mesh { mesh: MeshBuffers },
    Mass(MassProperties),
    Check(GeometryCheckReport),
    Bytes { json: String },
    Validation { ok: bool, errors: Vec<String> },
    StepFile { step: String },
    Continuity(ContinuityReport),
    Curve { curve: crate::geom::CurveRec },
}

pub fn eval(req: Request) -> Result<Response, KernelError> {
    match req {
        Request::Extrude(input) => Ok(Response::Model {
            model: extrude_from_input(&input)?,
        }),
        Request::Revolve(input) => Ok(Response::Model {
            model: revolve_from_input(&input)?,
        }),
        Request::Transform { model, matrix } => Ok(Response::Model {
            model: transform_model(&model, Mat4 { m: matrix })?,
        }),
        Request::Mirror {
            model,
            origin,
            normal,
        } => Ok(Response::Model {
            model: mirror_model(
                &model,
                Point3::new(origin[0], origin[1], origin[2]),
                Vec3::new(normal[0], normal[1], normal[2]),
            )?,
        }),
        Request::LinearPattern {
            model,
            count,
            spacing,
            direction,
        } => Ok(Response::Model {
            model: linear_pattern(
                &model,
                Vec3::new(direction[0], direction[1], direction[2]),
                count,
                spacing,
            )?,
        }),
        Request::CircularPattern {
            model,
            count,
            angle,
            axis_origin,
            axis_direction,
        } => Ok(Response::Model {
            model: circular_pattern(
                &model,
                Point3::new(axis_origin[0], axis_origin[1], axis_origin[2]),
                Vec3::new(axis_direction[0], axis_direction[1], axis_direction[2]),
                count,
                angle,
            )?,
        }),
        Request::Boolean(input) => Ok(Response::Model {
            model: boolean_from_input(&input)?,
        }),
        Request::Imprint(input) => Ok(Response::Model {
            model: imprint_from_input(&input)?,
        }),
        Request::SplitBody(input) => Ok(Response::Model {
            model: split_body_from_input(&input)?,
        }),
        Request::Cut(input) => Ok(Response::Model {
            model: cut_from_input(&input)?,
        }),
        Request::OffsetFace(input) => Ok(Response::Edit(offset_face(
            &input.model,
            &input.face_id,
            input.distance,
            &input.edit_id,
        )?)),
        Request::MoveFace(input) => Ok(Response::Edit(move_face(
            &input.model,
            &input.face_id,
            Vec3::new(
                input.translation[0],
                input.translation[1],
                input.translation[2],
            ),
            &input.edit_id,
        )?)),
        Request::MoveEdge(input) => Ok(Response::Edit(move_edge(
            &input.model,
            &input.edge_id,
            Vec3::new(
                input.translation[0],
                input.translation[1],
                input.translation[2],
            ),
            &input.edit_id,
        )?)),
        Request::FaceFrame { model, face_id } => {
            let f = face_frame(&model, &face_id)?;
            Ok(Response::Frame {
                frame: FrameDto::from_frame(f),
            })
        }
        Request::Tessellate { model, options } => Ok(Response::Mesh {
            mesh: tessellate(&model, options.unwrap_or_default())?,
        }),
        Request::MassProperties { model } => Ok(Response::Mass(mass_properties(&model)?)),
        Request::GeometryCheck { model } => Ok(Response::Check(geometry_check(&model)?)),
        Request::Serialize { model } => {
            let bytes = crate::exchange::serialize(&model)?;
            Ok(Response::Bytes {
                json: String::from_utf8(bytes)
                    .map_err(|e| KernelError::invalid_input(e.to_string()))?,
            })
        }
        Request::Deserialize { bytes } => Ok(Response::Model {
            model: crate::exchange::deserialize(bytes.as_bytes())?,
        }),
        Request::Validate { model } => {
            let r = crate::validate::validate(&model);
            Ok(Response::Validation {
                ok: r.ok,
                errors: r.errors.iter().map(|e| e.message.clone()).collect(),
            })
        }
        Request::ExportStep { model, name } => {
            let step = crate::exchange::export_step(&model, name.as_deref())?;
            Ok(Response::StepFile { step })
        }
        Request::ImportStep { step } => {
            let r = crate::exchange::import_step(&step)?;
            Ok(Response::StepImport {
                model: r.model,
                warnings: r.warnings,
            })
        }
        Request::Chamfer(input) => Ok(Response::Edit(chamfer_from_input(&input)?)),
        Request::Fillet(input) => Ok(Response::Edit(fillet_from_input(&input)?)),
        Request::Shell(input) => Ok(Response::Edit(shell_from_input(&input)?)),
        Request::Thicken(input) => Ok(Response::Edit(thicken_from_input(&input)?)),
        Request::DraftFace(input) => Ok(Response::Edit(draft_from_input(&input)?)),
        Request::DeleteFace(input) => Ok(Response::Edit(delete_face_from_input(&input)?)),
        Request::RemoveRedundantEdges(input) => {
            Ok(Response::Edit(remove_redundant_from_input(&input)?))
        }
        Request::OffsetEdge(input) => Ok(Response::Edit(offset_edge_from_input(&input)?)),
        Request::OffsetFaceLoop(input) => Ok(Response::Edit(offset_face_loop_from_input(&input)?)),
        Request::Loft(input) => Ok(Response::Model {
            model: loft_from_input(&input)?,
        }),
        Request::Sweep(input) => Ok(Response::Model {
            model: sweep_from_input(&input)?,
        }),
        Request::Pipe(input) => Ok(Response::Model {
            model: pipe_from_input(&input)?,
        }),
        Request::Patch(input) => Ok(Response::Model {
            model: patch_from_input(&input)?,
        }),
        Request::Bridge(input) => Ok(Response::Model {
            model: bridge_from_input(&input)?,
        }),
        Request::ExtendSurface(input) => Ok(Response::Model {
            model: extend_surface_from_input(&input)?,
        }),
        Request::UntrimFace(input) => Ok(Response::Model {
            model: untrim_face_from_input(&input)?,
        }),
        Request::MoveControlPoint(input) => Ok(Response::Model {
            model: move_control_point_from_input(&input)?,
        }),
        Request::InsertKnot(input) => Ok(Response::Model {
            model: insert_knot_from_input(&input)?,
        }),
        Request::RaiseDegree(input) => Ok(Response::Model {
            model: raise_degree_from_input(&input)?,
        }),
        Request::Rebuild(input) => Ok(Response::Model {
            model: rebuild_from_input(&input)?,
        }),
        Request::Continuity(input) => Ok(Response::Continuity(continuity_from_input(&input)?)),
        Request::ProjectCurve(input) => Ok(Response::Curve {
            curve: project_curve_from_input(&input)?,
        }),
    }
}
