/**
 * Phase 5 OCCT WASM client (ADR-0004).
 * Lazy-loads occt-wasm so cold 2D sessions skip the ~7 MB gzip asset.
 */
import type { ShapeHandle } from "occt-wasm";
import {
  frameToMatrix,
  frameToWorld,
  type PlaneFrame,
} from "../domain/planeFrame";
import {
  normalizeSketchPlane,
  planeNormal,
  sketchDirToWorld,
  sketchToWorld,
  type SketchPlaneId,
} from "../domain/sketchPlanes";
import {
  faceFrameFromSurfaceData,
  faceKeyFromHash,
  isPlanarSurfaceKind,
} from "../domain/topology";
import type { ExtrudeDirection, SketchArray, Vec2 } from "../domain/types";
import type { MeshBuffers } from "../viewports/meshFromDocument";
import {
  exportNamedSolidsGlb,
  exportNamedSolidsStep,
  SHELL_TOL_MM,
  shellSolid,
} from "./occtGeometry";
import {
  extrudeRegionsOnKernel,
  type OcctSketchRegion,
} from "./occtRegionExtrude";
import { collectProjectedEdges, type HlrResult } from "./occtHlr";

type OcctWorker = import("occt-wasm/worker").OcctWorker;
type OcctKernel = import("occt-wasm").OcctKernel;

let workerPromise: Promise<OcctWorker> | null = null;
let occtFailed = false;
/** Main-thread kernel for APIs missing from OcctWorkerProxy (e.g. nurbsSurface). */
let mainKernelPromise: Promise<OcctKernel> | null = null;

async function getOcctWorker(): Promise<OcctWorker> {
  if (occtFailed) throw new Error("OCCT unavailable");
  if (!workerPromise) {
    workerPromise = (async () => {
      const [{ OcctWorker }, wasmUrl] = await Promise.all([
        import("occt-wasm/worker"),
        import("occt-wasm/dist/occt-wasm.wasm?url").then((m) => m.default),
      ]);
      return OcctWorker.spawn({ wasm: wasmUrl });
    })().catch((err) => {
      workerPromise = null;
      occtFailed = true;
      throw err;
    });
  }
  return workerPromise;
}

/** Probe without marking permanent failure on first miss during idle. */
export async function tryGetOcctWorker(): Promise<OcctWorker | null> {
  if (occtFailed) return null;
  try {
    return await getOcctWorker();
  } catch {
    return null;
  }
}

async function getMainOcctKernel(): Promise<OcctKernel | null> {
  if (!mainKernelPromise) {
    mainKernelPromise = (async () => {
      const [{ OcctKernel }, wasmUrl] = await Promise.all([
        import("occt-wasm"),
        import("occt-wasm/dist/occt-wasm.wasm?url").then((m) => m.default),
      ]);
      return OcctKernel.init({ wasm: wasmUrl });
    })().catch((err) => {
      mainKernelPromise = null;
      throw err;
    });
  }
  try {
    return await mainKernelPromise;
  } catch {
    return null;
  }
}

export function meshFromOcct(mesh: {
  positions: Float32Array;
  indices: Uint32Array;
  triangleCount?: number;
  faceGroups?: Int32Array;
}): MeshBuffers {
  return {
    positions: mesh.positions,
    indices: mesh.indices,
    faceGroups: mesh.faceGroups,
  };
}

/** Prefer meshShape (face groups for picking); fall back to tessellate. */
async function tessellateShape(
  worker: OcctWorker,
  shape: ShapeHandle,
): Promise<MeshBuffers> {
  try {
    return meshFromOcct(await worker.meshShape(shape));
  } catch {
    return meshFromOcct(await worker.tessellate(shape));
  }
}

/** Map a profile UV point. `frame` wins over principal `plane`/`offsetMm`. */
export function profilePointToWorld(
  u: number,
  v: number,
  plane: SketchPlaneId = "top",
  offsetMm = 0,
  frame?: PlaneFrame,
): { x: number; y: number; z: number } {
  if (frame) return frameToWorld(frame, u, v, 0);
  return sketchToWorld(plane, u, v, offsetMm);
}

function profileDirToWorld(
  du: number,
  dv: number,
  plane: SketchPlaneId = "top",
  frame?: PlaneFrame,
): { x: number; y: number; z: number } {
  if (frame) {
    return {
      x: frame.u.x * du + frame.v.x * dv,
      y: frame.u.y * du + frame.v.y * dv,
      z: frame.u.z * du + frame.v.z * dv,
    };
  }
  return sketchDirToWorld(plane, du, dv);
}

async function wireFromRing(
  worker: OcctWorker,
  ring: Vec2[],
  plane: SketchPlaneId = "top",
  offsetMm = 0,
  closed = true,
  frame?: PlaneFrame,
): Promise<ShapeHandle> {
  if (ring.length < (closed ? 3 : 2)) {
    throw new Error(closed ? "Profile needs ≥3 points" : "Path needs ≥2 points");
  }
  const edges: ShapeHandle[] = [];
  const count = closed ? ring.length : ring.length - 1;
  for (let i = 0; i < count; i++) {
    const a = ring[i]!;
    const b = ring[closed ? (i + 1) % ring.length : i + 1]!;
    const aw = profilePointToWorld(a.x, a.y, plane, offsetMm, frame);
    const bw = profilePointToWorld(b.x, b.y, plane, offsetMm, frame);
    edges.push(await worker.kernel.makeLineEdge(aw, bw));
  }
  return worker.kernel.makeWire(edges);
}

async function faceFromRing(
  worker: OcctWorker,
  ring: Vec2[],
  plane: SketchPlaneId = "top",
  offsetMm = 0,
): Promise<ShapeHandle> {
  const wire = await wireFromRing(worker, ring, plane, offsetMm, true);
  return worker.kernel.makeFace(wire);
}

async function solidFromRingExtrude(
  worker: OcctWorker,
  ring: Vec2[],
  depthMm: number,
  offsetMm = 0,
  plane: SketchPlaneId = "top",
): Promise<ShapeHandle> {
  const face = await faceFromRing(worker, ring, plane, offsetMm);
  const n = planeNormal(plane);
  return worker.extrude(face, n.x * depthMm, n.y * depthMm, n.z * depthMm);
}

async function solidFromRingRevolve(
  worker: OcctWorker,
  ring: Vec2[],
  angleDeg: number,
  axis: {
    origin: { x: number; y: number };
    direction: { x: number; y: number };
  } = { origin: { x: 0, y: 0 }, direction: { x: 0, y: 1 } },
  plane: SketchPlaneId = "top",
  offsetMm = 0,
): Promise<ShapeHandle> {
  const face = await faceFromRing(worker, ring, plane, offsetMm);
  const angleRad = (Math.max(1, Math.min(360, angleDeg)) * Math.PI) / 180;
  const len = Math.hypot(axis.direction.x, axis.direction.y) || 1;
  const du = axis.direction.x / len;
  const dv = axis.direction.y / len;
  const dir = sketchDirToWorld(plane, du, dv);
  const point = sketchToWorld(plane, axis.origin.x, axis.origin.y, offsetMm);
  return worker.kernel.revolve(face, { point, direction: dir }, angleRad);
}

export type OcctCombine =
  | "none"
  | "union"
  | "difference"
  | "intersect"
  | "xor";

async function xorTwo(
  worker: OcctWorker,
  a: ShapeHandle,
  b: ShapeHandle,
): Promise<ShapeHandle> {
  const ab = await worker.cut(a, b);
  const ba = await worker.cut(b, a);
  return worker.fuse(ab, ba);
}

async function combineSolids(
  worker: OcctWorker,
  solids: ShapeHandle[],
  combine: OcctCombine,
): Promise<ShapeHandle | null> {
  if (solids.length === 0) return null;
  if (solids.length === 1 || combine === "none") return solids[0]!;
  let acc = solids[0]!;
  for (let i = 1; i < solids.length; i++) {
    const b = solids[i]!;
    if (combine === "union") acc = await worker.fuse(acc, b);
    else if (combine === "difference") acc = await worker.cut(acc, b);
    else if (combine === "intersect") acc = await worker.common(acc, b);
    else if (combine === "xor") acc = await xorTwo(worker, acc, b);
    else acc = await worker.common(acc, b);
  }
  return acc;
}

/** Extrude closed profile rings via OCCT → tessellated mesh + shape handle. */
export async function occtExtrudeRings(
  rings: Vec2[][],
  depthMm: number,
  combine: OcctCombine = "none",
  offsetMm = 0,
  plane: SketchPlaneId = "top",
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || rings.length === 0) return null;
  const p = normalizeSketchPlane(plane);
  try {
    const solids: ShapeHandle[] = [];
    for (const ring of rings) {
      solids.push(
        await solidFromRingExtrude(worker, ring, depthMm, offsetMm, p),
      );
    }
    const shape = await combineSolids(worker, solids, combine);
    if (!shape) return null;
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] extrude failed, caller should fall back", err);
    return null;
  }
}

/**
 * Extrude nested sketch regions (exact circle holes) via the main-thread
 * kernel (`addHolesInFace` is not on OcctWorkerProxy), then hand the solid
 * to the worker through BREP so dependents keep a live handle.
 */
export async function occtExtrudeRegions(opts: {
  regions: OcctSketchRegion[];
  plane: SketchPlaneId;
  offsetMm: number;
  depthMm: number;
  depth2Mm?: number;
  direction?: ExtrudeDirection;
  flip?: boolean;
  array?: SketchArray;
  op?: "new" | "join" | "cut";
  target?: ShapeHandle;
  throughAll?: boolean;
  placementMatrix?: number[];
}): Promise<
  | {
      ok: true;
      mesh: MeshBuffers;
      shape: ShapeHandle;
      booleanOps: number;
      usedCompound: boolean;
    }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  const main = await getMainOcctKernel();
  if (!worker || !main) {
    return { ok: false, error: "Regions need OCCT" };
  }
  try {
    let targetMain: ShapeHandle | undefined;
    if (
      opts.target != null &&
      (opts.op === "join" || opts.op === "cut")
    ) {
      const brep = await worker.kernel.toBREP(opts.target);
      targetMain = main.fromBREP(brep);
    }
    const built = await extrudeRegionsOnKernel(main, {
      regions: opts.regions,
      plane: opts.plane,
      offsetMm: opts.offsetMm,
      depthMm: opts.depthMm,
      depth2Mm: opts.depth2Mm,
      direction: opts.direction,
      flip: opts.flip,
      array: opts.array,
      op: opts.op,
      target: targetMain,
      throughAll: opts.throughAll,
      placementMatrix: opts.placementMatrix,
    });
    const brep = main.toBREP(built.shape);
    const shape = await worker.kernel.fromBREP(brep);
    const mesh = await tessellateShape(worker, shape);
    return {
      ok: true,
      mesh,
      shape,
      booleanOps: built.booleanOps,
      usedCompound: built.usedCompound,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[occt] region extrude failed", err);
    return { ok: false, error: message || "Region extrude failed" };
  }
}

/** Rigid 3×4 placement (custom sketch frames). */
export async function occtTransformShape(
  shape: ShapeHandle,
  matrix12: number[],
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  if (matrix12.length !== 12) return null;
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const placed = await worker.kernel.transform(shape, matrix12);
    const mesh = await tessellateShape(worker, placed);
    return { mesh, shape: placed };
  } catch (err) {
    console.warn("[occt] transform failed", err);
    return null;
  }
}

/** Translate a shape and re-tessellate (for layer / plane offsets). */
export async function occtTranslateShape(
  shape: ShapeHandle,
  dx: number,
  dy: number,
  dz: number,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const moved = await worker.translate(shape, dx, dy, dz);
    const mesh = await tessellateShape(worker, moved);
    return { mesh, shape: moved };
  } catch (err) {
    console.warn("[occt] translate failed", err);
    return null;
  }
}

/** Revolve closed profile rings about an axis in the sketch plane via OCCT. */
export async function occtRevolveRings(
  rings: Vec2[][],
  angleDeg: number,
  combine: OcctCombine = "none",
  axis?: {
    origin: { x: number; y: number };
    direction: { x: number; y: number };
  },
  plane: SketchPlaneId = "top",
  offsetMm = 0,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || rings.length === 0) return null;
  const p = normalizeSketchPlane(plane);
  try {
    const solids: ShapeHandle[] = [];
    for (const ring of rings) {
      solids.push(
        await solidFromRingRevolve(worker, ring, angleDeg, axis, p, offsetMm),
      );
    }
    const shape = await combineSolids(worker, solids, combine);
    if (!shape) return null;
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] revolve failed, caller should fall back", err);
    return null;
  }
}

export type OcctProfileSection = {
  ring: Vec2[];
  plane?: SketchPlaneId;
  offsetMm?: number;
  /** When set, UV is mapped through this frame instead of `plane`/`offsetMm`. */
  frame?: PlaneFrame;
};

/** Loft through closed profile sections (OCCT). */
export async function occtLoftProfiles(
  sections: OcctProfileSection[],
  ruled = false,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || sections.length < 2) return null;
  try {
    const wires: ShapeHandle[] = [];
    for (const s of sections) {
      wires.push(
        await wireFromRing(
          worker,
          s.ring,
          normalizeSketchPlane(s.plane),
          s.offsetMm ?? 0,
          true,
          s.frame,
        ),
      );
    }
    const shape = await worker.kernel.loft(wires, true, ruled);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] loft failed", err);
    return null;
  }
}

/**
 * Loft as an open shell/surface (L3). Optional thickness extrudes the face
 * into a solid (worker-safe; true OCCT thicken is not on the worker proxy).
 */
export async function occtLoftSurface(
  sections: OcctProfileSection[],
  opts?: { ruled?: boolean; closed?: boolean; thicknessMm?: number },
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle; thickened: boolean }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  if (!worker) return { ok: false, error: "OCCT unavailable" };
  if (sections.length < 2) {
    return { ok: false, error: "Surface loft needs ≥2 profiles" };
  }
  const closed = opts?.closed ?? true;
  const ruled = opts?.ruled ?? false;
  try {
    const wires: ShapeHandle[] = [];
    for (const s of sections) {
      wires.push(
        await wireFromRing(
          worker,
          s.ring,
          normalizeSketchPlane(s.plane),
          s.offsetMm ?? 0,
          closed,
          s.frame,
        ),
      );
    }
    let shape = await worker.kernel.loft(wires, false, ruled);
    let thickened = false;
    const t = opts?.thicknessMm;
    if (t != null && Math.abs(t) > 1e-9) {
      const faces = await worker.kernel.getSubShapes(shape, "face");
      if (faces.length === 0) {
        return { ok: false, error: "Loft surface has no face to thicken" };
      }
      const face = faces[0]!;
      const data = await worker.kernel.surfaceData(face);
      let nx = 0;
      let ny = 0;
      let nz = 1;
      if (data.kind === "plane") {
        nx = data.normal.x;
        ny = data.normal.y;
        nz = data.normal.z;
      } else {
        // Freeform: use +Z as fallback extrusion for thin solid.
        nz = 1;
      }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      shape = await worker.kernel.extrude(
        face,
        (nx / nLen) * t,
        (ny / nLen) * t,
        (nz / nLen) * t,
      );
      thickened = true;
    }
    const mesh = await tessellateShape(worker, shape);
    return { ok: true, mesh, shape, thickened };
  } catch (err) {
    console.warn("[occt] loft surface failed", err);
    return { ok: false, error: "OCCT loft surface failed" };
  }
}

/** Extrude an open (or closed) wire as a surface; optional thickness → solid. */
export async function occtExtrudeSurface(
  section: OcctProfileSection,
  depthMm: number,
  thicknessMm?: number,
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle; thickened: boolean }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  if (!worker) return { ok: false, error: "OCCT unavailable" };
  if (section.ring.length < 2 || Math.abs(depthMm) < 1e-9) {
    return { ok: false, error: "Extrude surface needs a path and depth" };
  }
  try {
    const plane = normalizeSketchPlane(section.plane);
    const wire = await wireFromRing(
      worker,
      section.ring,
      plane,
      section.offsetMm ?? 0,
      false,
      section.frame,
    );
    const n = section.frame ? section.frame.n : planeNormal(plane);
    let shape = await worker.kernel.extrude(
      wire,
      n.x * depthMm,
      n.y * depthMm,
      n.z * depthMm,
    );
    let thickened = false;
    if (thicknessMm != null && Math.abs(thicknessMm) > 1e-9) {
      const faces = await worker.kernel.getSubShapes(shape, "face");
      if (faces.length === 0) {
        return { ok: false, error: "Extrude surface has no face to thicken" };
      }
      // Extrude sideways: pick a direction ⊥ plane normal and path chord.
      const a = section.ring[0]!;
      const b = section.ring[section.ring.length - 1]!;
      const tx = b.x - a.x;
      const ty = b.y - a.y;
      // Path in sketch UV → world is plane-dependent; use plane x/y as approx.
      const side = profileDirToWorld(-ty, tx, plane, section.frame);
      const sLen = Math.hypot(side.x, side.y, side.z) || 1;
      shape = await worker.kernel.extrude(
        faces[0]!,
        (side.x / sLen) * thicknessMm,
        (side.y / sLen) * thicknessMm,
        (side.z / sLen) * thicknessMm,
      );
      thickened = true;
    }
    const mesh = await tessellateShape(worker, shape);
    return { ok: true, mesh, shape, thickened };
  } catch (err) {
    console.warn("[occt] extrude surface failed", err);
    return { ok: false, error: "OCCT extrude surface failed" };
  }
}

/** Thicken a main-thread face along its normal, then hand off to the worker. */
async function mainFaceToWorkerShape(
  main: OcctKernel,
  worker: OcctWorker,
  face: ShapeHandle,
  thicknessMm?: number,
): Promise<{ shape: ShapeHandle; mesh: MeshBuffers; thickened: boolean }> {
  let shape = face;
  let thickened = false;
  if (thicknessMm != null && Math.abs(thicknessMm) > 1e-9) {
    const data = main.surfaceData(shape);
    let nx = 0;
    let ny = 0;
    let nz = 1;
    if (data.kind === "plane") {
      nx = data.normal.x;
      ny = data.normal.y;
      nz = data.normal.z;
    } else {
      try {
        const uv = main.uvBounds(shape);
        const n = main.surfaceNormal(
          shape,
          (uv.uMin + uv.uMax) / 2,
          (uv.vMin + uv.vMax) / 2,
        );
        nx = n.x;
        ny = n.y;
        nz = n.z;
      } catch {
        nz = 1;
      }
    }
    const nLen = Math.hypot(nx, ny, nz) || 1;
    shape = main.extrude(
      shape,
      (nx / nLen) * thicknessMm,
      (ny / nLen) * thicknessMm,
      (nz / nLen) * thicknessMm,
    );
    thickened = true;
  }
  const brep = main.toBREP(shape);
  const workerShape = await worker.kernel.fromBREP(brep);
  const mesh = await tessellateShape(worker, workerShape);
  return { shape: workerShape, mesh, thickened };
}

/**
 * Exact NURBS face from a CV net (L3.3).
 * `nurbsSurface` is not on OcctWorkerProxy — build on the main-thread kernel,
 * then `toBREP` → worker `fromBREP` so the shape lives in the worker cache.
 */
export async function occtNurbsSurface(
  net: {
    degreeU: number;
    degreeV: number;
    poles: Array<Array<{ x: number; y: number; z: number }>>;
    knotsU: number[];
    knotsV: number[];
    multiplicitiesU: number[];
    multiplicitiesV: number[];
  },
  thicknessMm?: number,
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle; thickened: boolean }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  const main = await getMainOcctKernel();
  if (!worker || !main) return { ok: false, error: "OCCT unavailable" };
  const rows = net.poles.length;
  const cols = net.poles[0]?.length ?? 0;
  if (rows < 2 || cols < 2) {
    return { ok: false, error: "NURBS net needs ≥2×2 poles" };
  }
  try {
    const face = main.nurbsSurface({
      degreeU: net.degreeU,
      degreeV: net.degreeV,
      poles: net.poles,
      knotsU: net.knotsU,
      knotsV: net.knotsV,
      multiplicitiesU: net.multiplicitiesU,
      multiplicitiesV: net.multiplicitiesV,
    });
    const result = await mainFaceToWorkerShape(main, worker, face, thicknessMm);
    return { ok: true, ...result };
  } catch (err) {
    console.warn("[occt] nurbs surface failed", err);
    return { ok: false, error: "OCCT nurbs surface failed" };
  }
}

export type OcctFillSupportFace = {
  /** Worker-side solid that owns the face. */
  shape: ShapeHandle;
  faceKey: string;
  faceIndex?: number;
};

/**
 * N-sided boundary fill (L3.5 / enclosure lids).
 * `fillSurface` is main-thread only — same BREP handoff as NURBS.
 * G0: free edges from sketch rings. G1/G2: free rim among `supports` with
 * support-face continuity (G2 retries as G1 if OCCT rejects).
 */
export async function occtFillSurface(
  sections: OcctProfileSection[],
  opts?: {
    degree?: number;
    thicknessMm?: number;
    closed?: boolean;
    continuity?: "G0" | "G1" | "G2";
    supports?: OcctFillSupportFace[];
  },
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle; thickened: boolean }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  const main = await getMainOcctKernel();
  if (!worker || !main) return { ok: false, error: "OCCT unavailable" };
  const continuity = opts?.continuity ?? "G0";
  const degree = opts?.degree ?? 3;
  try {
    if (
      (continuity === "G1" || continuity === "G2") &&
      opts?.supports &&
      opts.supports.length >= 1
    ) {
      const filled = await fillFromSupportFaces(
        worker,
        main,
        opts.supports,
        continuity,
        degree,
      );
      if (!filled.ok) return filled;
      const result = await mainFaceToWorkerShape(
        main,
        worker,
        filled.face,
        opts?.thicknessMm,
      );
      return { ok: true, ...result };
    }

    if (sections.length < 1) {
      return {
        ok: false,
        error:
          continuity === "G0"
            ? "Fill surface needs a boundary sketch"
            : "G1/G2 fill needs support faces (pick faces, Add support)",
      };
    }
    const edges: ShapeHandle[] = [];
    for (const s of sections) {
      const plane = normalizeSketchPlane(s.plane);
      const ring = s.ring;
      if (ring.length < 2) continue;
      const closed =
        opts?.closed ??
        (ring.length >= 3 &&
          Math.hypot(
            ring[0]!.x - ring[ring.length - 1]!.x,
            ring[0]!.y - ring[ring.length - 1]!.y,
          ) < 1e-6);
      const count = closed && ring.length >= 3 ? ring.length : ring.length - 1;
      for (let i = 0; i < count; i++) {
        const a = ring[i]!;
        const b = ring[closed ? (i + 1) % ring.length : i + 1]!;
        const aw = profilePointToWorld(
          a.x,
          a.y,
          plane,
          s.offsetMm ?? 0,
          s.frame,
        );
        const bw = profilePointToWorld(
          b.x,
          b.y,
          plane,
          s.offsetMm ?? 0,
          s.frame,
        );
        edges.push(main.makeLineEdge(aw, bw));
      }
    }
    if (edges.length < 1) {
      return { ok: false, error: "Fill needs ≥1 boundary edge" };
    }
    if (edges.length < 3 && edges.length !== 1) {
      return { ok: false, error: "Fill needs ≥3 boundary edges (or 1 closed)" };
    }
    const face = main.fillSurface(edges, {
      degree,
      maxDegree: 8,
      iterations: 2,
    });
    const result = await mainFaceToWorkerShape(
      main,
      worker,
      face,
      opts?.thicknessMm,
    );
    return { ok: true, ...result };
  } catch (err) {
    console.warn("[occt] fill surface failed", err);
    return { ok: false, error: "OCCT fill surface failed" };
  }
}

async function resolveWorkerFace(
  worker: OcctWorker,
  shape: ShapeHandle,
  opts: { faceKey?: string; faceIndex?: number },
): Promise<{ face: ShapeHandle; faceIndex: number } | null> {
  const faces = await worker.kernel.getSubShapes(shape, "face");
  if (faces.length === 0) return null;
  let hashes: number[] = [];
  try {
    hashes = await worker.kernel.subShapeHashes(
      shape,
      "face",
      FACE_HASH_BOUND,
    );
  } catch {
    hashes = faces.map((h) => Number(h));
  }
  let faceIndex = opts.faceIndex;
  if (opts.faceKey != null) {
    const want = Number(opts.faceKey) >>> 0;
    const found = hashes.findIndex((h) => (h >>> 0) === want);
    if (found >= 0) faceIndex = found;
  }
  if (faceIndex == null || faceIndex < 0 || faceIndex >= faces.length) {
    return null;
  }
  return { face: faces[faceIndex]!, faceIndex };
}

/**
 * Free rim among support faces → G1/G2 fillSurface on main kernel.
 * All supports should share one solid; mixed solids are processed per-shape.
 */
async function fillFromSupportFaces(
  worker: OcctWorker,
  main: OcctKernel,
  supports: OcctFillSupportFace[],
  continuity: "G1" | "G2",
  degree: number,
): Promise<{ ok: true; face: ShapeHandle } | { ok: false; error: string }> {
  // Group by solid identity (handle value) so free-edge hashes match.
  const byShape = new Map<number, OcctFillSupportFace[]>();
  for (const s of supports) {
    const key = Number(s.shape);
    const list = byShape.get(key) ?? [];
    list.push(s);
    byShape.set(key, list);
  }

  type FreeEdge = {
    edge: ShapeHandle;
    face: ShapeHandle;
    midZ: number;
  };
  const freeEdges: FreeEdge[] = [];

  for (const group of byShape.values()) {
    const solid = group[0]!.shape;
    const resolved: ShapeHandle[] = [];
    for (const ref of group) {
      const r = await resolveWorkerFace(worker, solid, ref);
      if (r) resolved.push(r.face);
    }
    if (resolved.length < 1) continue;

    const edgeOwner = new Map<
      number,
      { edge: ShapeHandle; face: ShapeHandle; count: number }
    >();
    for (const face of resolved) {
      const edges = await worker.kernel.getSubShapes(face, "edge");
      let hashes: number[] = [];
      try {
        hashes = await worker.kernel.subShapeHashes(
          face,
          "edge",
          FACE_HASH_BOUND,
        );
      } catch {
        hashes = edges.map((h) => Number(h));
      }
      for (let i = 0; i < edges.length; i++) {
        const h = (hashes[i] ?? Number(edges[i])) >>> 0;
        const prev = edgeOwner.get(h);
        if (prev) prev.count += 1;
        else edgeOwner.set(h, { edge: edges[i]!, face, count: 1 });
      }
    }
    for (const fe of edgeOwner.values()) {
      if (fe.count !== 1) continue;
      const bb = await worker.kernel.getBoundingBox(fe.edge);
      freeEdges.push({
        edge: fe.edge,
        face: fe.face,
        midZ: (bb.zmin + bb.zmax) / 2,
      });
    }
  }

  if (freeEdges.length < 1) {
    return {
      ok: false,
      error:
        "No free rim edges among support faces — pick the walls of the opening",
    };
  }

  // Highest-Z cluster (enclosure lid rim). Single-edge loops (cylinder) OK.
  const zs = freeEdges.map((e) => e.midZ).sort((a, b) => a - b);
  const mid = zs[Math.floor(zs.length / 2)]!;
  let rim = freeEdges.filter((e) => e.midZ >= mid - 1e-3);
  if (rim.length < 1) rim = freeEdges;
  const maxZ = Math.max(...rim.map((e) => e.midZ));
  rim = rim.filter((e) => e.midZ >= maxZ - 1e-2);
  if (rim.length < 1) {
    return { ok: false, error: "Could not resolve fill rim from support faces" };
  }

  type FillBoundary = {
    edge: ShapeHandle;
    support: ShapeHandle;
    continuity: "G1" | "G2";
  };
  const boundary: FillBoundary[] = [];
  for (const fe of rim) {
    const edgeBrep = await worker.kernel.toBREP(fe.edge);
    const faceBrep = await worker.kernel.toBREP(fe.face);
    boundary.push({
      edge: main.fromBREP(edgeBrep),
      support: main.fromBREP(faceBrep),
      continuity: "G1",
    });
  }

  const fillOpts = { degree, maxDegree: 8, iterations: 2 };
  try {
    if (continuity === "G2") {
      try {
        const g2 = boundary.map((b) => ({ ...b, continuity: "G2" as const }));
        return { ok: true, face: main.fillSurface(g2, fillOpts) };
      } catch (err) {
        console.warn("[occt] G2 fill rejected, falling back to G1", err);
      }
    }
    return { ok: true, face: main.fillSurface(boundary, fillOpts) };
  } catch (err) {
    console.warn("[occt] support-face fill failed", err);
    return {
      ok: false,
      error: "OCCT G1 fill failed — check support faces form a closed rim",
    };
  }
}

/** Sample surface curvature at face UV mid for G0/G1-ish continuity badge. */
export async function occtFaceCurvatureSummary(
  shape: ShapeHandle,
  faceIndex = 0,
): Promise<{
  kind: string;
  min: number;
  max: number;
  gaussian: number;
  mean: number;
  continuityHint: "G0" | "G1" | "G2" | "planar";
} | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faceIndex < 0 || faceIndex >= faces.length) return null;
    const face = faces[faceIndex]!;
    const kind = await worker.kernel.surfaceType(face);
    const uv = await worker.kernel.uvBounds(face);
    const u = (uv.uMin + uv.uMax) / 2;
    const v = (uv.vMin + uv.vMax) / 2;
    const c = await worker.kernel.surfaceCurvature(face, u, v);
    const flat =
      Math.abs(c.min) < 1e-9 &&
      Math.abs(c.max) < 1e-9 &&
      Math.abs(c.gaussian) < 1e-9;
    let continuityHint: "G0" | "G1" | "G2" | "planar" = "G1";
    if (flat || kind === "plane") continuityHint = "planar";
    else if (Math.abs(c.gaussian) < 1e-6) continuityHint = "G1";
    else continuityHint = "G2";
    return {
      kind,
      min: c.min,
      max: c.max,
      gaussian: c.gaussian,
      mean: c.mean,
      continuityHint,
    };
  } catch (err) {
    console.warn("[occt] curvature summary failed", err);
    return null;
  }
}

/** Sweep a closed profile wire along an open path. */
export async function occtSweepProfile(
  profile: OcctProfileSection,
  path: OcctProfileSection,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || profile.ring.length < 3 || path.ring.length < 2) return null;
  try {
    const profileWire = await wireFromRing(
      worker,
      profile.ring,
      normalizeSketchPlane(profile.plane),
      profile.offsetMm ?? 0,
      true,
      profile.frame,
    );
    const spine = await wireFromRing(
      worker,
      path.ring,
      normalizeSketchPlane(path.plane),
      path.offsetMm ?? 0,
      false,
      path.frame,
    );
    const shape = await worker.kernel.sweep(profileWire, spine);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] sweep failed", err);
    return null;
  }
}

/** Circular pipe along an open path. */
export async function occtPipePath(
  path: OcctProfileSection,
  radiusMm: number,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || path.ring.length < 2 || radiusMm <= 0) return null;
  try {
    const plane = normalizeSketchPlane(path.plane);
    const offset = path.offsetMm ?? 0;
    const spine = await wireFromRing(
      worker,
      path.ring,
      plane,
      offset,
      false,
      path.frame,
    );
    const a = path.ring[0]!;
    const b = path.ring[1]!;
    const center = profilePointToWorld(a.x, a.y, plane, offset, path.frame);
    const dir = profileDirToWorld(b.x - a.x, b.y - a.y, plane, path.frame);
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const normal = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    const circle = await worker.kernel.makeCircleEdge(center, normal, radiusMm);
    const profile = await worker.kernel.makeWire([circle]);
    const shape = await worker.kernel.pipe(profile, spine);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] pipe failed", err);
    return null;
  }
}

/** Mirror a solid across a principal plane through the origin. */
export async function occtMirrorShape(
  shape: ShapeHandle,
  plane: SketchPlaneId,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  const n = planeNormal(plane);
  try {
    const mirrored = await worker.kernel.mirror(
      shape,
      { x: 0, y: 0, z: 0 },
      n,
    );
    const mesh = await tessellateShape(worker, mirrored);
    return { mesh, shape: mirrored };
  } catch (err) {
    console.warn("[occt] mirror failed", err);
    return null;
  }
}

/** Hollow a solid; optional open faces by FaceRef key and/or index. */
export async function occtShellSolid(
  shape: ShapeHandle,
  thicknessMm: number,
  faceIndicesOrOpts?:
    | number[]
    | {
        faceIndices?: number[];
        openFaceKeys?: string[];
        direction?: "inward" | "outward";
      },
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle; faceCount: number } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || Math.abs(thicknessMm) < 1e-9) return null;
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    const shelled = await shellSolid(
      worker.kernel,
      shape,
      thicknessMm,
      faceIndicesOrOpts,
    );
    const mesh = await tessellateShape(worker, shelled);
    return {
      mesh,
      shape: shelled,
      faceCount: faces.length,
    };
  } catch (err) {
    console.warn("[occt] shell failed", err);
    return null;
  }
}

/** Uniform solid offset (thicken). */
export async function occtOffsetSolid(
  shape: ShapeHandle,
  distanceMm: number,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || Math.abs(distanceMm) < 1e-9) return null;
  try {
    const offset = await worker.kernel.offset(shape, distanceMm, SHELL_TOL_MM);
    const mesh = await tessellateShape(worker, offset);
    return { mesh, shape: offset };
  } catch (err) {
    console.warn("[occt] offset/thicken failed", err);
    return null;
  }
}

/** Draft all faces of a solid along a direction. */
export async function occtDraftSolid(
  shape: ShapeHandle,
  angleDeg: number,
  direction: SketchPlaneId,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || Math.abs(angleDeg) < 1e-9) return null;
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faces.length === 0) return null;
    const dir = planeNormal(direction);
    const angleRad = (angleDeg * Math.PI) / 180;
    const drafted = await worker.kernel.draft(shape, faces, angleRad, dir);
    const mesh = await tessellateShape(worker, drafted);
    return { mesh, shape: drafted };
  } catch (err) {
    console.warn("[occt] draft failed", err);
    return null;
  }
}

/** Cut a cylindrical hole from a solid. */
export async function occtHoleCut(
  shape: ShapeHandle,
  opts: {
    center: { x: number; y: number; z: number };
    direction: { x: number; y: number; z: number };
    radiusMm: number;
    depthMm: number;
  },
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || opts.radiusMm <= 0 || opts.depthMm <= 0) return null;
  try {
    let cyl = await worker.makeCylinder(opts.radiusMm, opts.depthMm);
    // Cylinder is along +Z from origin; align to direction then place.
    const d = opts.direction;
    const len = Math.hypot(d.x, d.y, d.z) || 1;
    const nx = d.x / len;
    const ny = d.y / len;
    const nz = d.z / len;
    // Rotate +Z onto target direction via axis-angle (cross with Z).
    const cx = -ny;
    const cy = nx;
    const cz = 0;
    const cLen = Math.hypot(cx, cy, cz);
    if (cLen > 1e-8) {
      const angle = Math.acos(Math.max(-1, Math.min(1, nz)));
      cyl = await worker.rotate(
        cyl,
        {
          point: { x: 0, y: 0, z: 0 },
          direction: { x: cx / cLen, y: cy / cLen, z: cz / cLen },
        },
        angle,
      );
    } else if (nz < 0) {
      cyl = await worker.rotate(
        cyl,
        { point: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
        Math.PI,
      );
    }
    cyl = await worker.translate(
      cyl,
      opts.center.x,
      opts.center.y,
      opts.center.z,
    );
    const cut = await worker.cut(shape, cyl);
    const mesh = await tessellateShape(worker, cut);
    return { mesh, shape: cut };
  } catch (err) {
    console.warn("[occt] hole cut failed", err);
    return null;
  }
}

export type OcctMassProps = {
  volumeMm3: number;
  areaMm2: number;
};

/** Volume + surface area for a solid. */
export async function occtMassProperties(
  shape: ShapeHandle,
): Promise<OcctMassProps | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const [volumeMm3, areaMm2] = await Promise.all([
      worker.getVolume(shape),
      worker.getSurfaceArea(shape),
    ]);
    return { volumeMm3, areaMm2 };
  } catch (err) {
    console.warn("[occt] mass props failed", err);
    return null;
  }
}

/** Fuse many solids into one. */
export async function occtFuseAll(
  shapes: ShapeHandle[],
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || shapes.length === 0) return null;
  if (shapes.length === 1) {
    try {
      const mesh = await tessellateShape(worker, shapes[0]!);
      return { mesh, shape: shapes[0]! };
    } catch {
      return null;
    }
  }
  try {
    let acc = shapes[0]!;
    for (let i = 1; i < shapes.length; i++) {
      acc = await worker.fuse(acc, shapes[i]!);
    }
    const mesh = await tessellateShape(worker, acc);
    return { mesh, shape: acc };
  } catch (err) {
    console.warn("[occt] fuseAll failed", err);
    return null;
  }
}

export type OcctEdgePolyline = {
  /** Index into getSubShapes(shape, "edge") — same as FilletFeature.edgeIndices */
  index: number;
  /** XYZ interleaved samples for this edge */
  points: Float32Array;
  /** Rust 3D provenance id when the polyline came from cad-kernel-3d. */
  edgeKey?: string;
};

/**
 * Wireframe polylines keyed by getSubShapes edge index (via edgeHash ↔ handle).
 */
export async function occtEdgePolylines(
  shape: ShapeHandle,
): Promise<OcctEdgePolyline[] | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    if (edges.length === 0) return [];
    const indexByHash = new Map<number, number>();
    for (let i = 0; i < edges.length; i++) {
      indexByHash.set(Number(edges[i]), i);
    }
    const wf = await worker.wireframe(shape, { deflection: 0.12 });
    const out: OcctEdgePolyline[] = [];
    const seen = new Set<number>();
    for (let g = 0; g < wf.edgeCount; g++) {
      const start = wf.edgeGroups[g * 3]!;
      const count = wf.edgeGroups[g * 3 + 1]!;
      const hash = wf.edgeGroups[g * 3 + 2]!;
      const index = indexByHash.get(hash);
      if (index === undefined || seen.has(index) || count < 6) continue;
      seen.add(index);
      out.push({
        index,
        points: new Float32Array(wf.points.subarray(start, start + count)),
      });
    }
    // Fallback: if hash map missed (API quirk), use wireframe order
    if (out.length === 0) {
      for (let g = 0; g < Math.min(wf.edgeCount, edges.length); g++) {
        const start = wf.edgeGroups[g * 3]!;
        const count = wf.edgeGroups[g * 3 + 1]!;
        if (count < 6) continue;
        out.push({
          index: g,
          points: new Float32Array(wf.points.subarray(start, start + count)),
        });
      }
    }
    out.sort((a, b) => a.index - b.index);
    return out;
  } catch (err) {
    console.warn("[occt] wireframe failed", err);
    return null;
  }
}

export async function occtListEdgeCount(
  shape: ShapeHandle,
): Promise<number> {
  const worker = await tryGetOcctWorker();
  if (!worker) return 0;
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    return edges.length;
  } catch {
    return 0;
  }
}

/** Edge hash string for an index into getSubShapes(..., "edge"). */
export async function occtEdgeKey(
  shape: ShapeHandle,
  edgeIndex: number,
): Promise<string | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || edgeIndex < 0) return null;
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    if (edgeIndex >= edges.length) return null;
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "edge",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = edges.map((h) => Number(h));
    }
    const h = hashes[edgeIndex];
    return h != null ? faceKeyFromHash(h) : String(edgeIndex);
  } catch {
    return null;
  }
}

/**
 * Fillet selected edges by index into getSubShapes(..., "edge").
 * Omit / empty `edgeIndices` → all edges.
 */
export async function occtFilletEdges(
  shape: ShapeHandle,
  radiusMm: number,
  edgeIndices?: number[],
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle; edgeCount: number } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || radiusMm <= 0) return null;
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    if (edges.length === 0) return null;
    const selected =
      edgeIndices && edgeIndices.length > 0
        ? edgeIndices
            .filter((i) => i >= 0 && i < edges.length)
            .map((i) => edges[i]!)
        : edges;
    if (selected.length === 0) return null;
    const filleted = await worker.fillet(shape, selected, radiusMm);
    const mesh = await tessellateShape(worker, filleted);
    return {
      mesh,
      shape: filleted,
      edgeCount: edges.length,
    };
  } catch (err) {
    console.warn("[occt] fillet failed", err);
    return null;
  }
}

/** @deprecated prefer occtFilletEdges */
export async function occtFilletAllEdges(
  shape: ShapeHandle,
  radiusMm: number,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const r = await occtFilletEdges(shape, radiusMm);
  return r ? { mesh: r.mesh, shape: r.shape } : null;
}

/**
 * Chamfer selected edges by index into getSubShapes(..., "edge").
 * Omit / empty `edgeIndices` → all edges.
 */
export async function occtChamferEdges(
  shape: ShapeHandle,
  distanceMm: number,
  edgeIndices?: number[],
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle; edgeCount: number } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker || distanceMm <= 0) return null;
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    if (edges.length === 0) return null;
    const selected =
      edgeIndices && edgeIndices.length > 0
        ? edgeIndices
            .filter((i) => i >= 0 && i < edges.length)
            .map((i) => edges[i]!)
        : edges;
    if (selected.length === 0) return null;
    const chamfered = await worker.kernel.chamfer(shape, selected, distanceMm);
    const mesh = await tessellateShape(worker, chamfered);
    return {
      mesh,
      shape: chamfered,
      edgeCount: edges.length,
    };
  } catch (err) {
    console.warn("[occt] chamfer failed", err);
    return null;
  }
}

/** Linear XY pattern of a solid; instances fused into one shape. */
export async function occtLinearPattern(
  shape: ShapeHandle,
  countX: number,
  countY: number,
  spacingXMm: number,
  spacingYMm: number,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  const nx = Math.max(1, Math.round(countX) || 1);
  const ny = Math.max(1, Math.round(countY) || 1);
  if (!worker || (nx === 1 && ny === 1)) {
    if (!worker) return null;
    try {
      const mesh = await tessellateShape(worker, shape);
      return { mesh, shape };
    } catch {
      return null;
    }
  }
  try {
    const instances: ShapeHandle[] = [];
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        if (ix === 0 && iy === 0) {
          instances.push(shape);
          continue;
        }
        instances.push(
          await worker.translate(shape, ix * spacingXMm, iy * spacingYMm, 0),
        );
      }
    }
    let acc = instances[0]!;
    for (let i = 1; i < instances.length; i++) {
      acc = await worker.fuse(acc, instances[i]!);
    }
    const mesh = await tessellateShape(worker, acc);
    return { mesh, shape: acc };
  } catch (err) {
    console.warn("[occt] linear pattern failed", err);
    return null;
  }
}

/** Polar pattern about a world axis through the origin; instances fused. */
export async function occtCircularPattern(
  shape: ShapeHandle,
  count: number,
  angleDeg: number,
  axis: "x" | "y" | "z" = "z",
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  const n = Math.max(2, Math.round(count) || 2);
  if (!worker) return null;
  if (n === 1) {
    try {
      const mesh = await tessellateShape(worker, shape);
      return { mesh, shape };
    } catch {
      return null;
    }
  }
  const direction =
    axis === "x"
      ? { x: 1, y: 0, z: 0 }
      : axis === "y"
        ? { x: 0, y: 1, z: 0 }
        : { x: 0, y: 0, z: 1 };
  const stepRad = ((angleDeg || 360) * Math.PI) / 180 / n;
  try {
    const instances: ShapeHandle[] = [shape];
    for (let i = 1; i < n; i++) {
      instances.push(
        await worker.rotate(
          shape,
          { point: { x: 0, y: 0, z: 0 }, direction },
          stepRad * i,
        ),
      );
    }
    let acc = instances[0]!;
    for (let i = 1; i < instances.length; i++) {
      acc = await worker.fuse(acc, instances[i]!);
    }
    const mesh = await tessellateShape(worker, acc);
    return { mesh, shape: acc };
  } catch (err) {
    console.warn("[occt] circular pattern failed", err);
    return null;
  }
}

export async function occtShapeToBrep(
  shape: ShapeHandle,
): Promise<string | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    return await worker.kernel.toBREP(shape);
  } catch (err) {
    console.warn("[occt] toBREP failed", err);
    return null;
  }
}

export async function occtShapeFromBrep(
  brep: string,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const shape = await worker.kernel.fromBREP(brep);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] fromBREP failed", err);
    return null;
  }
}

export async function occtBooleanShapes(
  op: "fuse" | "cut" | "common",
  a: ShapeHandle,
  b: ShapeHandle,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const shape =
      op === "fuse"
        ? await worker.fuse(a, b)
        : op === "cut"
          ? await worker.cut(a, b)
          : await worker.common(a, b);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] boolean failed", err);
    return null;
  }
}

export type OcctSpikeResult = {
  mesh: MeshBuffers;
  triangleCount: number;
  shape: ShapeHandle;
  source: "extrude-rectangle";
};

/** ADR-0004 spike helper (rectangle extrude). */
export async function spikeExtrudeBox(opts?: {
  widthMm?: number;
  heightMm?: number;
  depthMm?: number;
}): Promise<OcctSpikeResult> {
  const width = opts?.widthMm ?? 20;
  const height = opts?.heightMm ?? 20;
  const depth = opts?.depthMm ?? 10;
  const worker = await getOcctWorker();
  const face = await worker.kernel.makeRectangle(width, height);
  const solid = await worker.extrude(face, 0, 0, depth);
  const mesh = await tessellateShape(worker, solid);
  return {
    mesh,
    triangleCount: mesh.indices.length / 3,
    shape: solid,
    source: "extrude-rectangle",
  };
}

export async function exportStepFromShape(
  shape: ShapeHandle,
): Promise<string | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    return await worker.exportStep(shape);
  } catch (err) {
    console.warn("[occt] exportStep failed", err);
    return null;
  }
}

export async function importStepToMesh(
  data: string | ArrayBuffer,
): Promise<{ mesh: MeshBuffers; shape: ShapeHandle } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const shape = await worker.importStep(data);
    const mesh = await tessellateShape(worker, shape);
    return { mesh, shape };
  } catch (err) {
    console.warn("[occt] importStep failed", err);
    return null;
  }
}

/** Last shape from feature rebuild / spike for STEP export. */
let lastShape: ShapeHandle | null = null;
/** Terminal OCCT bodies from the last rebuild (multi-body export). */
let lastSolids: NamedOcctSolid[] = [];
/** Live OCCT shapes from the last rebuild, keyed by feature id (for face pick). */
const featureShapes = new Map<string, ShapeHandle>();
let exportKernelPromise: Promise<import("occt-wasm").OcctKernel> | null = null;

export type NamedOcctSolid = {
  featureId: string;
  name: string;
  shape: ShapeHandle;
  mesh?: MeshBuffers;
};

export function setLastOcctSolids(solids: NamedOcctSolid[]) {
  lastSolids = [...solids];
  lastShape = solids[solids.length - 1]?.shape ?? null;
}

export function getLastOcctSolids(): NamedOcctSolid[] {
  return lastSolids;
}

export function setLastOcctShape(shape: ShapeHandle | null) {
  lastShape = shape;
  lastSolids = shape
    ? [{ featureId: "imported", name: "imported", shape }]
    : [];
}

export function getLastOcctShape(): ShapeHandle | null {
  return lastShape;
}

export function setFeatureShapes(map: Map<string, ShapeHandle> | null) {
  featureShapes.clear();
  if (!map) return;
  for (const [id, shape] of map) featureShapes.set(id, shape);
}

export function getFeatureShape(featureId: string): ShapeHandle | null {
  return featureShapes.get(featureId) ?? null;
}

/** BREP text for a terminal solid, used by the Phase 2 contact client. */
export async function exportFeatureBrep(
  featureId: string,
): Promise<string | null> {
  const shape = getFeatureShape(featureId);
  if (!shape) return null;
  return occtShapeToBrep(shape);
}

async function getExportKernel(): Promise<import("occt-wasm").OcctKernel> {
  if (!exportKernelPromise) {
    exportKernelPromise = (async () => {
      const { OcctKernel } = await import("occt-wasm");
      try {
        const wasmUrl = (await import("occt-wasm/dist/occt-wasm.wasm?url"))
          .default;
        return await OcctKernel.init({ wasm: wasmUrl });
      } catch {
        return await OcctKernel.init();
      }
    })();
  }
  return exportKernelPromise;
}

async function namedShapesOnExportKernel(
  solids: NamedOcctSolid[],
): Promise<{ name: string; shape: ShapeHandle }[] | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  const kernel = await getExportKernel();
  const named: { name: string; shape: ShapeHandle }[] = [];
  for (const s of solids) {
    const brep = await worker.kernel.toBREP(s.shape);
    named.push({ name: s.name, shape: kernel.fromBREP(brep) });
  }
  return named;
}

async function exportNamedSolidsFromWorker(
  solids: NamedOcctSolid[],
): Promise<string | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const named = await namedShapesOnExportKernel(solids);
    if (named) return exportNamedSolidsStep(await getExportKernel(), named);
  } catch (err) {
    console.warn("[occt] named STEP export failed, falling back to compound", err);
  }
  try {
    const compound = await worker.kernel.makeCompound(
      solids.map((s) => s.shape),
    );
    return await worker.exportStep(compound);
  } catch (err) {
    console.warn("[occt] compound STEP export failed", err);
    return null;
  }
}

export async function exportLastStep(): Promise<string | null> {
  const solids =
    lastSolids.length > 0
      ? lastSolids
      : lastShape
        ? [{ featureId: "solid", name: "solid", shape: lastShape }]
        : [];
  if (solids.length === 0) return null;
  if (solids.length === 1) return exportStepFromShape(solids[0]!.shape);
  return exportNamedSolidsFromWorker(solids);
}

export async function exportLastGlb(): Promise<Uint8Array | null> {
  const solids =
    lastSolids.length > 0
      ? lastSolids
      : lastShape
        ? [{ featureId: "solid", name: "solid", shape: lastShape }]
        : [];
  if (solids.length === 0) return null;
  try {
    const named = await namedShapesOnExportKernel(solids);
    if (!named) return null;
    return exportNamedSolidsGlb(await getExportKernel(), named);
  } catch (err) {
    console.warn("[occt] glTF export failed", err);
    return null;
  }
}

function lastExportSolids(): NamedOcctSolid[] {
  return lastSolids.length > 0
    ? lastSolids
    : lastShape
      ? [{ featureId: "solid", name: "solid", shape: lastShape }]
      : [];
}

/**
 * Hidden-line polylines of the current exported bodies, orthographic along
 * `viewTowardViewer` (camera − target) with screen-right `xAxis`.
 */
export async function exportLastHlrPolylines(opts: {
  viewTowardViewer: { x: number; y: number; z: number };
  xAxis: { x: number; y: number; z: number };
}): Promise<HlrResult | null> {
  const solids = lastExportSolids();
  if (solids.length === 0) return null;
  const worker = await tryGetOcctWorker();
  if (worker) {
    try {
      const shape =
        solids.length === 1
          ? solids[0]!.shape
          : await worker.kernel.makeCompound(solids.map((s) => s.shape));
      return await collectProjectedEdges(
        worker.kernel,
        shape,
        opts.viewTowardViewer,
        opts.xAxis,
      );
    } catch (err) {
      console.warn("[occt] worker HLR failed, trying export kernel", err);
    }
  }
  try {
    const named = await namedShapesOnExportKernel(solids);
    if (!named) return null;
    const kernel = await getExportKernel();
    const shape =
      named.length === 1
        ? named[0]!.shape
        : kernel.makeCompound(named.map((s) => s.shape));
    return await collectProjectedEdges(
      kernel,
      shape,
      opts.viewTowardViewer,
      opts.xAxis,
    );
  } catch (err) {
    console.warn("[occt] HLR export failed", err);
    return null;
  }
}

export type OcctFaceInfo = {
  faceIndex: number;
  faceKey: string;
  kind: string;
  planar: boolean;
  radius?: number;
  frame: {
    origin: { x: number; y: number; z: number };
    u: { x: number; y: number; z: number };
    v: { x: number; y: number; z: number };
    n: { x: number; y: number; z: number };
  } | null;
};

const FACE_HASH_BOUND = 0x7fffffff;

/**
 * Offset/move a face along its local normal field.
 * Planar: extrude face + fuse/cut (L1).
 * Cylinder/sphere: annular shell via makeCylinder/makeSphere (L2, worker-safe).
 * Fallback: `{ ok: false, error }` — callers soft-fail the feature (tree intact).
 */
export async function occtOffsetFace(
  shape: ShapeHandle,
  opts: {
    faceKey?: string;
    faceIndex?: number;
    distanceMm: number;
  },
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  if (!worker) return { ok: false, error: "OCCT unavailable" };
  if (!Number.isFinite(opts.distanceMm) || Math.abs(opts.distanceMm) < 1e-9) {
    return { ok: false, error: "Distance must be non-zero" };
  }
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faces.length === 0) return { ok: false, error: "Solid has no faces" };
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "face",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = faces.map((h) => Number(h));
    }
    let faceIndex = opts.faceIndex;
    if (opts.faceKey != null) {
      const want = Number(opts.faceKey) >>> 0;
      const found = hashes.findIndex((h) => (h >>> 0) === want);
      if (found >= 0) {
        faceIndex = found;
      } else if (
        faceIndex == null ||
        faceIndex < 0 ||
        faceIndex >= faces.length
      ) {
        return {
          ok: false,
          error: "topology changed — re-pick face and Rebind",
        };
      }
      // else: soft-recover with last faceIndex (may be wrong after heavy edits)
    }
    if (faceIndex == null || faceIndex < 0 || faceIndex >= faces.length) {
      return {
        ok: false,
        error: "topology changed — re-pick face and Rebind",
      };
    }
    const face = faces[faceIndex]!;
    const kind = await worker.kernel.surfaceType(face);
    const d = opts.distanceMm;

    const data = await worker.kernel.surfaceData(face);

    if (isPlanarSurfaceKind(kind)) {
      const frame = faceFrameFromSurfaceData(data);
      if (!frame) {
        return { ok: false, error: "Could not read planar face frame" };
      }
      const prism = await worker.kernel.extrude(
        face,
        frame.n.x * d,
        frame.n.y * d,
        frame.n.z * d,
      );
      const result =
        d > 0
          ? await worker.kernel.fuse(shape, prism)
          : await worker.kernel.cut(shape, prism);
      const mesh = await tessellateShape(worker, result);
      return { ok: true, mesh, shape: result };
    }

    // L2 freeform via worker-safe primitives (thicken is not on OcctWorkerProxy).
    if (data.kind === "cylinder") {
      const uv = await worker.kernel.uvBounds(face);
      const height = Math.max(Math.abs(uv.vMax - uv.vMin), 1e-3);
      const r = data.radius;
      const newR = r + d;
      if (newR <= 1e-6) {
        return { ok: false, error: "Offset would collapse cylinder" };
      }
      const aligned = await cylinderAlignedToFrame(
        worker,
        Math.max(r, newR),
        Math.min(r, newR),
        height,
        data.location,
        data.axis,
        d > 0,
      );
      if (!aligned) {
        return { ok: false, error: "Cylinder offset failed" };
      }
      const result =
        d > 0
          ? await worker.kernel.fuse(shape, aligned)
          : await worker.kernel.cut(shape, aligned);
      const mesh = await tessellateShape(worker, result);
      return { ok: true, mesh, shape: result };
    }

    if (data.kind === "sphere") {
      const r = data.radius;
      const newR = r + d;
      if (newR <= 1e-6) {
        return { ok: false, error: "Offset would collapse sphere" };
      }
      const outer = await worker.kernel.makeSphere(Math.max(r, newR));
      const inner = await worker.kernel.makeSphere(Math.min(r, newR));
      const loc = data.location;
      const outerT = await worker.kernel.translate(
        outer,
        loc.x,
        loc.y,
        loc.z,
      );
      const innerT = await worker.kernel.translate(
        inner,
        loc.x,
        loc.y,
        loc.z,
      );
      const shell = await worker.kernel.cut(outerT, innerT);
      const result =
        d > 0
          ? await worker.kernel.fuse(shape, shell)
          : await worker.kernel.cut(shape, shell);
      const mesh = await tessellateShape(worker, result);
      return { ok: true, mesh, shape: result };
    }

    return {
      ok: false,
      error: `Face offset not supported for ${kind} (try planar, cylinder, or sphere)`,
    };
  } catch (err) {
    console.warn("[occt] face offset failed", err);
    return { ok: false, error: "OCCT face offset failed" };
  }
}

/** Build an annular cylindrical shell aligned to an axis (worker-safe). */
async function cylinderAlignedToFrame(
  worker: OcctWorker,
  outerR: number,
  innerR: number,
  height: number,
  location: { x: number; y: number; z: number },
  axis: { x: number; y: number; z: number },
  grow: boolean,
): Promise<ShapeHandle | null> {
  try {
    const outer = await worker.kernel.makeCylinder(outerR, height);
    const inner = await worker.kernel.makeCylinder(
      Math.max(innerR, 1e-6),
      height,
    );
    let shell = await worker.kernel.cut(outer, inner);
    // makeCylinder is +Z from origin; rotate into `axis`, then translate.
    const aLen = Math.hypot(axis.x, axis.y, axis.z) || 1;
    const ax = axis.x / aLen;
    const ay = axis.y / aLen;
    const az = axis.z / aLen;
    if (Math.abs(az - 1) > 1e-6) {
      // Rotate +Z onto axis about cross(+Z, axis).
      let cx = -ay;
      let cy = ax;
      let cz = 0;
      let cLen = Math.hypot(cx, cy, cz);
      if (cLen < 1e-9) {
        cx = 1;
        cy = 0;
        cz = 0;
        cLen = 1;
      }
      cx /= cLen;
      cy /= cLen;
      cz /= cLen;
      const angle = Math.acos(Math.max(-1, Math.min(1, az)));
      shell = await worker.kernel.rotate(
        shell,
        { point: { x: 0, y: 0, z: 0 }, direction: { x: cx, y: cy, z: cz } },
        angle,
      );
    }
    shell = await worker.kernel.translate(
      shell,
      location.x,
      location.y,
      location.z,
    );
    void grow;
    return shell;
  } catch (err) {
    console.warn("[occt] cylinderAlignedToFrame failed", err);
    return null;
  }
}

/**
 * Move a solid edge by `delta` (mm). Builds a prism from the edge ribbon
 * extruded along the solid depth so adjacent faces update (box edge → grow).
 */
export async function occtMoveEdge(
  shape: ShapeHandle,
  opts: {
    edgeKey?: string;
    edgeIndex?: number;
    delta: { x: number; y: number; z: number };
  },
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  if (!worker) return { ok: false, error: "OCCT unavailable" };
  const { delta } = opts;
  const dLen = Math.hypot(delta.x, delta.y, delta.z);
  if (!Number.isFinite(dLen) || dLen < 1e-9) {
    return { ok: false, error: "Delta must be non-zero" };
  }
  try {
    const edges = await worker.kernel.getSubShapes(shape, "edge");
    if (edges.length === 0) return { ok: false, error: "Solid has no edges" };
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "edge",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = edges.map((h) => Number(h));
    }
    let edgeIndex = opts.edgeIndex;
    if (opts.edgeKey != null) {
      const want = Number(opts.edgeKey) >>> 0;
      const found = hashes.findIndex((h) => (h >>> 0) === want);
      if (found >= 0) {
        edgeIndex = found;
      } else if (
        edgeIndex == null ||
        edgeIndex < 0 ||
        edgeIndex >= edges.length
      ) {
        return {
          ok: false,
          error: "topology changed — re-pick edge and Rebind",
        };
      }
    }
    if (edgeIndex == null || edgeIndex < 0 || edgeIndex >= edges.length) {
      return {
        ok: false,
        error: "topology changed — re-pick edge and Rebind",
      };
    }
    const edge = edges[edgeIndex]!;
    const cd = await worker.kernel.curveData(edge);
    const len = await worker.kernel.curveLength(edge);
    const ends = edgeEndpointsFromCurveData(cd, len);
    if (!ends) {
      return { ok: false, error: "Unsupported edge curve for move" };
    }
    const { p0, p1 } = ends;
    const mid = {
      x: (p0.x + p1.x) / 2,
      y: (p0.y + p1.y) / 2,
      z: (p0.z + p1.z) / 2,
    };
    const tx = p1.x - p0.x;
    const ty = p1.y - p0.y;
    const tz = p1.z - p0.z;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    // Fill ⊥ edge×delta; orient toward solid center of mass.
    let fx = ty * delta.z - tz * delta.y;
    let fy = tz * delta.x - tx * delta.z;
    let fz = tx * delta.y - ty * delta.x;
    let fLen = Math.hypot(fx, fy, fz);
    if (fLen < 1e-9) {
      const ax = Math.abs(tx / tLen) < 0.9 ? 1 : 0;
      const ay = ax === 0 ? 1 : 0;
      fx = -tz * ay;
      fy = tz * ax;
      fz = tx * ay - ty * ax;
      fLen = Math.hypot(fx, fy, fz) || 1;
    }
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;
    const com = await worker.kernel.getCenterOfMass(shape);
    const toCom = {
      x: com.x - mid.x,
      y: com.y - mid.y,
      z: com.z - mid.z,
    };
    if (fx * toCom.x + fy * toCom.y + fz * toCom.z < 0) {
      fx = -fx;
      fy = -fy;
      fz = -fz;
    }
    const bb = await worker.kernel.getBoundingBox(shape);
    // Extent along fill: project AABB size onto fill direction (full solid depth).
    const sx = bb.xmax - bb.xmin;
    const sy = bb.ymax - bb.ymin;
    const sz = bb.zmax - bb.zmin;
    const extent = Math.max(
      Math.abs(fx) * sx + Math.abs(fy) * sy + Math.abs(fz) * sz,
      dLen,
      1,
    );

    const ribbon = await worker.kernel.extrude(
      edge,
      delta.x,
      delta.y,
      delta.z,
    );
    const wedge = await worker.kernel.extrude(
      ribbon,
      fx * extent,
      fy * extent,
      fz * extent,
    );
    // Outward if delta points away from COM.
    const outward =
      delta.x * toCom.x + delta.y * toCom.y + delta.z * toCom.z < 0;
    const result = outward
      ? await worker.kernel.fuse(shape, wedge)
      : await worker.kernel.cut(shape, wedge);
    const mesh = await tessellateShape(worker, result);
    return { ok: true, mesh, shape: result };
  } catch (err) {
    console.warn("[occt] edge move failed", err);
    return { ok: false, error: "OCCT edge move failed" };
  }
}

/**
 * Imprint a closed sketch ring onto a planar face and pad/pocket by distance.
 * Sketch UV is interpreted in `plane`; tool is placed at the face origin height
 * along the plane normal so the region sits on the target face.
 */
export async function occtImprintRegion(
  shape: ShapeHandle,
  opts: {
    faceKey?: string;
    faceIndex?: number;
    ring: Vec2[];
    plane: SketchPlaneId;
    distanceMm: number;
    /** When set, skip principal-plane alignment and place the ring in this frame. */
    frame?: PlaneFrame;
  },
): Promise<
  | { ok: true; mesh: MeshBuffers; shape: ShapeHandle }
  | { ok: false; error: string }
> {
  const worker = await tryGetOcctWorker();
  if (!worker) return { ok: false, error: "OCCT unavailable" };
  if (!Number.isFinite(opts.distanceMm) || Math.abs(opts.distanceMm) < 1e-9) {
    return { ok: false, error: "Distance must be non-zero" };
  }
  if (opts.ring.length < 3) {
    return { ok: false, error: "Imprint sketch needs a closed profile" };
  }
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faces.length === 0) return { ok: false, error: "Solid has no faces" };
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "face",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = faces.map((h) => Number(h));
    }
    let faceIndex = opts.faceIndex;
    if (opts.faceKey != null) {
      const want = Number(opts.faceKey) >>> 0;
      const found = hashes.findIndex((h) => (h >>> 0) === want);
      if (found >= 0) {
        faceIndex = found;
      } else if (
        faceIndex == null ||
        faceIndex < 0 ||
        faceIndex >= faces.length
      ) {
        return {
          ok: false,
          error: "topology changed — re-pick face and Rebind",
        };
      }
    }
    if (faceIndex == null || faceIndex < 0 || faceIndex >= faces.length) {
      return {
        ok: false,
        error: "topology changed — re-pick face and Rebind",
      };
    }
    const face = faces[faceIndex]!;
    const kind = await worker.kernel.surfaceType(face);
    if (!isPlanarSurfaceKind(kind)) {
      return { ok: false, error: "Imprint requires a planar face" };
    }
    const data = await worker.kernel.surfaceData(face);
    const faceFrame = faceFrameFromSurfaceData(data);
    if (!faceFrame) return { ok: false, error: "Could not read face frame" };
    const sketchFrame = opts.frame;
    if (!sketchFrame) {
      const pn = planeNormal(opts.plane);
      const align = Math.abs(
        faceFrame.n.x * pn.x + faceFrame.n.y * pn.y + faceFrame.n.z * pn.z,
      );
      if (align < 0.85) {
        return {
          ok: false,
          error: "Sketch plane must align with the target face",
        };
      }
    }
    const d = opts.distanceMm;
    const depth = Math.abs(d);
    const sign = d > 0 ? 1 : -1;
    let prism: ShapeHandle;
    if (sketchFrame) {
      const toolFace = await faceFromRing(worker, opts.ring, "top", 0);
      const placedFace = await worker.kernel.transform(
        toolFace,
        frameToMatrix(sketchFrame),
      );
      prism = await worker.kernel.extrude(
        placedFace,
        sketchFrame.n.x * depth * sign,
        sketchFrame.n.y * depth * sign,
        sketchFrame.n.z * depth * sign,
      );
    } else {
      const pn = planeNormal(opts.plane);
      const faceHeight =
        faceFrame.origin.x * pn.x +
        faceFrame.origin.y * pn.y +
        faceFrame.origin.z * pn.z;
      const toolFace = await faceFromRing(
        worker,
        opts.ring,
        opts.plane,
        faceHeight,
      );
      prism = await worker.kernel.extrude(
        toolFace,
        faceFrame.n.x * depth * sign,
        faceFrame.n.y * depth * sign,
        faceFrame.n.z * depth * sign,
      );
    }
    const result =
      d > 0
        ? await worker.kernel.fuse(shape, prism)
        : await worker.kernel.cut(shape, prism);
    const mesh = await tessellateShape(worker, result);
    return { ok: true, mesh, shape: result };
  } catch (err) {
    console.warn("[occt] imprint failed", err);
    return { ok: false, error: "OCCT imprint failed" };
  }
}

function edgeEndpointsFromCurveData(
  cd: {
    kind: string;
    first: number;
    last: number;
    point?: { x: number; y: number; z: number };
    direction?: { x: number; y: number; z: number };
    center?: { x: number; y: number; z: number };
    axis?: { x: number; y: number; z: number };
    xDirection?: { x: number; y: number; z: number };
    radius?: number;
  },
  lengthMm: number,
): {
  p0: { x: number; y: number; z: number };
  p1: { x: number; y: number; z: number };
} | null {
  if (cd.kind === "line" && cd.point && cd.direction) {
    const d = cd.direction;
    const dLen = Math.hypot(d.x, d.y, d.z) || 1;
    const ux = d.x / dLen;
    const uy = d.y / dLen;
    const uz = d.z / dLen;
    // Prefer parametric span when available.
    const span = cd.last - cd.first;
    const use = Math.abs(span) > 1e-9 ? span : lengthMm;
    const p0 = {
      x: cd.point.x + ux * cd.first,
      y: cd.point.y + uy * cd.first,
      z: cd.point.z + uz * cd.first,
    };
    const p1 = {
      x: cd.point.x + ux * (cd.first + use),
      y: cd.point.y + uy * (cd.first + use),
      z: cd.point.z + uz * (cd.first + use),
    };
    return { p0, p1 };
  }
  if (
    cd.kind === "circle" &&
    cd.center &&
    cd.xDirection &&
    cd.axis &&
    cd.radius != null
  ) {
    const x = cd.xDirection;
    const a = cd.axis;
    const y = {
      x: a.y * x.z - a.z * x.y,
      y: a.z * x.x - a.x * x.z,
      z: a.x * x.y - a.y * x.x,
    };
    const p0 = {
      x: cd.center.x + cd.radius * (Math.cos(cd.first) * x.x + Math.sin(cd.first) * y.x),
      y: cd.center.y + cd.radius * (Math.cos(cd.first) * x.y + Math.sin(cd.first) * y.y),
      z: cd.center.z + cd.radius * (Math.cos(cd.first) * x.z + Math.sin(cd.first) * y.z),
    };
    const p1 = {
      x: cd.center.x + cd.radius * (Math.cos(cd.last) * x.x + Math.sin(cd.last) * y.x),
      y: cd.center.y + cd.radius * (Math.cos(cd.last) * x.y + Math.sin(cd.last) * y.y),
      z: cd.center.z + cd.radius * (Math.cos(cd.last) * x.z + Math.sin(cd.last) * y.z),
    };
    return { p0, p1 };
  }
  return null;
}

/** Resolve a face by hash (preferred) or index; returns planarity + frame. */
export async function occtFaceInfo(
  shape: ShapeHandle,
  opts: { faceKey?: string; faceIndex?: number },
): Promise<OcctFaceInfo | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faces.length === 0) return null;
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "face",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = faces.map((h) => Number(h));
    }
    let faceIndex = opts.faceIndex;
    if (opts.faceKey != null) {
      const want = Number(opts.faceKey) >>> 0;
      const found = hashes.findIndex((h) => (h >>> 0) === want);
      if (found >= 0) faceIndex = found;
    }
    if (faceIndex == null || faceIndex < 0 || faceIndex >= faces.length) {
      return null;
    }
    const face = faces[faceIndex]!;
    const kind = await worker.kernel.surfaceType(face);
    const data = await worker.kernel.surfaceData(face);
    const planar = isPlanarSurfaceKind(kind);
    const frame = faceFrameFromSurfaceData(data);
    const faceKey =
      hashes[faceIndex] != null
        ? faceKeyFromHash(hashes[faceIndex]!)
        : String(faceIndex);
    const radius =
      (data.kind === "cylinder" || data.kind === "sphere") &&
      typeof data.radius === "number" &&
      Number.isFinite(data.radius)
        ? data.radius
        : undefined;
    return { faceIndex, faceKey, kind, planar, frame, radius };
  } catch (err) {
    console.warn("[occt] face info failed", err);
    return null;
  }
}

/** Parametric UV box of a planar face (for sketch-on-face origin). */
export async function occtFaceUvBounds(
  shape: ShapeHandle,
  opts: { faceKey?: string; faceIndex?: number },
): Promise<{ uMin: number; uMax: number; vMin: number; vMax: number } | null> {
  const worker = await tryGetOcctWorker();
  if (!worker) return null;
  try {
    const faces = await worker.kernel.getSubShapes(shape, "face");
    if (faces.length === 0) return null;
    let hashes: number[] = [];
    try {
      hashes = await worker.kernel.subShapeHashes(
        shape,
        "face",
        FACE_HASH_BOUND,
      );
    } catch {
      hashes = faces.map((h) => Number(h));
    }
    let faceIndex = opts.faceIndex;
    if (opts.faceKey != null) {
      const want = Number(opts.faceKey) >>> 0;
      const found = hashes.findIndex((h) => (h >>> 0) === want);
      if (found >= 0) faceIndex = found;
    }
    if (faceIndex == null || faceIndex < 0 || faceIndex >= faces.length) {
      return null;
    }
    return await worker.kernel.uvBounds(faces[faceIndex]!);
  } catch (err) {
    console.warn("[occt] uvBounds failed", err);
    return null;
  }
}
