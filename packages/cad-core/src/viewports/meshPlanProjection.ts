import type { SketchPlaneId } from "../domain/sketchPlanes";
import { normalizeSketchPlane } from "../domain/sketchPlanes";
import type { Vec2 } from "../domain/types";
import type { MeshBuffers } from "./meshFromDocument";

export type PlanSolidOverlay = {
  featureId: string;
  label: string;
  /** Silhouette segments in projected UV (mm). */
  edges: Array<{ a: Vec2; b: Vec2 }>;
  /** Up-facing triangle UV verts: [au,av, bu,bv, cu,cv, …]. */
  fillTris: Float32Array;
  /** Projection plane used (default top). */
  plane?: SketchPlaneId;
};

const NZ_EPS = 1e-8;
const LEN_EPS = 1e-4;
const Q = 1e4; // quantize mm for UV dedupe

function qKey(u: number, v: number): string {
  return `${Math.round(u * Q)},${Math.round(v * Q)}`;
}

function edgeKey2(i: number, j: number): string {
  return i < j ? `${i}:${j}` : `${j}:${i}`;
}

export type UvProjector = (x: number, y: number, z: number) => Vec2;

const COS30 = Math.sqrt(3) / 2;
const SIN30 = 0.5;

/**
 * Standard engineering isometric (equal XY foreshortening, Z up):
 * u = (x − y) cos 30°, v = (x + y) sin 30° + z.
 */
export function worldToIsometricUv(x: number, y: number, z: number): Vec2 {
  return {
    x: (x - y) * COS30,
    y: (x + y) * SIN30 + z,
  };
}

/** Map world XYZ → plan UV for the given orthographic view. */
export function worldToPlanUv(
  x: number,
  y: number,
  z: number,
  plane: SketchPlaneId | string,
): Vec2 {
  const p = normalizeSketchPlane(plane);
  if (p === "front") return { x, y: z };
  if (p === "side") return { x: y, y: z };
  // Custom sketch layers fall back to Top (XY) — no crash.
  return { x, y };
}

/**
 * Orthographic plan projection of a solid mesh:
 * translucent facing triangles + silhouette edges in UV.
 */
function meshProjectSilhouette(
  mesh: MeshBuffers,
  project: UvProjector,
): {
  edges: Array<{ a: Vec2; b: Vec2 }>;
  fillTris: Float32Array;
} {
  const P = mesh.positions;
  const I = mesh.indices;
  const triN = (I.length / 3) | 0;

  type FaceNz = { nz: number };
  const edgeFaces = new Map<string, FaceNz[]>();
  const fill: number[] = [];

  for (let t = 0; t < triN; t++) {
    const i0 = I[t * 3]!;
    const i1 = I[t * 3 + 1]!;
    const i2 = I[t * 3 + 2]!;
    const a = project(P[i0 * 3]!, P[i0 * 3 + 1]!, P[i0 * 3 + 2]!);
    const b = project(P[i1 * 3]!, P[i1 * 3 + 1]!, P[i1 * 3 + 2]!);
    const c = project(P[i2 * 3]!, P[i2 * 3 + 1]!, P[i2 * 3 + 2]!);
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const nz = ux * vy - uy * vx;
    if (nz > NZ_EPS) {
      fill.push(a.x, a.y, b.x, b.y, c.x, c.y);
    }
    const face = { nz };
    for (const [ia, ib] of [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ] as const) {
      const k = edgeKey2(ia, ib);
      let list = edgeFaces.get(k);
      if (!list) {
        list = [];
        edgeFaces.set(k, list);
      }
      list.push(face);
    }
  }

  const seen = new Set<string>();
  const edges: Array<{ a: Vec2; b: Vec2 }> = [];

  for (const [key, faces] of edgeFaces) {
    const [sa, sb] = key.split(":");
    const i = Number(sa);
    const j = Number(sb);
    let silhouette = faces.length < 2;
    if (!silhouette && faces.length >= 2) {
      const fa = faces[0]!.nz;
      const fb = faces[1]!.nz;
      silhouette =
        fa * fb <= NZ_EPS || Math.abs(fa) < NZ_EPS || Math.abs(fb) < NZ_EPS;
    }
    if (!silhouette) continue;

    const a = project(P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!);
    const b = project(P[j * 3]!, P[j * 3 + 1]!, P[j * 3 + 2]!);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx * dx + dy * dy < LEN_EPS * LEN_EPS) continue;

    const ka = qKey(a.x, a.y);
    const kb = qKey(b.x, b.y);
    const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (seen.has(ek)) continue;
    seen.add(ek);
    edges.push({ a, b });
  }

  return { edges, fillTris: new Float32Array(fill) };
}

/**
 * Orthographic plan projection of a solid mesh:
 * translucent facing triangles + silhouette edges in UV.
 */
export function meshPlanProjection(
  mesh: MeshBuffers,
  plane: SketchPlaneId | undefined = "top",
): {
  edges: Array<{ a: Vec2; b: Vec2 }>;
  fillTris: Float32Array;
} {
  const p = normalizeSketchPlane(plane);
  return meshProjectSilhouette(mesh, (x, y, z) => worldToPlanUv(x, y, z, p));
}

export function meshIsometricProjection(mesh: MeshBuffers): {
  edges: Array<{ a: Vec2; b: Vec2 }>;
  fillTris: Float32Array;
} {
  return meshProjectSilhouette(mesh, worldToIsometricUv);
}

/** @deprecated prefer meshPlanProjection(mesh, "top") */
export function meshXyPlanProjection(mesh: MeshBuffers): {
  edges: Array<{ a: Vec2; b: Vec2 }>;
  fillTris: Float32Array;
} {
  return meshPlanProjection(mesh, "top");
}

/** Axis-aligned UV bounds of projected edges + fill. */
export function planProjectionBounds(proj: {
  edges: Array<{ a: Vec2; b: Vec2 }>;
  fillTris: Float32Array;
}): { minU: number; minV: number; maxU: number; maxV: number } | null {
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  const expand = (u: number, v: number) => {
    minU = Math.min(minU, u);
    minV = Math.min(minV, v);
    maxU = Math.max(maxU, u);
    maxV = Math.max(maxV, v);
  };
  for (const e of proj.edges) {
    expand(e.a.x, e.a.y);
    expand(e.b.x, e.b.y);
  }
  for (let i = 0; i < proj.fillTris.length; i += 2) {
    expand(proj.fillTris[i]!, proj.fillTris[i + 1]!);
  }
  if (!Number.isFinite(minU)) return null;
  return { minU, minV, maxU, maxV };
}

/** Place a UV projection into a sheet view box. */
export function placePlanOverlay(
  proj: { edges: Array<{ a: Vec2; b: Vec2 }>; fillTris: Float32Array },
  box: { originX: number; originY: number; size: number },
  pad = 8,
): { edges: Array<{ a: Vec2; b: Vec2 }>; fillTris: Float32Array } {
  const b = planProjectionBounds(proj);
  if (!b) return { edges: [], fillTris: new Float32Array() };
  const w = Math.max(1e-6, b.maxU - b.minU);
  const h = Math.max(1e-6, b.maxV - b.minV);
  const inner = Math.max(1, box.size - pad * 2);
  const scale = Math.min(inner / w, inner / h);
  const cx = (b.minU + b.maxU) / 2;
  const cy = (b.minV + b.maxV) / 2;
  const ox = box.originX + box.size / 2;
  const oy = box.originY + box.size / 2;
  const map = (u: number, v: number): Vec2 => ({
    x: ox + (u - cx) * scale,
    y: oy + (v - cy) * scale,
  });
  const edges = proj.edges.map((e) => ({
    a: map(e.a.x, e.a.y),
    b: map(e.b.x, e.b.y),
  }));
  const fillTris = new Float32Array(proj.fillTris.length);
  for (let i = 0; i < proj.fillTris.length; i += 2) {
    const p = map(proj.fillTris[i]!, proj.fillTris[i + 1]!);
    fillTris[i] = p.x;
    fillTris[i + 1] = p.y;
  }
  return { edges, fillTris };
}

/** Map a UV projection through an arbitrary sheet transform. */
export function mapPlanOverlay(
  proj: { edges: Array<{ a: Vec2; b: Vec2 }>; fillTris: Float32Array },
  map: (u: number, v: number) => Vec2,
): { edges: Array<{ a: Vec2; b: Vec2 }>; fillTris: Float32Array } {
  const edges = proj.edges.map((e) => ({
    a: map(e.a.x, e.a.y),
    b: map(e.b.x, e.b.y),
  }));
  const fillTris = new Float32Array(proj.fillTris.length);
  for (let i = 0; i < proj.fillTris.length; i += 2) {
    const p = map(proj.fillTris[i]!, proj.fillTris[i + 1]!);
    fillTris[i] = p.x;
    fillTris[i + 1] = p.y;
  }
  return { edges, fillTris };
}
