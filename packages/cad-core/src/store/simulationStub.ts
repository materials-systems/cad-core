/**
 * Default simulation workspace state used by the core store.
 * Hosts may overwrite actions via `storeSlice`; the initial object keeps
 * shared keys/values so host UI is unchanged when slices register.
 * Types are structural copies of typical simulation UI state so hosts can
 * narrow them — this module never imports host simulation code.
 */

export type CoreVec3 = { x: number; y: number; z: number };

export type CoreFemFaceRef = {
  featureId: string;
  faceKey: string;
  faceIndex?: number;
};

export type CoreSimulationGate = {
  id: string;
  bodyId: string;
  point: CoreVec3;
  triangleIndex?: number;
};

export type CoreSimulationOverlay =
  | "none"
  | "thickness"
  | "draft"
  | "fill"
  | "displacement"
  | "vonMises";

export type CorePullAxis = "+Z" | "-Z" | "+X" | "-X" | "+Y" | "-Y" | "custom";

export type CoreFemLoadKind = "force" | "pressure";

export type CoreSimulationAnalysis = {
  vertexCount: number;
  triangleCount: number;
  thickness: {
    vertexMm: Float32Array;
    triangleMm: Float32Array;
    stats: {
      minMm: number;
      medianMm: number;
      maxMm: number;
      thinCount: number;
      thickCount: number;
      sampleCount: number;
    };
  };
  draft: {
    triangleClass: Uint8Array;
    passCount: number;
    warningCount: number;
    undercutCount: number;
  };
  fill: {
    arrival: Float32Array;
    normalised: Float32Array;
    maxArrival: number;
    weldPoints: CoreVec3[];
    airTrapPoints: CoreVec3[];
  } | null;
  flow: {
    maxFlowMm: number;
    lt: number;
    limit: number;
    rating: "pass" | "marginal" | "short-shot-risk";
  } | null;
};

export type CoreFemResult = {
  nodeCount: number;
  tetCount: number;
  dof: number;
  iterations: number;
  residual: number;
  maxDisplacementMm: number;
  maxVonMisesMPa: number;
  meanAxialStressMPa: number;
  safetyFactor: number | null;
  safetyBasis: "yield" | "flexural" | null;
  vertexDisplacementMm: Float32Array;
  vertexVonMisesMPa: Float32Array;
  vertexUx: Float32Array;
  vertexUy: Float32Array;
  vertexUz: Float32Array;
  warnings: string[];
  meshHint: string;
  elapsedMs: number;
  cancelled: boolean;
};

export type CoreCatalogGrade = {
  entityId: string;
  name: string;
  slug?: string;
  family?: string;
  source: "campus-plastics" | "wood-database";
  properties: {
    tensileModulusMPa?: number;
    poissonsRatio?: number;
    yieldStrengthMPa?: number;
    tensileStrengthMPa?: number;
    densityKgM3?: number;
    mvrCm3Per10Min?: number;
    shrinkagePct?: number;
    meltTempC?: number;
    moldTempC?: number;
    maxFlowLengthToThickness?: number;
    flexuralStrengthMPa?: number;
    compressiveStrengthMPa?: number;
  };
};

/** Structural stand-in for a host contact-job payload (no host-module import). */
export type CoreContactJobResult = {
  jobId: string;
  status:
    | "queued"
    | "meshing"
    | "solving"
    | "parsing"
    | "done"
    | "failed"
    | "cancelled";
  progress?: { stage: string; percent: number };
  error?: { code?: string; message?: string };
  summary?: {
    maxContactPressureMPa?: number;
    maxDisplacementMm?: number;
    [key: string]: unknown;
  };
  fields: Array<{
    bodyId: string;
    at: string;
    displacementMm?: string;
    vonMisesMPa?: string;
    [key: string]: unknown;
  }>;
};

export interface CoreSimulationState {
  open: boolean;
  bodyId: string | null;
  overlay: CoreSimulationOverlay;
  placingGate: boolean;
  pickingPullFace: boolean;
  pullAxis: CorePullAxis;
  pullDirection: CoreVec3;
  minDraftDeg: number;
  minThicknessMm: number;
  maxThicknessMm: number;
  fillProgress: number;
  gates: CoreSimulationGate[];
  running: boolean;
  error: string | null;
  result: CoreSimulationAnalysis | null;
  catalogQuery: string;
  catalogBusy: boolean;
  catalogGrades: CoreCatalogGrade[];
  catalogError: string | null;
  pickingFemFix: boolean;
  pickingFemLoad: boolean;
  fixedFaces: CoreFemFaceRef[];
  loadFaces: CoreFemFaceRef[];
  loadKind: CoreFemLoadKind;
  loadMagnitude: number;
  loadAxis: CorePullAxis;
  loadDirection: CoreVec3;
  deformScale: number;
  maxTets: number;
  femRunning: boolean;
  femProgress: { stage: string; percent: number } | null;
  femJobId: string | null;
  femResult: CoreFemResult | null;
  femError: string | null;
  contactPinId: string | null;
  contactHostId: string | null;
  contactSlave: CoreFemFaceRef[];
  contactMaster: CoreFemFaceRef[];
  contactFixed: CoreFemFaceRef[];
  contactPull: CoreFemFaceRef[];
  pickingContact: null | "slave" | "master" | "fixed" | "pull";
  contactAnalysis: "press_fit" | "pull_out";
  contactDiametralMm: number;
  contactMu: number;
  contactPullMm: number;
  contactRunning: boolean;
  contactProgress: { stage: string; percent: number } | null;
  contactJobId: string | null;
  contactResult: CoreContactJobResult | null;
  contactError: string | null;
}

export const DEFAULT_CORE_SIMULATION: CoreSimulationState = {
  open: false,
  bodyId: null,
  overlay: "none",
  placingGate: false,
  pickingPullFace: false,
  pullAxis: "+Z",
  pullDirection: { x: 0, y: 0, z: 1 },
  minDraftDeg: 1.0,
  minThicknessMm: 0.8,
  maxThicknessMm: 4.0,
  fillProgress: 1,
  gates: [],
  running: false,
  error: null,
  result: null,
  catalogQuery: "",
  catalogBusy: false,
  catalogGrades: [],
  catalogError: null,
  pickingFemFix: false,
  pickingFemLoad: false,
  fixedFaces: [],
  loadFaces: [],
  loadKind: "force",
  loadMagnitude: 100,
  loadAxis: "-Z",
  loadDirection: { x: 0, y: 0, z: -1 },
  deformScale: 1,
  maxTets: 4_000,
  femRunning: false,
  femProgress: null,
  femJobId: null,
  femResult: null,
  femError: null,
  contactPinId: null,
  contactHostId: null,
  contactSlave: [],
  contactMaster: [],
  contactFixed: [],
  contactPull: [],
  pickingContact: null,
  contactAnalysis: "press_fit",
  contactDiametralMm: 0.04,
  contactMu: 0.2,
  contactPullMm: 0.5,
  contactRunning: false,
  contactProgress: null,
  contactJobId: null,
  contactResult: null,
  contactError: null,
};
