/**
 * Convert cad-kernel-3d WASM tessellation output into editor MeshBuffers
 * (typed arrays + provenance ids for native picking).
 */
import type {
  MeshBuffers,
  MeshEdgePolyline,
  MeshVertex,
} from "../viewports/meshFromDocument";
import {
  asFloat32Array,
  asNumber,
  asRecord,
  asUint32Array,
  asVec3,
  entityId,
  listOf,
} from "./json";

/** Matches `cad_kernel_3d::TessellateOptions` and OCCT viewport deflection. */
export const DEFAULT_RUST_TESSELLATE_OPTIONS = {
  chord_tol_mm: 0.1,
  angle_tol_rad: 0.1,
} as const;

export type RustTessellateOptions = {
  chord_tol_mm: number;
  angle_tol_rad: number;
};

function groupKey(rec: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (k in rec) return rec[k];
  }
  return undefined;
}

/**
 * Pack Rust face groups as `[triStart, triCount, groupIndex]` triples plus
 * a parallel `faceKeys` array of provenance ids. Group index in the hash
 * slot keeps OCCT-style Int32Array picking working; `faceKeys` is the
 * native id used for selection.
 */
export function meshFromRustTessellation(raw: unknown): MeshBuffers | null {
  let rec: Record<string, unknown>;
  try {
    rec = asRecord(raw);
  } catch {
    return null;
  }
  const positions = asFloat32Array(groupKey(rec, "positions"));
  const indices = asUint32Array(groupKey(rec, "indices"));
  if (positions.length < 9 || indices.length < 3) return null;

  const faceGroupsRaw = listOf(groupKey(rec, "face_groups", "faceGroups"));
  const faceKeys: string[] = [];
  const faceGroups = new Int32Array(faceGroupsRaw.length * 3);
  for (let i = 0; i < faceGroupsRaw.length; i++) {
    let g: Record<string, unknown>;
    try {
      g = asRecord(faceGroupsRaw[i]);
    } catch {
      continue;
    }
    const triStart = asNumber(groupKey(g, "tri_start", "triStart"));
    const triCount = asNumber(groupKey(g, "tri_count", "triCount"));
    const id = entityId(groupKey(g, "face_id", "faceId"));
    faceGroups[i * 3] = triStart;
    faceGroups[i * 3 + 1] = triCount;
    faceGroups[i * 3 + 2] = i;
    faceKeys.push(id);
  }

  const edgeRaw = listOf(groupKey(rec, "edge_polylines", "edgePolylines"));
  const edgePolylines: MeshEdgePolyline[] = [];
  for (let i = 0; i < edgeRaw.length; i++) {
    let e: Record<string, unknown>;
    try {
      e = asRecord(edgeRaw[i]);
    } catch {
      continue;
    }
    const pts = asFloat32Array(groupKey(e, "positions"));
    if (pts.length < 6) continue;
    edgePolylines.push({
      edgeKey: entityId(groupKey(e, "edge_id", "edgeId")),
      positions: pts,
      edgeIndex: i,
    });
  }

  const vertRaw = listOf(groupKey(rec, "vertices"));
  const vertices: MeshVertex[] = [];
  for (let i = 0; i < vertRaw.length; i++) {
    let v: Record<string, unknown>;
    try {
      v = asRecord(vertRaw[i]);
    } catch {
      continue;
    }
    const pos =
      asVec3(groupKey(v, "position")) ??
      asVec3(groupKey(v, "point"));
    if (!pos) continue;
    vertices.push({
      vertexKey: entityId(groupKey(v, "vertex_id", "vertexId", "stable_id")),
      position: pos,
      vertexIndex: i,
    });
  }

  return {
    positions,
    indices,
    faceGroups: faceGroups.length >= 3 ? faceGroups : undefined,
    faceKeys: faceKeys.length > 0 ? faceKeys : undefined,
    edgePolylines: edgePolylines.length > 0 ? edgePolylines : undefined,
    vertices: vertices.length > 0 ? vertices : undefined,
  };
}

/** Pull vertex provenance from a rust Model when tessellation omitted them. */
export function verticesFromRustModel(model: unknown): MeshVertex[] {
  try {
    const verts = listOf(asRecord(model).vertices);
    const out: MeshVertex[] = [];
    for (let i = 0; i < verts.length; i++) {
      const rec = asRecord(verts[i]);
      const pos = asVec3(rec.point);
      if (!pos) continue;
      out.push({
        vertexKey: entityId(rec.stable_id),
        position: pos,
        vertexIndex: i,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function rustFaceKind(
  model: unknown,
  faceKey: string,
): { kind: string; planar: boolean; radius?: number; faceIndex: number } | null {
  try {
    const rec = asRecord(model);
    const faces = listOf(rec.faces);
    const surfaces = listOf(rec.surfaces);
    for (let i = 0; i < faces.length; i++) {
      const face = asRecord(faces[i]);
      if (entityId(face.stable_id) !== faceKey) continue;
      const sid = asNumber(face.surface, -1);
      const surf =
        sid >= 0 && sid < surfaces.length ? asRecord(surfaces[sid]) : null;
      const kind = surf ? asKind(surf.kind) : "unknown";
      const radius = surf ? optionalRadius(surf) : undefined;
      return {
        kind,
        planar: kind === "plane",
        radius,
        faceIndex: i,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function asKind(value: unknown): string {
  return typeof value === "string" && value.length > 0 ? value : "unknown";
}

function optionalRadius(surf: Record<string, unknown>): number | undefined {
  const r = asNumber(surf.radius, Number.NaN);
  return Number.isFinite(r) && r > 0 ? r : undefined;
}
