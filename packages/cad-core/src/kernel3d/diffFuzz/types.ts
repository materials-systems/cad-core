/** Shared types for the Rust 3D vs OCCT differential harness. */

export const DEFAULT_SEED = 20261227;

export type FamilyId =
  | "primitives_booleans"
  | "fillets_chamfers"
  | "shell_thicken_offset_draft"
  | "nurbs_loft_sweep_pipe"
  | "step_stress";

export type KernelSide = "rust" | "occt";

export type KernelErrorKind =
  | "ok"
  | "unsupported"
  | "invalid"
  | "failed"
  | "panic";

export type Metrics = {
  volume: number;
  area: number;
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  watertightBrep: boolean;
  meshTriangles: number;
  meshWatertight: boolean;
  meshBoundaryEdges: number;
  meshNonManifoldEdges: number;
};

export type SideResult =
  | { kind: "ok"; metrics: Metrics; note?: string }
  | { kind: Exclude<KernelErrorKind, "ok">; message: string };

export type CaseStatus = "pass" | "gap" | "fail";

export type CaseResult = {
  id: string;
  family: FamilyId;
  seed: number;
  rust: SideResult;
  occt: SideResult;
  status: CaseStatus;
  reason: string;
};

export type FamilyScore = {
  family: FamilyId | "all";
  total: number;
  pass: number;
  gap: number;
  fail: number;
  passRate: number;
};

export type Scoreboard = {
  seed: number;
  apiVersion: number;
  generatedAt: string;
  families: FamilyScore[];
  totals: FamilyScore;
  knownGaps: Array<{ id: string; family: FamilyId; reason: string }>;
  failures: Array<{ id: string; family: FamilyId; reason: string }>;
  rerun: string;
};

export type Primitive =
  | {
      kind: "box";
      dx: number;
      dy: number;
      dz: number;
      origin?: [number, number, number];
    }
  | {
      kind: "cylinder";
      r: number;
      h: number;
      origin?: [number, number, number];
    };

export type Scenario =
  | {
      id: string;
      family: FamilyId;
      kind: "primitive";
      shape: Primitive;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "boolean";
      op: "union" | "difference" | "intersect";
      a: Primitive;
      b: Primitive;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "fillet";
      shape: Primitive;
      radius: number;
      selection: "first-vertical" | "three-corner" | "two-corner";
      expectGap?: boolean;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "chamfer";
      shape: Primitive;
      distance: number;
      distance2?: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "variable-fillet";
      shape: Primitive;
      rStart: number;
      rEnd: number;
      expectGap?: boolean;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "shell";
      shape: Primitive;
      thickness: number;
      direction: "inward" | "outward";
      openTop?: boolean;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "thicken";
      shape: Primitive;
      distance: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "draft";
      shape: Primitive;
      angleDeg: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "offset";
      shape: Primitive;
      distance: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "loft";
      w: number;
      d: number;
      h: number;
      topScale?: number;
      smooth?: boolean;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "sweep";
      w: number;
      d: number;
      length: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "pipe";
      radius: number;
      length: number;
      inner?: number;
      volTol?: number;
    }
  | {
      id: string;
      family: FamilyId;
      kind: "step-file";
      file: string;
      heal?: boolean;
      expectVolume?: number;
      volTol?: number;
    };

export const DEFAULT_VOL_TOL = 0.02;
export const DEFAULT_AREA_TOL = 0.12;
export const DEFAULT_BBOX_TOL_MM = 0.75;
export const PIPE_VOL_TOL = 0.08;
