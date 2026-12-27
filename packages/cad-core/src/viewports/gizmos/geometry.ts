/**
 * Mesh-space gizmo anchors: face centroid/normal, edge midpoint/tangent,
 * body centroid. Works for OCCT hashes and Rust 3D provenance ids.
 */

import { trianglesForFaceKey } from "../../kernel3d/pick";
import type { MeshEdgePolyline } from "../meshFromDocument";
import { vec, vecAdd, vecCross, vecLength, vecNormalize, vecScale, type Vec3 } from "./math";

export type FaceAnchor = {
  centroid: Vec3;
  normal: Vec3;
};

export type EdgeAnchor = {
  midpoint: Vec3;
  tangent: Vec3;
  length: number;
};

export type IndexedPositions = {
  positions: ArrayLike<number>;
  indices?: ArrayLike<number> | null;
  faceGroups?: Int32Array;
  faceKeys?: string[] | null;
};

function triangleCentroid(
  positions: ArrayLike<number>,
  ia: number,
  ib: number,
  ic: number,
): Vec3 {
  return {
    x: (positions[ia * 3]! + positions[ib * 3]! + positions[ic * 3]!) / 3,
    y:
      (positions[ia * 3 + 1]! +
        positions[ib * 3 + 1]! +
        positions[ic * 3 + 1]!) /
      3,
    z:
      (positions[ia * 3 + 2]! +
        positions[ib * 3 + 2]! +
        positions[ic * 3 + 2]!) /
      3,
  };
}

function triangleNormal(
  positions: ArrayLike<number>,
  ia: number,
  ib: number,
  ic: number,
): Vec3 {
  const ax = positions[ib * 3]! - positions[ia * 3]!;
  const ay = positions[ib * 3 + 1]! - positions[ia * 3 + 1]!;
  const az = positions[ib * 3 + 2]! - positions[ia * 3 + 2]!;
  const bx = positions[ic * 3]! - positions[ia * 3]!;
  const by = positions[ic * 3 + 1]! - positions[ia * 3 + 1]!;
  const bz = positions[ic * 3 + 2]! - positions[ia * 3 + 2]!;
  return vecCross({ x: ax, y: ay, z: az }, { x: bx, y: by, z: bz });
}

function triangleArea(n: Vec3): number {
  return vecLength(n) * 0.5;
}

/** Area-weighted centroid + mean normal of a face (from mesh triangles). */
export function faceAnchorFromMesh(
  mesh: IndexedPositions,
  faceKey: string,
): FaceAnchor | null {
  const pos = mesh.positions;
  const idx = mesh.indices;
  const nPos = Math.floor(pos.length / 3);
  const nTri = idx
    ? Math.floor(idx.length / 3)
    : Math.floor(nPos / 3);
  const tris =
    mesh.faceGroups && mesh.faceGroups.length > 0
      ? trianglesForFaceKey(
          { faceGroups: mesh.faceGroups, faceKeys: mesh.faceKeys ?? undefined },
          faceKey,
          nTri,
        )
      : [];
  if (tris.length === 0) return null;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let areaSum = 0;
  for (const t of tris) {
    let ia: number;
    let ib: number;
    let ic: number;
    if (idx) {
      const base = t * 3;
      ia = idx[base]!;
      ib = idx[base + 1]!;
      ic = idx[base + 2]!;
    } else {
      ia = t * 3;
      ib = t * 3 + 1;
      ic = t * 3 + 2;
    }
    const n = triangleNormal(pos, ia, ib, ic);
    const area = triangleArea(n);
    const c = triangleCentroid(pos, ia, ib, ic);
    cx += c.x * area;
    cy += c.y * area;
    cz += c.z * area;
    nx += n.x;
    ny += n.y;
    nz += n.z;
    areaSum += area;
  }
  if (areaSum < 1e-18) return null;
  const centroid = { x: cx / areaSum, y: cy / areaSum, z: cz / areaSum };
  const normal =
    vecNormalize({ x: nx, y: ny, z: nz }) ?? { x: 0, y: 0, z: 1 };
  return { centroid, normal };
}

export function edgeAnchorFromPolyline(
  points: ArrayLike<number>,
): EdgeAnchor | null {
  if (points.length < 6) return null;
  let length = 0;
  for (let i = 3; i + 2 < points.length; i += 3) {
    length += Math.hypot(
      points[i]! - points[i - 3]!,
      points[i + 1]! - points[i - 2]!,
      points[i + 2]! - points[i - 1]!,
    );
  }
  if (length < 1e-12) {
    return {
      midpoint: vec(points[0]!, points[1]!, points[2]!),
      tangent: { x: 1, y: 0, z: 0 },
      length: 0,
    };
  }
  const half = length * 0.5;
  let acc = 0;
  let midpoint = vec(points[0]!, points[1]!, points[2]!);
  let tangent = { x: 1, y: 0, z: 0 };
  for (let i = 3; i + 2 < points.length; i += 3) {
    const ax = points[i - 3]!;
    const ay = points[i - 2]!;
    const az = points[i - 1]!;
    const bx = points[i]!;
    const by = points[i + 1]!;
    const bz = points[i + 2]!;
    const seg = Math.hypot(bx - ax, by - ay, bz - az);
    if (acc + seg >= half) {
      const t = seg > 1e-12 ? (half - acc) / seg : 0;
      midpoint = {
        x: ax + (bx - ax) * t,
        y: ay + (by - ay) * t,
        z: az + (bz - az) * t,
      };
      tangent = vecNormalize({ x: bx - ax, y: by - ay, z: bz - az }) ?? tangent;
      break;
    }
    acc += seg;
    tangent = vecNormalize({ x: bx - ax, y: by - ay, z: bz - az }) ?? tangent;
  }
  return { midpoint, tangent, length };
}

export function edgeAnchorFromMeshEdges(
  edges: readonly MeshEdgePolyline[] | undefined,
  edgeIndex: number | undefined,
  edgeKey?: string,
): EdgeAnchor | null {
  if (!edges || edges.length === 0) return null;
  const found =
    (edgeKey
      ? edges.find((e) => e.edgeKey === edgeKey)
      : undefined) ??
    (edgeIndex != null ? edges.find((e) => e.edgeIndex === edgeIndex) : undefined) ??
    (edgeIndex != null ? edges[edgeIndex] : undefined);
  if (!found) return null;
  return edgeAnchorFromPolyline(found.positions);
}

export function bodyCentroidFromPositions(
  positions: ArrayLike<number>,
): Vec3 | null {
  const n = Math.floor(positions.length / 3);
  if (n <= 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < n; i++) {
    x += positions[i * 3]!;
    y += positions[i * 3 + 1]!;
    z += positions[i * 3 + 2]!;
  }
  return vecScale({ x, y, z }, 1 / n);
}

export function combineEdgeAnchors(
  anchors: readonly EdgeAnchor[],
): EdgeAnchor | null {
  if (anchors.length === 0) return null;
  if (anchors.length === 1) return anchors[0]!;
  let c = vec(0, 0, 0);
  let t = vec(0, 0, 0);
  let length = 0;
  for (const a of anchors) {
    c = vecAdd(c, a.midpoint);
    t = vecAdd(t, a.tangent);
    length += a.length;
  }
  const n = anchors.length;
  return {
    midpoint: vecScale(c, 1 / n),
    tangent: vecNormalize(t) ?? anchors[0]!.tangent,
    length: length / n,
  };
}
