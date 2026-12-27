//! Solid operations: extrude/revolve, general B-rep booleans, imprint / cut /
//! split-body, STEP, Phase 5 finishing / direct-edit, Phase 6 NURBS, and
//! Phase 7 heal / assemblies.

pub mod analytic;
pub mod assembly;
pub mod blend;
pub mod boolean;
pub mod builder;
pub mod check;
pub mod edit;
pub mod extrude;
pub mod finish;
pub mod heal;
pub mod mass;
pub mod nurbs;
pub mod offset_surf;
pub mod pieces;
pub mod poly2;
pub mod profile;
pub mod revolve;
pub mod shape_heal;
pub mod transform;
pub mod wrap;

use serde::{Deserialize, Serialize};

use cad_geom_curves::{Point3, Vec3};

use crate::api::KernelError;
use crate::geom::FrameDto;
use crate::math::Mat4;
use crate::mesh::{tessellate, MeshBuffers, TessellateOptions};
use crate::topo::Model;

pub use assembly::{
    add_instance, add_instance_from_input, assembly_bbox, assembly_mass_from_input,
    assembly_mass_properties, circular_pattern_instances, circular_pattern_instances_from_input,
    create_assembly, create_assembly_from_input, flatten_assembly, flatten_from_input,
    instance_would_cycle, linear_pattern_instances, linear_pattern_instances_from_input,
    remove_instance, remove_instance_from_input, tessellate_assembly,
    tessellate_assembly_from_input, transform_instance, transform_instance_from_input,
    AddInstanceInput, AssemblyEdit, AssemblyRefInput, CircularPatternInstancesInput,
    CreateAssemblyInput, LinearPatternInstancesInput, RemoveInstanceInput, TessellateAssemblyInput,
    TransformInstanceInput,
};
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
    thicken_from_input, variable_radius_fillet, variable_radius_fillet_from_input, ChamferInput,
    FilletInput, ShellInput, ThickenInput, VariableRadiusFilletInput,
};
pub use heal::{
    delete_face, delete_face_from_input, draft_face, draft_from_input, offset_edge,
    offset_edge_from_input, offset_face_loop, offset_face_loop_from_input, remove_redundant_edges,
    remove_redundant_from_input, DeleteFaceInput, DraftFaceInput, OffsetEdgeInput,
    OffsetFaceLoopInput, RemoveRedundantInput,
};
pub use mass::{mass_properties, MassProperties};
pub use offset_surf::{
    offset_surface, offset_surface_from_input, thicken_nurbs, thicken_nurbs_from_input,
    OffsetSurfaceInput, ThickenNurbsInput,
};
pub use profile::{PolyLoop, PolyProfile, PolyProfileDto};
pub use revolve::{revolve, revolve_from_input, RevolveInput};
pub use shape_heal::{
    heal_body, heal_from_input, heal_model, raise_entity_tolerances, EdgeSew, HealBodyInput,
    HealOptions, HealReport, HealResult, VertexMerge,
};
pub use transform::{circular_pattern, linear_pattern, mirror_model, transform_model};
pub use wrap::{
    unwrap_face, unwrap_face_from_input, wrap_curve_from_input, wrap_curve_to_surface,
    UnwrapFaceInput, UnwrapResult, WrapCurveInput,
};

pub use nurbs::{
    bridge_from_input, continuity_from_input, extend_surface_from_input, insert_knot_from_input,
    loft_from_input, move_control_point_from_input, patch_from_input, pipe_from_input,
    project_curve_from_input, raise_degree_from_input, rebuild_from_input, sweep_from_input,
    untrim_face_from_input, BridgeInput, ContinuityInput, ContinuityReport, ExtendSurfaceInput,
    InsertKnotInput, LoftInput, MoveControlPointInput, PatchInput, PipeInput, ProjectCurveInput,
    RaiseDegreeInput, RebuildInput, SweepInput, UntrimFaceInput,
};

/// Phase identifier. Phase 7b adds advanced blends, freeform offsets, wrap/unwrap.
pub const PHASE: u32 = 8;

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
        #[serde(default)]
        options: Option<crate::exchange::StepImportOptions>,
    },
    HealBody(HealBodyInput),
    CreateAssembly(CreateAssemblyInput),
    AddInstance(AddInstanceInput),
    RemoveInstance(RemoveInstanceInput),
    TransformInstance(TransformInstanceInput),
    LinearPatternInstances(LinearPatternInstancesInput),
    CircularPatternInstances(CircularPatternInstancesInput),
    FlattenAssembly(AssemblyRefInput),
    AssemblyMassProperties(AssemblyRefInput),
    AssemblyBbox(AssemblyRefInput),
    TessellateAssembly(TessellateAssemblyInput),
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
    VariableRadiusFillet(VariableRadiusFilletInput),
    OffsetSurface(OffsetSurfaceInput),
    ThickenNurbs(ThickenNurbsInput),
    WrapCurveToSurface(WrapCurveInput),
    UnwrapFace(UnwrapFaceInput),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Response {
    /// `{ model, body_id, report }` — unique fields so untagged serde wins
    /// before [`Response::Model`].
    Heal(HealResult),
    /// `{ model, assembly_id?, instance_id? }`
    Assembly(AssemblyEdit),
    /// `{ model, warnings }` — must stay before [`Response::Model`] so untagged
    /// serde does not drop the warnings field.
    StepImport {
        model: Model,
        warnings: Vec<crate::exchange::StepIssue>,
    },
    /// `{ model, profile, source_area, unwrapped_area }` — unique fields so
    /// untagged serde wins before [`Response::Model`].
    Unwrap(UnwrapResult),
    Model {
        model: Model,
    },
    Edit(EditResult),
    Frame {
        frame: FrameDto,
    },
    Mesh {
        mesh: MeshBuffers,
    },
    Mass(MassProperties),
    Check(GeometryCheckReport),
    Bytes {
        json: String,
    },
    Validation {
        ok: bool,
        errors: Vec<String>,
    },
    StepFile {
        step: String,
    },
    Continuity(ContinuityReport),
    Curve {
        curve: crate::geom::CurveRec,
    },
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
        Request::ImportStep { step, options } => {
            let r = crate::exchange::import_step_with_options(&step, &options.unwrap_or_default())?;
            Ok(Response::StepImport {
                model: r.model,
                warnings: r.warnings,
            })
        }
        Request::HealBody(input) => Ok(Response::Heal(heal_from_input(&input)?)),
        Request::CreateAssembly(input) => {
            Ok(Response::Assembly(create_assembly_from_input(&input)?))
        }
        Request::AddInstance(input) => Ok(Response::Assembly(add_instance_from_input(&input)?)),
        Request::RemoveInstance(input) => {
            Ok(Response::Assembly(remove_instance_from_input(&input)?))
        }
        Request::TransformInstance(input) => {
            Ok(Response::Assembly(transform_instance_from_input(&input)?))
        }
        Request::LinearPatternInstances(input) => Ok(Response::Assembly(
            linear_pattern_instances_from_input(&input)?,
        )),
        Request::CircularPatternInstances(input) => Ok(Response::Assembly(
            circular_pattern_instances_from_input(&input)?,
        )),
        Request::FlattenAssembly(input) => Ok(Response::Model {
            model: flatten_from_input(&input)?,
        }),
        Request::AssemblyMassProperties(input) => {
            Ok(Response::Mass(assembly_mass_from_input(&input)?))
        }
        Request::AssemblyBbox(input) => {
            let mass = assembly_mass_from_input(&input)?;
            Ok(Response::Mass(mass))
        }
        Request::TessellateAssembly(input) => Ok(Response::Mesh {
            mesh: tessellate_assembly_from_input(&input)?,
        }),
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
        Request::VariableRadiusFillet(input) => {
            Ok(Response::Edit(variable_radius_fillet_from_input(&input)?))
        }
        Request::OffsetSurface(input) => Ok(Response::Edit(offset_surface_from_input(&input)?)),
        Request::ThickenNurbs(input) => Ok(Response::Edit(thicken_nurbs_from_input(&input)?)),
        Request::WrapCurveToSurface(input) => Ok(Response::Curve {
            curve: wrap_curve_from_input(&input)?,
        }),
        Request::UnwrapFace(input) => Ok(Response::Unwrap(unwrap_face_from_input(&input)?)),
    }
}
