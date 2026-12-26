//! 3D CAD geometry kernel (B-rep), Apache-2.0.
//!
//! Phase 4: STEP AP214/AP242 analytic B-Rep import and export on top of
//! planar/analytic solids and Phase 3 booleans. Fillets/shells and NURBS
//! stay later.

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
    boolean_models, boolean_models_opts, circular_pattern, cut_from_input, extrude,
    extrude_from_input, face_frame, geometry_check, imprint_body, imprint_curve, linear_pattern,
    mass_properties, mirror_model, move_edge, move_face, offset_face, revolve, split_by_plane,
    transform_model, BooleanOptions, CutInput, EditResult, ExtrudeExtent, GeometryCheckReport,
    IdMap, ImprintInput, MassProperties, PolyProfile, SplitBodyInput, PHASE,
};
pub use topo::Model;
pub use validate::{validate, ValidationReport};
