/**
 * Native face / edge / vertex picking on Rust 3D tessellation buffers.
 * Maps viewport hits to provenance ids (`faceKey` / `edgeKey` / `vertexKey`).
 */
import type { EdgeRef, FaceRef, VertexRef } from "../domain/topology";
import {
  faceHashForTriangle,
  faceKeyForGroup,
  faceKeyFromHash,
  forEachFaceGroup,
} from "../domain/topology";
import type { OcctEdgePolyline } from "../kernel/occtClient";
import type {
  MeshBuffers,
  MeshEdgePolyline,
  MeshVertex,
} from "../viewports/meshFromDocument";

export function faceRefFromRustHit(
  featureId: string,
  mesh: Pick<MeshBuffers, "faceGroups" | "faceKeys">,
  triangleIndex: number | undefined,
): FaceRef | null {
  if (triangleIndex == null || triangleIndex < 0) return null;
  const groups = mesh.faceGroups;
  if (!groups) return null;
  let found: FaceRef | null = null;
  forEachFaceGroup(groups, (triStart, triCount, hash, groupIndex) => {
    if (found) return;
    if (triangleIndex >= triStart && triangleIndex < triStart + triCount) {
      const key =
        faceKeyForGroup(groups, groupIndex, mesh.faceKeys) ??
        faceKeyFromHash(hash);
      found = { featureId, faceKey: key, faceIndex: groupIndex };
    }
  });
  return found;
}

export function trianglesForFaceKey(
  mesh: Pick<MeshBuffers, "faceGroups" | "faceKeys">,
  faceKey: string,
  triangleCount?: number,
): number[] {
  const groups = mesh.faceGroups;
  if (!groups) return [];
  const numeric = Number(faceKey);
  const wantHash = Number.isFinite(numeric) ? numeric >>> 0 : null;
  const out: number[] = [];
  forEachFaceGroup(
    groups,
    (triStart, triCount, hash, groupIndex) => {
      const key = faceKeyForGroup(groups, groupIndex, mesh.faceKeys);
      const match =
        (key != null && key === faceKey) ||
        (wantHash != null && (hash >>> 0) === wantHash);
      if (!match) return;
      for (let t = 0; t < triCount; t++) out.push(triStart + t);
    },
    triangleCount,
  );
  return out;
}

export function rustEdgesToPickPolylines(
  edges: MeshEdgePolyline[] | undefined,
): OcctEdgePolyline[] {
  if (!edges) return [];
  return edges.map((e) => ({
    index: e.edgeIndex,
    points: e.positions,
    edgeKey: e.edgeKey,
  }));
}

export function edgeRefFromPick(
  featureId: string,
  edges: MeshEdgePolyline[] | undefined,
  edgeIndex: number | null,
): EdgeRef | null {
  if (edgeIndex == null || !edges) return null;
  const e = edges.find((x) => x.edgeIndex === edgeIndex) ?? edges[edgeIndex];
  if (!e) return null;
  return { featureId, edgeKey: e.edgeKey, edgeIndex: e.edgeIndex };
}

export function pickVertexIndex(
  vertices: MeshVertex[] | undefined,
  hit: { x: number; y: number; z: number },
  maxDistMm = 0.75,
): number | null {
  if (!vertices || vertices.length === 0) return null;
  let best: number | null = null;
  let bestD = maxDistMm;
  for (const v of vertices) {
    const dx = v.position[0] - hit.x;
    const dy = v.position[1] - hit.y;
    const dz = v.position[2] - hit.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < bestD) {
      bestD = d;
      best = v.vertexIndex;
    }
  }
  return best;
}

export function vertexRefFromPick(
  featureId: string,
  vertices: MeshVertex[] | undefined,
  vertexIndex: number | null,
): VertexRef | null {
  if (vertexIndex == null || !vertices) return null;
  const v =
    vertices.find((x) => x.vertexIndex === vertexIndex) ?? vertices[vertexIndex];
  if (!v) return null;
  return { featureId, vertexKey: v.vertexKey, vertexIndex: v.vertexIndex };
}

/** Resolve a triangle to a FaceRef using mesh userData (OCCT hash or Rust id). */
export function faceRefFromMeshHit(
  featureId: string,
  faceGroups: Int32Array | undefined,
  triangleIndex: number | undefined,
  faceKeys?: string[],
): FaceRef | null {
  if (faceKeys && faceKeys.length > 0) {
    return faceRefFromRustHit(
      featureId,
      { faceGroups, faceKeys },
      triangleIndex,
    );
  }
  if (triangleIndex == null || triangleIndex < 0) return null;
  const hash = faceHashForTriangle(faceGroups, triangleIndex);
  if (hash == null) return null;
  return { featureId, faceKey: faceKeyFromHash(hash) };
}
