import type { CadDocument, CadEntity, Vec2 } from "../domain/types";
import { visibleEntities } from "../domain/document";
import { entityToProfile, flatToProfile, profileToFlat } from "../domain/profiles";
import type { BooleanOp } from "../kernel/booleanFallback";
import { workerKernel } from "../kernel/workerClient";

/** Edge polyline with optional Rust 3D provenance id. */
export type MeshEdgePolyline = {
  edgeKey: string;
  positions: Float32Array;
  edgeIndex: number;
};

/** Vertex with optional Rust 3D provenance id. */
export type MeshVertex = {
  vertexKey: string;
  position: [number, number, number];
  vertexIndex: number;
};

export type MeshBuffers = {
  positions: Float32Array;
  indices: Uint32Array;
  /** OCCT meshShape face groups: [triStart, triCount, faceHash] triples. */
  faceGroups?: Int32Array;
  /**
   * Provenance ids aligned 1:1 with `faceGroups` triples (Rust 3D tessellator).
   * Face picking uses these strings as `faceKey` instead of OCCT hashes.
   */
  faceKeys?: string[];
  /** Edge polylines with provenance ids (Rust 3D). */
  edgePolylines?: MeshEdgePolyline[];
  /** Vertex positions with provenance ids (Rust 3D). */
  vertices?: MeshVertex[];
};

export type SolidMode = "extrude" | "revolve";

/** Shift mesh along +Z (mm). Returns the same buffer when dz≈0. */
export function translateMeshZ(mesh: MeshBuffers, dz: number): MeshBuffers {
  if (Math.abs(dz) < 1e-9) return mesh;
  const positions = new Float32Array(mesh.positions);
  for (let i = 2; i < positions.length; i += 3) {
    positions[i]! += dz;
  }
  return { positions, indices: mesh.indices };
}

/** Translate mesh in XYZ (mm). */
export function translateMesh(
  mesh: MeshBuffers,
  dx: number,
  dy: number,
  dz: number,
): MeshBuffers {
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 && Math.abs(dz) < 1e-9) {
    return mesh;
  }
  const positions = new Float32Array(mesh.positions);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i]! += dx;
    positions[i + 1]! += dy;
    positions[i + 2]! += dz;
  }
  return { positions, indices: mesh.indices };
}

/** Merge meshes (no boolean — overlapping tris OK for preview). */
export function mergeMeshes(meshes: MeshBuffers[]): MeshBuffers | null {
  if (meshes.length === 0) return null;
  if (meshes.length === 1) return meshes[0]!;
  let posCount = 0;
  let idxCount = 0;
  for (const m of meshes) {
    posCount += m.positions.length;
    idxCount += m.indices.length;
  }
  const positions = new Float32Array(posCount);
  const indices = new Uint32Array(idxCount);
  let po = 0;
  let io = 0;
  let vertBase = 0;
  for (const m of meshes) {
    positions.set(m.positions, po);
    for (let i = 0; i < m.indices.length; i++) {
      indices[io + i] = m.indices[i]! + vertBase;
    }
    po += m.positions.length;
    io += m.indices.length;
    vertBase += m.positions.length / 3;
  }
  return { positions, indices };
}

/** Rectangular linear pattern in XY (mesh fallback). */
export function patternMeshLinear(
  mesh: MeshBuffers,
  countX: number,
  countY: number,
  spacingXMm: number,
  spacingYMm: number,
): MeshBuffers {
  const nx = Math.max(1, Math.round(countX) || 1);
  const ny = Math.max(1, Math.round(countY) || 1);
  const parts: MeshBuffers[] = [];
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      parts.push(translateMesh(mesh, ix * spacingXMm, iy * spacingYMm, 0));
    }
  }
  return mergeMeshes(parts) ?? mesh;
}

/** Polar pattern about a world axis through the origin (mesh fallback). */
export function patternMeshCircular(
  mesh: MeshBuffers,
  count: number,
  angleDeg: number,
  axis: "x" | "y" | "z" = "z",
): MeshBuffers {
  const n = Math.max(2, Math.round(count) || 2);
  const step = ((angleDeg || 360) * Math.PI) / 180 / n;
  const parts: MeshBuffers[] = [];
  for (let i = 0; i < n; i++) {
    const a = step * i;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const positions = new Float32Array(mesh.positions);
    for (let p = 0; p < positions.length; p += 3) {
      const x = positions[p]!;
      const y = positions[p + 1]!;
      const z = positions[p + 2]!;
      if (axis === "z") {
        positions[p] = x * c - y * s;
        positions[p + 1] = x * s + y * c;
      } else if (axis === "y") {
        positions[p] = x * c + z * s;
        positions[p + 2] = -x * s + z * c;
      } else {
        positions[p + 1] = y * c - z * s;
        positions[p + 2] = y * s + z * c;
      }
    }
    parts.push({ positions, indices: mesh.indices });
  }
  return mergeMeshes(parts) ?? mesh;
}

function profilesFromEntities(entities: CadEntity[]): Vec2[][] {
  return entities
    .map(entityToProfile)
    .filter((p): p is Vec2[] => !!p && p.length >= 3);
}

function meshFromExtrude(
  rings: Vec2[][],
  depthMm: number,
  offsetMm = 0,
): MeshBuffers {
  const z0 = offsetMm;
  const z1 = offsetMm + depthMm;
  const positions: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (const ring of rings) {
    const n = ring.length;
    for (const p of ring) {
      positions.push(p.x, p.y, z0);
    }
    for (const p of ring) {
      positions.push(p.x, p.y, z1);
    }
    for (let i = 1; i < n - 1; i++) {
      indices.push(base, base + i, base + i + 1);
    }
    const top = base + n;
    for (let i = 1; i < n - 1; i++) {
      indices.push(top, top + i + 1, top + i);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = base + i;
      const b1 = base + j;
      const t0 = top + i;
      const t1 = top + j;
      indices.push(b0, b1, t1, b0, t1, t0);
    }
    base += n * 2;
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Revolve profile in XY around an axis in the sketch plane.
 * Default axis is +Y through the origin (legacy).
 */
function meshFromRevolve(
  rings: Vec2[][],
  angleDeg: number,
  axisOrigin: Vec2 = { x: 0, y: 0 },
  axisDir: Vec2 = { x: 0, y: 1 },
  segments = 48,
): MeshBuffers {
  const angle = (Math.max(1, Math.min(360, angleDeg)) * Math.PI) / 180;
  const segs = Math.max(3, Math.round((segments * angle) / (Math.PI * 2)));
  const len = Math.hypot(axisDir.x, axisDir.y) || 1;
  const dx = axisDir.x / len;
  const dy = axisDir.y / len;
  const px = -dy;
  const py = dx;
  const ox = axisOrigin.x;
  const oy = axisOrigin.y;
  const positions: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (const ring of rings) {
    const n = ring.length;
    for (let s = 0; s <= segs; s++) {
      const t = (s / segs) * angle;
      const cos = Math.cos(t);
      const sin = Math.sin(t);
      for (const p of ring) {
        const rx = p.x - ox;
        const ry = p.y - oy;
        const along = rx * dx + ry * dy;
        const radial = rx * px + ry * py;
        positions.push(
          ox + along * dx + radial * px * cos,
          oy + along * dy + radial * py * cos,
          radial * sin,
        );
      }
    }
    for (let s = 0; s < segs; s++) {
      const a = base + s * n;
      const b = base + (s + 1) * n;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        indices.push(a + i, a + j, b + j, a + i, b + j, b + i);
      }
    }
    for (let i = 1; i < n - 1; i++) {
      indices.push(base, base + i + 1, base + i);
    }
    if (angle < Math.PI * 2 - 1e-6) {
      const end = base + segs * n;
      for (let i = 1; i < n - 1; i++) {
        indices.push(end, end + i, end + i + 1);
      }
    }
    base += (segs + 1) * n;
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

function sourceEntities(
  doc: CadDocument,
  selectedIds: string[],
): CadEntity[] {
  return selectedIds.length > 0
    ? selectedIds
        .map((id) => doc.entities[id])
        .filter((e): e is CadEntity => !!e)
    : visibleEntities(doc);
}

/** Combine closed rings via Worker/WASM profile booleans (not mesh CSG). */
export async function combineProfileRings(
  rings: Vec2[][],
  op: BooleanOp,
): Promise<Vec2[][] | null> {
  if (rings.length === 0) return null;
  if (rings.length === 1) return rings;

  let acc: number[][] = [profileToFlat(rings[0]!)];
  for (let i = 1; i < rings.length; i++) {
    const clip = profileToFlat(rings[i]!);
    const next: number[][] = [];
    for (const subject of acc) {
      const result = await workerKernel.booleanPolygons(op, subject, clip);
      next.push(...result.rings);
    }
    acc = next;
    if (acc.length === 0) return null;
  }
  return acc.map(flatToProfile).filter((r) => r.length >= 3);
}

/** Combine selected closed profiles for 3D preview / STL. */
export async function combineSelectedProfiles(
  doc: CadDocument,
  selectedIds: string[],
  op: BooleanOp,
): Promise<Vec2[][] | null> {
  const rings = profilesFromEntities(sourceEntities(doc, selectedIds));
  return combineProfileRings(rings, op);
}

/** @deprecated prefer combineSelectedProfiles */
export async function unionSelectedProfiles(
  doc: CadDocument,
  selectedIds: string[],
): Promise<Vec2[][] | null> {
  return combineSelectedProfiles(doc, selectedIds, "union");
}

/**
 * Build solid from profiles.
 * If `selectedIds` is non-empty, only those entities are used (selection-only).
 * Pass `rings` to skip entity→profile (e.g. after union preview).
 */
export function buildSolid(
  doc: CadDocument,
  opts: {
    mode: SolidMode;
    depthMm: number;
    revolveDeg: number;
    selectedIds: string[];
    rings?: Vec2[][];
    revolveAxis?: { origin: Vec2; direction: Vec2 };
    /** Extrude start offset from sketch plane (+Z, mm). */
    offsetMm?: number;
  },
): MeshBuffers | null {
  const rings =
    opts.rings ??
    profilesFromEntities(sourceEntities(doc, opts.selectedIds));
  if (rings.length === 0) return null;
  if (opts.mode === "revolve") {
    return meshFromRevolve(
      rings,
      opts.revolveDeg,
      opts.revolveAxis?.origin,
      opts.revolveAxis?.direction,
    );
  }
  return meshFromExtrude(rings, opts.depthMm, opts.offsetMm ?? 0);
}

/** @deprecated prefer buildSolid */
export function extrudeDocument(
  doc: CadDocument,
  depthMm: number,
  selectedIds: string[] = [],
): MeshBuffers | null {
  return buildSolid(doc, {
    mode: "extrude",
    depthMm,
    revolveDeg: 360,
    selectedIds,
  });
}


function appendSolid(
  lines: string[],
  name: string,
  mesh: MeshBuffers,
) {
  const { positions, indices } = mesh;
  lines.push(`solid ${name.replace(/\s+/g, "_") || "cad"}`);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i]! * 3;
    const i1 = indices[i + 1]! * 3;
    const i2 = indices[i + 2]! * 3;
    const ax = positions[i0]!;
    const ay = positions[i0 + 1]!;
    const az = positions[i0 + 2]!;
    const bx = positions[i1]!;
    const by = positions[i1 + 1]!;
    const bz = positions[i1 + 2]!;
    const cx = positions[i2]!;
    const cy = positions[i2 + 1]!;
    const cz = positions[i2 + 2]!;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    lines.push(` facet normal ${nx} ${ny} ${nz}`);
    lines.push("  outer loop");
    lines.push(`   vertex ${ax} ${ay} ${az}`);
    lines.push(`   vertex ${bx} ${by} ${bz}`);
    lines.push(`   vertex ${cx} ${cy} ${cz}`);
    lines.push("  endloop");
    lines.push(" endfacet");
  }
  lines.push(`endsolid ${name.replace(/\s+/g, "_") || "cad"}`);
}

export function meshToStl(mesh: MeshBuffers, name = "cad"): string {
  const lines: string[] = [];
  appendSolid(lines, name, mesh);
  return lines.join("\n");
}

/** Multi-solid ASCII STL (one solid block per mesh). */
export function meshesToStl(
  solids: { name: string; mesh: MeshBuffers }[],
): string {
  const lines: string[] = [];
  solids.forEach((s, i) =>
    appendSolid(lines, s.name || `solid_${i + 1}`, s.mesh),
  );
  return lines.join("\n");
}
