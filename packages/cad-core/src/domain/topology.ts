/**
 * Topology helpers for L0 face/edge selection and L1 live edit.
 * Face identity prefers OCCT sub-shape hashes, or Rust 3D provenance ids
 * (`f:feat/…`) when the experimental kernel tessellates the solid directly.
 */

import type { SurfaceData, SurfaceKind } from "occt-wasm";

/** What the 3D (and select) tools resolve clicks to. */
export type SelectionFilter = "body" | "face" | "edge" | "sketch";

/** Stable-enough reference to a face on a rebuilt solid feature. */
export type FaceRef = {
  featureId: string;
  /**
   * OCCT `subShapeHashes(..., "face")` decimal string, or a Rust 3D
   * provenance id (`f:feat/…`) when the solid was tessellated natively.
   */
  faceKey: string;
  /** Index into `getSubShapes(shape, "face")` when last resolved; may go stale. */
  faceIndex?: number;
};

/** Stable-enough reference to an edge on a rebuilt solid feature. */
export type EdgeRef = {
  featureId: string;
  /**
   * OCCT `subShapeHashes(..., "edge")` decimal string, or a Rust 3D
   * provenance id (`e:feat/…`) when the solid was tessellated natively.
   */
  edgeKey: string;
  edgeIndex?: number;
};

/** Stable-enough reference to a vertex on a rebuilt solid feature. */
export type VertexRef = {
  featureId: string;
  /**
   * Rust 3D provenance id (`v:feat/…`), or an OCCT hash decimal string
   * when the solid was tessellated by OCCT.
   */
  vertexKey: string;
  vertexIndex?: number;
};

export type FaceFrame = {
  origin: { x: number; y: number; z: number };
  u: { x: number; y: number; z: number };
  v: { x: number; y: number; z: number };
  n: { x: number; y: number; z: number };
};

export function faceKeyFromHash(hash: number): string {
  return String(hash >>> 0);
}

export function isPlanarSurfaceKind(kind: SurfaceKind | string): boolean {
  return kind === "plane";
}

/** Build a world frame from OCCT surfaceData when the face is planar. */
export function faceFrameFromSurfaceData(
  data: SurfaceData,
): FaceFrame | null {
  if (data.kind !== "plane") return null;
  const n = data.normal;
  const nLen = Math.hypot(n.x, n.y, n.z) || 1;
  const nn = { x: n.x / nLen, y: n.y / nLen, z: n.z / nLen };
  const origin = data.location;
  const xDir = data.xDirection;
  const uLen = Math.hypot(xDir.x, xDir.y, xDir.z) || 1;
  const u = { x: xDir.x / uLen, y: xDir.y / uLen, z: xDir.z / uLen };
  const v = {
    x: nn.y * u.z - nn.z * u.y,
    y: nn.z * u.x - nn.x * u.z,
    z: nn.x * u.y - nn.y * u.x,
  };
  return { origin: { ...origin }, u, v, n: nn };
}

/**
 * occt-wasm `meshShape` stores faceGroups as
 * `[indexStart, indexCount, faceHash]` (scale 3). Some tests / older
 * buffers use triangle units (scale 1). Detect from the counts.
 */
export function faceGroupIndexScale(
  faceGroups: Int32Array,
  triangleCount?: number,
): 1 | 3 {
  let sum = 0;
  let allDiv3 = true;
  for (let i = 0; i + 2 < faceGroups.length; i += 3) {
    const start = faceGroups[i]!;
    const count = faceGroups[i + 1]!;
    sum += count;
    if (start % 3 !== 0 || count % 3 !== 0) allDiv3 = false;
  }
  if (triangleCount != null && triangleCount > 0) {
    if (sum === triangleCount * 3) return 3;
    if (sum === triangleCount) return 1;
  }
  return allDiv3 && sum > 0 ? 3 : 1;
}

export function forEachFaceGroup(
  faceGroups: Int32Array,
  fn: (
    triStart: number,
    triCount: number,
    faceHash: number,
    groupIndex: number,
  ) => void,
  triangleCount?: number,
): void {
  const scale = faceGroupIndexScale(faceGroups, triangleCount);
  let groupIndex = 0;
  for (let i = 0; i + 2 < faceGroups.length; i += 3) {
    fn(
      faceGroups[i]! / scale,
      faceGroups[i + 1]! / scale,
      faceGroups[i + 2]!,
      groupIndex,
    );
    groupIndex += 1;
  }
}

/** Resolve a face-group slot to a pick key (Rust provenance id, else OCCT hash). */
export function faceKeyForGroup(
  faceGroups: Int32Array,
  groupIndex: number,
  faceKeys?: string[] | null,
): string | null {
  if (faceKeys && groupIndex >= 0 && groupIndex < faceKeys.length) {
    const key = faceKeys[groupIndex];
    if (key) return key;
  }
  const hash = faceGroups[groupIndex * 3 + 2];
  if (hash == null) return null;
  return faceKeyFromHash(hash);
}

/** Map a triangle index into an OCCT face hash via meshShape faceGroups. */
export function faceHashForTriangle(
  faceGroups: Int32Array | undefined,
  triangleIndex: number,
  triangleCount?: number,
): number | null {
  if (!faceGroups || faceGroups.length < 3 || triangleIndex < 0) return null;
  let found: number | null = null;
  forEachFaceGroup(
    faceGroups,
    (triStart, triCount, faceHash) => {
      if (found != null) return;
      if (triangleIndex >= triStart && triangleIndex < triStart + triCount) {
        found = faceHash;
      }
    },
    triangleCount,
  );
  return found;
}

export function sameFaceRef(a: FaceRef | null, b: FaceRef | null): boolean {
  if (!a || !b) return false;
  return a.featureId === b.featureId && a.faceKey === b.faceKey;
}
