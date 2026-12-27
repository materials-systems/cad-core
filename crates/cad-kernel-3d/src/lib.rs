//! 3D CAD geometry kernel (B-rep), Apache-2.0.
//!
//! Phase 7b: advanced blends, freeform offsets, wrap/unwrap on top of
//! Phase 0–7 NURBS / analytic B-Rep, heal, and assemblies.

#![cfg_attr(
    not(test),
    deny(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::print_stdout,
        clippy::print_stderr
    )
)]

pub mod api;
pub mod exchange;
pub mod geom;
pub mod math;
pub mod mesh;
pub mod ops;
pub mod provenance;
pub mod topo;
pub mod validate;
pub mod wasm;

pub use api::{capabilities, version, ErrorCode, KernelError, KernelVersion, API_VERSION};
pub use exchange::{
    deserialize, export_step, import_step, import_step_with_options, serialize, NativeDocument,
    StepImport, StepImportOptions, StepIssue, NATIVE_FORMAT, NATIVE_FORMAT_VERSION,
};
pub use geom::{Curve2, Curve3, Frame, Point2, Point3, Surface, Vec2, Vec3};
pub use math::{Mat4, ANGLE_TOL_RAD, MODEL_TOL_MM, SEW_TOL_MM, SLIVER_AREA_MM2};
pub use mesh::{
    mesh_manifold, mesh_manifold_from_buffers, tessellate, MeshBuffers, MeshManifoldReport,
    TessellateOptions,
};
pub use ops::{
    add_instance, assembly_bbox, assembly_mass_properties, boolean_models, boolean_models_opts,
    bridge_from_input, chamfer, circular_pattern, circular_pattern_instances,
    continuity_from_input, create_assembly, cut_from_input, delete_face, draft_face,
    extend_surface_from_input, extrude, extrude_from_input, face_frame, fillet, flatten_assembly,
    geometry_check, heal_body, heal_model, imprint_body, imprint_curve, insert_knot_from_input,
    instance_would_cycle, linear_pattern, linear_pattern_instances, loft_from_input,
    mass_properties, mirror_model, move_control_point_from_input, move_edge, move_face,
    offset_edge, offset_face, offset_face_loop, offset_surface, patch_from_input, pipe_from_input,
    project_curve_from_input, raise_degree_from_input, rebuild_from_input, remove_instance,
    remove_redundant_edges, revolve, shell, split_by_plane, sweep_from_input, tessellate_assembly,
    thicken, thicken_nurbs, transform_instance, transform_model, untrim_face_from_input,
    unwrap_face, variable_radius_fillet, wrap_curve_to_surface, BooleanOptions, BridgeInput,
    ContinuityInput, ContinuityReport, CutInput, EditResult, ExtendSurfaceInput, ExtrudeExtent,
    GeometryCheckReport, HealOptions, HealReport, HealResult, IdMap, ImprintInput, InsertKnotInput,
    LoftInput, MassProperties, MoveControlPointInput, OffsetSurfaceInput, PatchInput, PipeInput,
    PolyProfile, ProjectCurveInput, RaiseDegreeInput, RebuildInput, SplitBodyInput, SweepInput,
    ThickenNurbsInput, UntrimFaceInput, UnwrapFaceInput, UnwrapResult, VariableRadiusFilletInput,
    WrapCurveInput, PHASE,
};
pub use topo::{
    clamp_model_tolerances, clamp_tolerance, Assembly, AssemblyId, Instance, InstanceId,
    InstanceTarget, Model, Transform3,
};
pub use validate::{validate, ValidationReport};
