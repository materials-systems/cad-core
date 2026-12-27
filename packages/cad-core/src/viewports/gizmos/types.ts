import type { HudKind, HudState } from "./hudState";
import type { Vec3 } from "./math";

export type TransformGizmoMode = "off" | "translate" | "rotate";

export type BlendKind = "fillet" | "chamfer";

export type GizmoKind = "face-push" | "edge-blend" | "translate" | "rotate";

export type GizmoHandleId =
  | "face-arrow"
  | "edge-radial"
  | "tx"
  | "ty"
  | "tz"
  | "rx"
  | "ry"
  | "rz";

export type GizmoCommit =
  | {
      kind: "face-push";
      featureId: string;
      faceKey: string;
      distanceMm: number;
    }
  | {
      kind: "edge-blend";
      blend: BlendKind;
      featureId: string;
      edgeIndices: number[];
      valueMm: number;
    }
  | {
      kind: "translate";
      featureId: string;
      translationMm: Vec3;
    }
  | {
      kind: "rotate";
      featureId: string;
      axis: "x" | "y" | "z";
      angleDeg: number;
      pivotMm: Vec3;
    };

export type GizmoHudView = {
  visible: boolean;
  kind: HudKind;
  value: number;
  unit: "mm" | "deg";
  text: string;
  screen: { x: number; y: number };
  blendMode?: BlendKind;
  hud: HudState;
};

export const HANDLE_AXIS: Record<
  Extract<GizmoHandleId, "tx" | "ty" | "tz" | "rx" | "ry" | "rz">,
  "x" | "y" | "z"
> = {
  tx: "x",
  ty: "y",
  tz: "z",
  rx: "x",
  ry: "y",
  rz: "z",
};
