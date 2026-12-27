/**
 * Map editor features onto `kernel3d_eval` ops. Returns a rust-handled
 * solid (direct tessellation, no STEP round-trip) or `null` so rebuild
 * can run OCCT.
 */
import type { PlaneFrame } from "../domain/planeFrame";
import { frameToWorld } from "../domain/planeFrame";
import {
  sketchCustomFrame,
  sketchPlaneId,
  sketchPlaneZMm,
} from "../domain/layers";
import type { SketchLoop } from "../domain/regions";
import type { RevolveAxis2 } from "../domain/revolveAxis";
import { planeNormal, sketchToWorld, type SketchPlaneId } from "../domain/sketchPlanes";
import type {
  CadDocument,
  ExtrudeFeature,
  Vec2,
} from "../domain/types";
import { rustEdgeIds, rustFaceIds } from "./rust3dClient";
import {
  rustEvalModel,
  rustModelForShape,
  type RebuildKernelCtx,
  type RustSolid,
} from "./dispatcher";
import {
  curve3FromWorldPath,
  frameDtoFromPlaneFrame,
  frameDtoFromSketchPlane,
  polyProfileFromRings,
  type ExtrudeExtentDto,
  type FrameDto,
  type PolyProfileDto,
} from "./profiles";

function circleLoopPts(loop: SketchLoop): Vec2[] {
  if (loop.kind === "poly") return loop.pts;
  const pts: Vec2[] = [];
  const n = 64;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({
      x: loop.center.x + Math.cos(a) * loop.radius,
      y: loop.center.y + Math.sin(a) * loop.radius,
    });
  }
  return pts;
}

function profileFromLoops(
  outer: SketchLoop,
  holes: SketchLoop[],
  frame: FrameDto,
): PolyProfileDto | null {
  return polyProfileFromRings(
    [circleLoopPts(outer), ...holes.map(circleLoopPts)],
    frame,
  );
}

function sketchFrameDto(
  doc: CadDocument,
  sketchId: string,
  offsetAlongNormal = 0,
): FrameDto {
  const custom = sketchCustomFrame(doc, sketchId);
  if (custom) return frameDtoFromPlaneFrame(custom);
  return frameDtoFromSketchPlane(sketchPlaneId(doc, sketchId), offsetAlongNormal);
}

function extrudeExtent(
  f: ExtrudeFeature,
  offsetMm: number,
  depthMm: number,
  depth2Mm: number,
): ExtrudeExtentDto {
  const dir = f.direction ?? "positive";
  if (dir === "midplane") {
    return { kind: "midplane", depth: depthMm, offset: offsetMm };
  }
  if (dir === "twoDir") {
    return {
      kind: "two_direction",
      positive: depthMm,
      negative: depth2Mm,
      offset: offsetMm,
    };
  }
  return { kind: "blind", depth: depthMm, offset: offsetMm };
}

export async function rustExtrudeRings(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    rings: Vec2[][];
    frame: FrameDto;
    extent: ExtrudeExtentDto;
    combine?: ExtrudeFeature["combine"];
    targetModel?: unknown;
  },
): Promise<RustSolid | null> {
  const profile = polyProfileFromRings(opts.rings, opts.frame);
  if (!profile) return null;
  const extruded = await rustEvalModel(ctx, opts.featureId, "extrude", {
    feature_id: opts.featureId,
    profile,
    extent: opts.extent,
  });
  if (!extruded) return null;
  if (
    opts.combine &&
    opts.combine !== "none" &&
    opts.targetModel
  ) {
    const op =
      opts.combine === "intersect"
        ? "intersection"
        : opts.combine === "union"
          ? "union"
          : opts.combine === "difference"
            ? "difference"
            : opts.combine;
    return rustEvalModel(ctx, opts.featureId, "boolean", {
      op,
      a: opts.targetModel,
      b: extruded.model,
      feature_id: opts.featureId,
    });
  }
  return extruded;
}

export async function rustExtrudeRegions(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    outer: SketchLoop;
    holes: SketchLoop[];
    frame: FrameDto;
    extent: ExtrudeExtentDto;
    booleanOp?: "join" | "cut";
    targetModel?: unknown;
  },
): Promise<RustSolid | null> {
  const profile = profileFromLoops(opts.outer, opts.holes, opts.frame);
  if (!profile) return null;
  const extruded = await rustEvalModel(ctx, opts.featureId, "extrude", {
    feature_id: opts.featureId,
    profile,
    extent: opts.extent,
  });
  if (!extruded) return null;
  if (opts.booleanOp && opts.targetModel) {
    const op = opts.booleanOp === "cut" ? "difference" : "union";
    return rustEvalModel(ctx, opts.featureId, "boolean", {
      op,
      a: opts.targetModel,
      b: extruded.model,
      feature_id: opts.featureId,
    });
  }
  return extruded;
}

export async function rustRevolve(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    rings: Vec2[][];
    frame: FrameDto;
    axis: RevolveAxis2;
    angleDeg: number;
  },
): Promise<RustSolid | null> {
  const profile = polyProfileFromRings(opts.rings, opts.frame);
  if (!profile) return null;
  const angle = (opts.angleDeg / 180) * Math.PI;
  return rustEvalModel(ctx, opts.featureId, "revolve", {
    feature_id: opts.featureId,
    profile,
    axis_origin: [opts.axis.origin.x, opts.axis.origin.y],
    axis_direction: [opts.axis.direction.x, opts.axis.direction.y],
    angle,
    segment_count: 32,
  });
}

export async function rustBoolean(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    op: "fuse" | "cut" | "common";
    a: unknown;
    b: unknown;
  },
): Promise<RustSolid | null> {
  const op =
    opts.op === "fuse"
      ? "union"
      : opts.op === "cut"
        ? "difference"
        : "intersection";
  return rustEvalModel(ctx, opts.featureId, "boolean", {
    op,
    a: opts.a,
    b: opts.b,
    feature_id: opts.featureId,
  });
}

export async function rustTransform(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    matrix: number[];
  },
): Promise<RustSolid | null> {
  if (opts.matrix.length !== 16) {
    ctx.fallbackReason = "rust-3d transform: matrix must be 16 numbers";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "transform", {
    model: opts.model,
    matrix: opts.matrix,
  });
}

export async function rustLinearPattern(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    countX: number;
    countY: number;
    spacingX: number;
    spacingY: number;
  },
): Promise<RustSolid | null> {
  const nx = Math.max(1, Math.round(opts.countX) || 1);
  const ny = Math.max(1, Math.round(opts.countY) || 1);
  if (nx > 1 && ny > 1) {
    ctx.fallbackReason = "NotImplemented: 2D linear pattern";
    return null;
  }
  if (nx === 1 && ny === 1) {
    return rustEvalModel(ctx, opts.featureId, "transform", {
      model: opts.model,
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    });
  }
  const count = nx > 1 ? nx : ny;
  const spacing = nx > 1 ? opts.spacingX : opts.spacingY;
  const direction: [number, number, number] =
    nx > 1 ? [1, 0, 0] : [0, 1, 0];
  return rustEvalModel(ctx, opts.featureId, "linear_pattern", {
    model: opts.model,
    count,
    spacing,
    direction,
  });
}

export async function rustCircularPattern(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    count: number;
    angleDeg: number;
    axis: "x" | "y" | "z";
  },
): Promise<RustSolid | null> {
  const axis_direction: [number, number, number] =
    opts.axis === "x"
      ? [1, 0, 0]
      : opts.axis === "y"
        ? [0, 1, 0]
        : [0, 0, 1];
  return rustEvalModel(ctx, opts.featureId, "circular_pattern", {
    model: opts.model,
    count: Math.max(2, Math.round(opts.count) || 2),
    angle: (opts.angleDeg / 180) * Math.PI,
    axis_origin: [0, 0, 0],
    axis_direction,
  });
}

export async function rustMirror(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    plane: SketchPlaneId;
  },
): Promise<RustSolid | null> {
  const n = planeNormal(opts.plane);
  return rustEvalModel(ctx, opts.featureId, "mirror", {
    model: opts.model,
    origin: [0, 0, 0],
    normal: [n.x, n.y, n.z],
  });
}

function pickIds(all: string[], indices?: number[]): string[] {
  if (!indices || indices.length === 0) return all;
  return indices
    .filter((i) => i >= 0 && i < all.length)
    .map((i) => all[i]!);
}

export async function rustFillet(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    radius: number;
    edgeIndices?: number[];
    edgeKeys?: string[];
  },
): Promise<RustSolid | null> {
  const all = rustEdgeIds(opts.model);
  const edge_ids =
    opts.edgeKeys && opts.edgeKeys.length > 0
      ? opts.edgeKeys.filter((k) => all.includes(k))
      : pickIds(all, opts.edgeIndices);
  if (edge_ids.length === 0) {
    ctx.fallbackReason = "rust-3d fillet: no edge ids";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "fillet", {
    model: opts.model,
    edge_ids,
    radius: opts.radius,
    feature_id: opts.featureId,
  });
}

export async function rustChamfer(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    distance: number;
    edgeIndices?: number[];
  },
): Promise<RustSolid | null> {
  const edge_ids = pickIds(rustEdgeIds(opts.model), opts.edgeIndices);
  if (edge_ids.length === 0) {
    ctx.fallbackReason = "rust-3d chamfer: no edge ids";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "chamfer", {
    model: opts.model,
    edge_ids,
    distance: opts.distance,
    feature_id: opts.featureId,
  });
}

export async function rustShell(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    thickness: number;
    direction?: "inward" | "outward";
    faceIndices?: number[];
    openFaceKeys?: string[];
  },
): Promise<RustSolid | null> {
  const faces = rustFaceIds(opts.model);
  const open_face_ids =
    opts.openFaceKeys && opts.openFaceKeys.length > 0
      ? opts.openFaceKeys.filter((k) => faces.includes(k))
      : pickIds(faces, opts.faceIndices);
  return rustEvalModel(ctx, opts.featureId, "shell", {
    model: opts.model,
    thickness: opts.thickness,
    direction: opts.direction ?? "inward",
    open_face_ids,
    feature_id: opts.featureId,
  });
}

export async function rustOffsetFace(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    faceKey: string;
    distance: number;
  },
): Promise<RustSolid | null> {
  if (!opts.faceKey) {
    ctx.fallbackReason = "rust-3d offset_face: no face id";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "offset_face", {
    model: opts.model,
    face_id: opts.faceKey,
    distance: opts.distance,
    edit_id: opts.featureId,
  });
}

export async function rustMoveFace(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    faceKey: string;
    translation: [number, number, number];
  },
): Promise<RustSolid | null> {
  if (!opts.faceKey) {
    ctx.fallbackReason = "rust-3d move_face: no face id";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "move_face", {
    model: opts.model,
    face_id: opts.faceKey,
    translation: opts.translation,
    edit_id: opts.featureId,
  });
}

export async function rustMoveEdge(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    edgeKey: string;
    translation: [number, number, number];
  },
): Promise<RustSolid | null> {
  if (!opts.edgeKey) {
    ctx.fallbackReason = "rust-3d move_edge: no edge id";
    return null;
  }
  return rustEvalModel(ctx, opts.featureId, "move_edge", {
    model: opts.model,
    edge_id: opts.edgeKey,
    translation: opts.translation,
    edit_id: opts.featureId,
  });
}

export async function rustThicken(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    model: unknown;
    distance: number;
  },
): Promise<RustSolid | null> {
  return rustEvalModel(ctx, opts.featureId, "thicken", {
    model: opts.model,
    distance: opts.distance,
    feature_id: opts.featureId,
  });
}

export async function rustLoft(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    profiles: PolyProfileDto[];
    ruled?: boolean;
  },
): Promise<RustSolid | null> {
  if (opts.profiles.length < 2) return null;
  return rustEvalModel(ctx, opts.featureId, "loft", {
    feature_id: opts.featureId,
    profiles: opts.profiles,
    smooth: !opts.ruled,
    cap: true,
  });
}

export async function rustSweep(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    profile: PolyProfileDto;
    path: Array<{ x: number; y: number; z: number }>;
  },
): Promise<RustSolid | null> {
  const path = curve3FromWorldPath(opts.path);
  if (!path) return null;
  return rustEvalModel(ctx, opts.featureId, "sweep", {
    feature_id: opts.featureId,
    profile: opts.profile,
    path,
    cap: true,
  });
}

export async function rustPipe(
  ctx: RebuildKernelCtx,
  opts: {
    featureId: string;
    path: Array<{ x: number; y: number; z: number }>;
    radius: number;
  },
): Promise<RustSolid | null> {
  const path = curve3FromWorldPath(opts.path);
  if (!path) return null;
  return rustEvalModel(ctx, opts.featureId, "pipe", {
    feature_id: opts.featureId,
    path,
    radius: opts.radius,
    cap: true,
  });
}

export function pathToWorld(
  path: Vec2[],
  plane: SketchPlaneId,
  offsetMm: number,
  frame?: PlaneFrame,
): Array<{ x: number; y: number; z: number }> {
  return path.map((p) => {
    if (frame) return frameToWorld(frame, p.x, p.y, 0);
    return sketchToWorld(plane, p.x, p.y, offsetMm);
  });
}

export function loftProfileForSketch(
  doc: CadDocument,
  sketchId: string,
  ring: Vec2[],
): PolyProfileDto | null {
  const custom = sketchCustomFrame(doc, sketchId);
  const frame = custom
    ? frameDtoFromPlaneFrame(custom)
    : frameDtoFromSketchPlane(
        sketchPlaneId(doc, sketchId),
        sketchPlaneZMm(doc, sketchId),
      );
  return polyProfileFromRings([ring], frame);
}

export {
  rustModelForShape,
  sketchFrameDto,
  extrudeExtent,
  profileFromLoops,
};
