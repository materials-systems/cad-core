//! 3D CAD geometry kernel (B-rep), Apache-2.0.
//!
//! Phase 6: NURBS curves/surfaces, loft/sweep/pipe, surfacing tools, and
//! STEP B-splines on top of Phase 0–5.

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
    deserialize, export_step, import_step, serialize, NativeDocument, StepImport, StepIssue,
    NATIVE_FORMAT, NATIVE_FORMAT_VERSION,
};
pub use geom::{Curve2, Curve3, Frame, Point2, Point3, Surface, Vec2, Vec3};
pub use math::{Mat4, ANGLE_TOL_RAD, MODEL_TOL_MM};
pub use mesh::{tessellate, MeshBuffers, TessellateOptions};
pub use ops::{
    boolean_models, boolean_models_opts, bridge_from_input, chamfer, circular_pattern,
    continuity_from_input, cut_from_input, delete_face, draft_face, extend_surface_from_input,
    extrude, extrude_from_input, face_frame, fillet, geometry_check, imprint_body, imprint_curve,
    insert_knot_from_input, linear_pattern, loft_from_input, mass_properties, mirror_model,
    move_control_point_from_input, move_edge, move_face, offset_edge, offset_face, offset_face_loop,
    patch_from_input, pipe_from_input, project_curve_from_input, raise_degree_from_input,
    rebuild_from_input, remove_redundant_edges, revolve, shell, split_by_plane, sweep_from_input,
    thicken, transform_model, untrim_face_from_input, BooleanOptions, BridgeInput, ContinuityInput,
    ContinuityReport, CutInput, EditResult, ExtendSurfaceInput, ExtrudeExtent, GeometryCheckReport,
    IdMap, ImprintInput, InsertKnotInput, LoftInput, MassProperties, MoveControlPointInput,
    PatchInput, PipeInput, PolyProfile, ProjectCurveInput, RaiseDegreeInput, RebuildInput,
    SplitBodyInput, SweepInput, UntrimFaceInput, PHASE,
};
pub use topo::Model;
pub use validate::{validate, ValidationReport};
