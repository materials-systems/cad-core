//! Topology layer: B-rep entities and ids.
//!
//! Phase 0 defines the types and a validator skeleton. Euler operators and
//! modelling operations are Phase 1.

use serde::{Deserialize, Serialize};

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

    pub fn face(&self, id: FaceId) -> Option<&Face> {
        self.faces.get(id.0 as usize)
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
