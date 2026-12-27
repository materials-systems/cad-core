//! Topology layer: B-rep entities and ids.
//!
//! Phase 0 defines the types and a validator skeleton. Euler operators and
//! modelling operations are Phase 1.

use serde::{Deserialize, Serialize};

use crate::api::KernelError;
use crate::geom::{CurveRec, RevolveRecord, StoredCurveProfile, SurfaceRec};
use crate::math::{Point3, MODEL_TOL_MM};
use crate::provenance::{EntityId, Provenance};

macro_rules! id_ty {
    ($name:ident) => {
        #[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub struct $name(pub u32);
    };
}

id_ty!(VertexId);
id_ty!(EdgeId);
id_ty!(CoedgeId);
id_ty!(LoopId);
id_ty!(FaceId);
id_ty!(ShellId);
id_ty!(SolidId);
id_ty!(SheetId);
id_ty!(BodyId);
id_ty!(CurveId);
id_ty!(SurfaceId);
id_ty!(AssemblyId);
id_ty!(InstanceId);

/// Rigid (or affine) 4×4 transform, column-major, millimetres.
/// Identity is the default; used by assembly instances.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Transform3 {
    pub matrix: [f64; 16],
}

impl Default for Transform3 {
    fn default() -> Self {
        // Column-major identity (translation in m[12..15]).
        Self {
            matrix: [
                1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
            ],
        }
    }
}

impl Transform3 {
    pub fn identity() -> Self {
        Self::default()
    }

    pub fn from_matrix(matrix: [f64; 16]) -> Self {
        Self { matrix }
    }

    pub fn translation(x: f64, y: f64, z: f64) -> Self {
        let mut t = Self::identity();
        t.matrix[12] = x;
        t.matrix[13] = y;
        t.matrix[14] = z;
        t
    }
}

/// What an instance points at: shared B-Rep (`BodyId`) or a nested assembly.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum InstanceTarget {
    Body { id: BodyId },
    Assembly { id: AssemblyId },
}

/// A placed reference to shared geometry. Does not duplicate B-Rep data.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Instance {
    pub name: String,
    pub target: InstanceTarget,
    pub transform: Transform3,
    pub provenance: Provenance,
    pub stable_id: EntityId,
}

/// Named collection of instances. Geometry stays on the referenced bodies.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Assembly {
    pub name: String,
    pub instances: Vec<InstanceId>,
    pub provenance: Provenance,
    pub stable_id: EntityId,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoopKind {
    Outer,
    Inner,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Vertex {
    pub point: [f64; 3],
    pub tolerance: f64,
    pub provenance: Provenance,
    pub stable_id: EntityId,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Edge {
    pub curve: Option<CurveId>,
    pub start: VertexId,
    pub end: VertexId,
    pub t_start: f64,
    pub t_end: f64,
    pub tolerance: f64,
    pub provenance: Provenance,
    pub stable_id: EntityId,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Coedge {
    pub edge: EdgeId,
    pub reversed: bool,
    pub loop_id: LoopId,
    pub next: CoedgeId,
    pub prev: CoedgeId,
    pub mate: Option<CoedgeId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Loop {
    pub face: FaceId,
    pub first: CoedgeId,
    pub kind: LoopKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Face {
    pub surface: Option<SurfaceId>,
    pub reversed: bool,
    pub loops: Vec<LoopId>,
    pub tolerance: f64,
    pub provenance: Provenance,
    pub stable_id: EntityId,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shell {
    pub faces: Vec<FaceId>,
    pub closed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Solid {
    pub outer: ShellId,
    pub voids: Vec<ShellId>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sheet {
    pub shell: ShellId,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BodyKind {
    Solid,
    Sheet,
    Compound,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Body {
    pub kind: BodyKind,
    pub solids: Vec<SolidId>,
    pub sheets: Vec<SheetId>,
    /// Product name written to STEP `PRODUCT`. Empty on native models until set.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
}

/// Indexed-arena B-rep model.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Model {
    pub vertices: Vec<Vertex>,
    pub edges: Vec<Edge>,
    pub coedges: Vec<Coedge>,
    pub loops: Vec<Loop>,
    pub faces: Vec<Face>,
    pub shells: Vec<Shell>,
    pub solids: Vec<Solid>,
    pub sheets: Vec<Sheet>,
    pub bodies: Vec<Body>,
    pub curves: Vec<CurveRec>,
    pub surfaces: Vec<SurfaceRec>,
    /// Curve profiles kept intact for Phase 2 exact cylinders/circles.
    pub curve_profiles: Vec<StoredCurveProfile>,
    /// Faceted revolve parameters (segment count, axis, sweep).
    pub revolve_records: Vec<RevolveRecord>,
    /// First-class assemblies (Phase 7). Empty on B-Rep-only models.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assemblies: Vec<Assembly>,
    /// Instance records referenced by [`Assembly::instances`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub instances: Vec<Instance>,
}

impl Model {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn vertex_point(&self, id: VertexId) -> Option<Point3> {
        self.vertices
            .get(id.0 as usize)
            .map(|v| Point3::new(v.point[0], v.point[1], v.point[2]))
    }

    pub(crate) fn require_vertex(&self, id: VertexId) -> Result<Point3, KernelError> {
        self.vertex_point(id)
            .ok_or_else(|| KernelError::invalid_input(format!("missing vertex {}", id.0)))
    }

    pub fn face(&self, id: FaceId) -> Option<&Face> {
        self.faces.get(id.0 as usize)
    }

    pub(crate) fn require_face(&self, id: FaceId) -> Result<&Face, KernelError> {
        self.face(id)
            .ok_or_else(|| KernelError::invalid_input(format!("missing face {}", id.0)))
    }

    pub fn edge(&self, id: EdgeId) -> Option<&Edge> {
        self.edges.get(id.0 as usize)
    }

    pub fn find_face(&self, stable_id: &str) -> Option<FaceId> {
        self.faces
            .iter()
            .position(|f| f.stable_id.as_str() == stable_id)
            .map(|i| FaceId(i as u32))
    }

    pub fn find_edge(&self, stable_id: &str) -> Option<EdgeId> {
        self.edges
            .iter()
            .position(|e| e.stable_id.as_str() == stable_id)
            .map(|i| EdgeId(i as u32))
    }

    pub fn surface_frame(&self, id: FaceId) -> Option<crate::geom::Frame> {
        self.surface_rec(id).map(|s| s.frame())
    }

    pub fn surface_rec(&self, id: FaceId) -> Option<&crate::geom::SurfaceRec> {
        let face = self.face(id)?;
        let sid = face.surface?;
        self.surfaces.get(sid.0 as usize)
    }

    pub(crate) fn require_surface(
        &self,
        id: FaceId,
    ) -> Result<&crate::geom::SurfaceRec, KernelError> {
        self.surface_rec(id)
            .ok_or_else(|| KernelError::invalid_input(format!("missing surface for face {}", id.0)))
    }

    pub fn curve_rec(&self, id: CurveId) -> Option<&crate::geom::CurveRec> {
        self.curves.get(id.0 as usize)
    }

    pub fn edge_curve(&self, id: EdgeId) -> Option<&crate::geom::CurveRec> {
        let e = self.edge(id)?;
        let cid = e.curve?;
        self.curve_rec(cid)
    }
}

pub fn default_tolerance() -> f64 {
    MODEL_TOL_MM
}

/// Never smaller than [`MODEL_TOL_MM`]. Non-finite values become the model
/// tolerance. See `TOLERANCES.md`.
pub fn clamp_tolerance(t: f64) -> f64 {
    if t.is_finite() && t >= MODEL_TOL_MM {
        t
    } else {
        MODEL_TOL_MM
    }
}

/// Raise `slot` to `candidate` (after clamping), never shrinking it.
pub fn raise_tolerance(slot: &mut f64, candidate: f64) {
    let next = clamp_tolerance(candidate.max(*slot));
    *slot = next;
}

/// Clamp every vertex/edge/face tolerance up to at least [`MODEL_TOL_MM`].
pub fn clamp_model_tolerances(model: &mut Model) {
    for v in &mut model.vertices {
        v.tolerance = clamp_tolerance(v.tolerance);
    }
    for e in &mut model.edges {
        e.tolerance = clamp_tolerance(e.tolerance);
    }
    for f in &mut model.faces {
        f.tolerance = clamp_tolerance(f.tolerance);
    }
}
