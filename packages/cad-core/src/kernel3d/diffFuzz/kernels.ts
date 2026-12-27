/**
 * Kernel adapters: run the same scenario spec on cad-kernel-3d WASM and OCCT.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OcctKernel, JoinType, type ShapeHandle } from "occt-wasm";
import { shellSolid } from "../../kernel/occtGeometry.ts";
import { parseKernel3dError } from "../errors.ts";
import { asNumber, asRecord, entityId, listOf } from "../json.ts";
import { meshManifold } from "./metrics.ts";
import type {
  Metrics,
  Primitive,
  Scenario,
  SideResult,
} from "./types.ts";
import { PIPE_VOL_TOL } from "./types.ts";

const here = dirname(fileURLToPath(import.meta.url));

export type RustEval = (req: { op: string; args: unknown }) => unknown;

export type Kernels = {
  rustEval: RustEval;
  occt: OcctKernel;
};

export async function initKernels(): Promise<Kernels> {
  const wasmPath = join(here, "../pkg/cad_kernel_3d_bg.wasm");
  const wasm = readFileSync(wasmPath);
  const mod = await import("../pkg/cad_kernel_3d.js");
  await mod.default(wasm);
  const occt = await OcctKernel.init();
  return { rustEval: (req) => mod.kernel3d_eval(req), occt };
}

function isPanicMessage(msg: string): boolean {
  const m = msg.toLowerCase();
  return (
    m.includes("panic") ||
    m.includes("unreachable") ||
    m.includes("runtimeerror") ||
    m.includes("out of bounds") ||
    m.includes("recursive use of an object")
  );
}

function rustTry(evalFn: RustEval, op: string, args: unknown): SideResult {
  try {
    const raw = evalFn({ op, args });
    const rec = asRecord(raw);
    return rustMetricsFromResponse(evalFn, rec);
  } catch (err) {
    const parsed = parseKernel3dError(err);
    const msg = parsed.message || String(err);
    if (isPanicMessage(msg) || isPanicMessage(String(err))) {
      return { kind: "panic", message: msg };
    }
    if (parsed.code === "unsupported" || parsed.code === "not_implemented") {
      return { kind: "unsupported", message: msg };
    }
    if (parsed.code === "invalid_input" || parsed.code === "degenerate") {
      return { kind: "invalid", message: msg };
    }
    return { kind: "failed", message: msg };
  }
}

function rustMetricsFromResponse(evalFn: RustEval, rec: Record<string, unknown>): SideResult {
  const model = rec.model;
  if (!model) {
    return { kind: "failed", message: "rust response has no model" };
  }
  try {
    const check = asRecord(evalFn({ op: "geometry_check", args: { model } }));
    const mass = asRecord(evalFn({ op: "mass_properties", args: { model } }));
    const meshRec = asRecord(
      evalFn({
        op: "tessellate",
        args: {
          model,
          options: { chord_tol_mm: 0.3, angle_tol_rad: 0.15 },
        },
      }),
    );
    const mesh = asRecord(meshRec.mesh);
    const positions = floatView(mesh.positions);
    const indices = uintView(mesh.indices);
    const man = meshManifold(positions, indices, 1e-3);
    const bboxMin = asVec3(mass.bbox_min) ?? asVec3(check.bbox_min) ?? [0, 0, 0];
    const bboxMax = asVec3(mass.bbox_max) ?? asVec3(check.bbox_max) ?? [0, 0, 0];
    const metrics: Metrics = {
      volume: asNumber(mass.volume, asNumber(check.volume)),
      area: asNumber(mass.surface_area),
      bboxMin,
      bboxMax,
      watertightBrep: Boolean(check.watertight),
      meshTriangles: man.triangles,
      meshWatertight: man.watertight,
      meshBoundaryEdges: man.boundary,
      meshNonManifoldEdges: man.nonManifold,
    };
    if (!Number.isFinite(metrics.volume)) {
      return { kind: "failed", message: "non-finite rust volume" };
    }
    return { kind: "ok", metrics };
  } catch (err) {
    const parsed = parseKernel3dError(err);
    const msg = parsed.message || String(err);
    if (isPanicMessage(msg)) return { kind: "panic", message: msg };
    return { kind: "failed", message: msg };
  }
}

function floatView(value: unknown): Float32Array {
  if (value instanceof Float32Array) return value;
  if (value instanceof Float64Array) return new Float32Array(value);
  if (Array.isArray(value)) return new Float32Array(value.map(Number));
  return new Float32Array();
}

function uintView(value: unknown): Uint32Array {
  if (value instanceof Uint32Array) return value;
  if (Array.isArray(value)) return new Uint32Array(value.map((n) => Number(n) >>> 0));
  return new Uint32Array();
}

function asVec3(value: unknown): [number, number, number] | null {
  if (Array.isArray(value) && value.length >= 3) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    const z = Number(value[2]);
    if ([x, y, z].every(Number.isFinite)) return [x, y, z];
  }
  return null;
}

function frameXy(z = 0) {
  return {
    origin: [0, 0, z],
    x_dir: [1, 0, 0],
    y_dir: [0, 1, 0],
    z_dir: [0, 0, 1],
  };
}

function rustBoxArgs(id: string, dx: number, dy: number, dz: number) {
  return {
    feature_id: id,
    profile: {
      frame: frameXy(),
      outer: { points: [[0, 0], [dx, 0], [dx, dy], [0, dy]] },
    },
    extent: { kind: "blind", depth: dz, offset: 0 },
  };
}

function rustCylinderArgs(id: string, r: number, h: number) {
  return {
    feature_id: id,
    profile: null,
    curve_profile: {
      frame: frameXy(),
      outer: [
        {
          id: "c0",
          curve: { kind: "circle", center: [0, 0], radius: r },
          range: null,
        },
      ],
      holes: [],
    },
    chord_tol_mm: 0.1,
    extent: { kind: "blind", depth: h, offset: 0 },
  };
}

function rustPrimitive(evalFn: RustEval, p: Primitive, id: string): unknown {
  if (p.kind === "box") {
    const m = asRecord(evalFn({ op: "extrude", args: rustBoxArgs(id, p.dx, p.dy, p.dz) })).model;
    if (p.origin) {
      return asRecord(
        evalFn({
          op: "transform",
          args: {
            model: m,
            matrix: translation(p.origin),
          },
        }),
      ).model;
    }
    return m;
  }
  const m = asRecord(
    evalFn({ op: "extrude", args: rustCylinderArgs(id, p.r, p.h) }),
  ).model;
  if (p.origin) {
    return asRecord(
      evalFn({
        op: "transform",
        args: { model: m, matrix: translation(p.origin) },
      }),
    ).model;
  }
  return m;
}

function translation(o: [number, number, number]): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, o[0], o[1], o[2], 1];
}

function rustEdgeIds(model: unknown): string[] {
  return listOf(asRecord(model).edges).map((e) => entityId(asRecord(e).stable_id));
}

function rustFaceIds(model: unknown): string[] {
  return listOf(asRecord(model).faces).map((f) => entityId(asRecord(f).stable_id));
}

function rustVerticalEdges(model: unknown): string[] {
  return rustEdgeIds(model).filter((id) => id.includes("/lateral") || id.includes("lateral/"));
}

function vertexIndex(value: unknown): number {
  if (typeof value === "number") return value;
  if (value && typeof value === "object") {
    const rec = asRecord(value);
    if (typeof rec[0] === "number") return rec[0];
  }
  return Number(value);
}

function rustCornerTriple(model: unknown): string[] {
  const rec = asRecord(model);
  const verts = listOf(rec.vertices);
  let originIdx = -1;
  verts.forEach((v, i) => {
    const p = asVec3(asRecord(v).point);
    if (p && Math.hypot(p[0], p[1], p[2]) < 1e-4) originIdx = i;
  });
  if (originIdx < 0) return rustVerticalEdges(model).slice(0, 3);
  const ids: string[] = [];
  for (const e of listOf(rec.edges)) {
    const er = asRecord(e);
    if (vertexIndex(er.start) === originIdx || vertexIndex(er.end) === originIdx) {
      ids.push(entityId(er.stable_id));
    }
  }
  return ids;
}

export function runRust(k: Kernels, s: Scenario): SideResult {
  const ev = k.rustEval;
  try {
    switch (s.kind) {
      case "primitive":
        return rustTry(ev, "extrude", s.shape.kind === "box"
          ? rustBoxArgs(s.id, s.shape.dx, s.shape.dy, s.shape.dz)
          : rustCylinderArgs(s.id, s.shape.r, s.shape.h));
      case "boolean": {
        const a = rustPrimitive(ev, s.a, `${s.id}-a`);
        const b = rustPrimitive(ev, s.b, `${s.id}-b`);
        return rustTry(ev, "boolean", { op: s.op, a, b });
      }
      case "fillet": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const edges =
          s.selection === "three-corner"
            ? rustCornerTriple(model).slice(0, 3)
            : s.selection === "two-corner"
              ? rustCornerTriple(model).slice(0, 2)
              : rustVerticalEdges(model).slice(0, 1);
        return rustTry(ev, "fillet", {
          model,
          edge_ids: edges,
          radius: s.radius,
          feature_id: s.id,
        });
      }
      case "chamfer": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const edges = rustVerticalEdges(model).slice(0, 1);
        return rustTry(ev, "chamfer", {
          model,
          edge_ids: edges,
          distance: s.distance,
          distance2: s.distance2,
          feature_id: s.id,
        });
      }
      case "variable-fillet": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const edge = rustVerticalEdges(model)[0];
        return rustTry(ev, "variable_radius_fillet", {
          model,
          edge_id: edge,
          r_start: s.rStart,
          r_end: s.rEnd,
          feature_id: s.id,
        });
      }
      case "shell": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const open = s.openTop
          ? rustFaceIds(model).filter((id) => id.includes("/cap/top")).slice(0, 1)
          : [];
        return rustTry(ev, "shell", {
          model,
          thickness: s.thickness,
          direction: s.direction,
          open_face_ids: open,
          feature_id: s.id,
        });
      }
      case "thicken": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const top = rustFaceIds(model).find((id) => id.includes("/cap/top"));
        const sheet = asRecord(
          ev({
            op: "delete_face",
            args: { model, face_id: top, feature_id: `${s.id}-del` },
          }),
        ).model;
        return rustTry(ev, "thicken", {
          model: sheet,
          distance: s.distance,
          feature_id: s.id,
        });
      }
      case "draft": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const side = rustFaceIds(model).find((id) => id.includes("/side/"));
        return rustTry(ev, "draft_face", {
          model,
          face_id: side,
          neutral_origin: [0, 0, 0],
          neutral_normal: [0, 0, 1],
          pull_direction: [0, 0, 1],
          angle_deg: s.angleDeg,
          feature_id: s.id,
        });
      }
      case "offset": {
        const model = rustPrimitive(ev, s.shape, `${s.id}-src`);
        const top = rustFaceIds(model).find((id) => id.includes("/cap/top"));
        return rustTry(ev, "offset_face", {
          model,
          face_id: top,
          distance: s.distance,
          edit_id: s.id,
        });
      }
      case "loft": {
        const topW = s.w * (s.topScale ?? 1);
        const topD = s.d * (s.topScale ?? 1);
        return rustTry(ev, "loft", {
          feature_id: s.id,
          smooth: Boolean(s.smooth),
          cap: true,
          profiles: [
            {
              frame: frameXy(0),
              outer: { points: [[0, 0], [s.w, 0], [s.w, s.d], [0, s.d]] },
            },
            {
              frame: frameXy(s.h),
              outer: { points: [[0, 0], [topW, 0], [topW, topD], [0, topD]] },
            },
          ],
        });
      }
      case "sweep":
        return rustTry(ev, "sweep", {
          feature_id: s.id,
          profile: {
            frame: frameXy(),
            outer: { points: [[0, 0], [s.w, 0], [s.w, s.d], [0, s.d]] },
          },
          path: { kind: "line", origin: [0, 0, 0], direction: [0, 0, s.length] },
          cap: true,
        });
      case "pipe":
        return rustTry(ev, "pipe", {
          feature_id: s.id,
          path: { kind: "line", origin: [0, 0, 0], direction: [0, 0, s.length] },
          radius: s.radius,
          inner_radius: s.inner,
          cap: true,
        });
      case "step-file": {
        const step = readFixture(s.file);
        const imported = rustTry(ev, "import_step", {
          step,
          options: { heal: Boolean(s.heal) },
        });
        if (imported.kind !== "ok") return imported;
        try {
          const model = asRecord(
            ev({
              op: "import_step",
              args: { step, options: { heal: Boolean(s.heal) } },
            }),
          ).model;
          const healed = s.heal
            ? asRecord(ev({ op: "heal_body", args: { model } })).model ?? model
            : model;
          ev({
            op: "tessellate",
            args: {
              model: healed,
              options: { chord_tol_mm: 0.3, angle_tol_rad: 0.15 },
            },
          });
          const exported = asRecord(
            ev({ op: "export_step", args: { model: healed, name: "RoundTrip" } }),
          );
          const again = rustTry(ev, "import_step", { step: exported.step });
          return again.kind === "ok" ? again : imported;
        } catch (err) {
          const msg = String(err);
          return isPanicMessage(msg)
            ? { kind: "panic", message: msg }
            : { kind: "failed", message: msg };
        }
      }
      default:
        return { kind: "failed", message: "unknown scenario" };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return isPanicMessage(msg) ? { kind: "panic", message: msg } : { kind: "failed", message: msg };
  }
}

function readFixture(name: string): string {
  const path = join(
    here,
    "../../../../../crates/cad-kernel-3d/tests/fixtures/step-stress",
    name,
  );
  return readFileSync(path, "utf8");
}

function occtPrimitive(occt: OcctKernel, p: Primitive): ShapeHandle {
  let shape: ShapeHandle =
    p.kind === "box"
      ? occt.makeBox(p.dx, p.dy, p.dz)
      : occt.makeCylinder(p.r, p.h);
  if (p.origin) {
    shape = occt.translate(shape, p.origin[0], p.origin[1], p.origin[2]);
  }
  return shape;
}

function occtMetrics(occt: OcctKernel, shape: ShapeHandle): Metrics {
  const volume = occt.getVolume(shape);
  const area = occt.getSurfaceArea(shape);
  const bb = occt.getBoundingBox(shape);
  const mesh = occt.tessellate(shape, { linearDeflection: 0.3 });
  const man = meshManifold(mesh.positions, mesh.indices, 1e-3);
  const solid = occt.isSolid(shape);
  return {
    volume,
    area,
    bboxMin: [bb.xmin, bb.ymin, bb.zmin],
    bboxMax: [bb.xmax, bb.ymax, bb.zmax],
    watertightBrep: Boolean(solid),
    meshTriangles: man.triangles,
    meshWatertight: man.watertight,
    meshBoundaryEdges: man.boundary,
    meshNonManifoldEdges: man.nonManifold,
  };
}

function occtTry(fn: () => Metrics): SideResult {
  try {
    const metrics = fn();
    if (!Number.isFinite(metrics.volume)) {
      return { kind: "failed", message: "non-finite OCCT volume" };
    }
    return { kind: "ok", metrics };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const low = msg.toLowerCase();
    if (low.includes("unsupported") || low.includes("not implemented")) {
      return { kind: "unsupported", message: msg };
    }
    return { kind: "failed", message: msg };
  }
}

function verticalOcctEdges(occt: OcctKernel, shape: ShapeHandle): ShapeHandle[] {
  const edges = occt.getSubShapes(shape, "edge");
  const vertical: ShapeHandle[] = [];
  for (const e of edges) {
    const bb = occt.getBoundingBox(e);
    const dx = Math.abs(bb.xmax - bb.xmin);
    const dy = Math.abs(bb.ymax - bb.ymin);
    const dz = Math.abs(bb.zmax - bb.zmin);
    if (dz > dx * 4 && dz > dy * 4) vertical.push(e);
  }
  return vertical.length > 0 ? vertical : edges;
}

function rectWire(
  occt: OcctKernel,
  w: number,
  d: number,
  z: number,
): ShapeHandle {
  const pts: Array<{ x: number; y: number; z: number }> = [
    { x: 0, y: 0, z },
    { x: w, y: 0, z },
    { x: w, y: d, z },
    { x: 0, y: d, z },
  ];
  const edges = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length]!;
    return occt.makeLineEdge(a, b);
  });
  return occt.makeWire(edges);
}

export async function runOcct(k: Kernels, s: Scenario): Promise<SideResult> {
  const occt = k.occt;
  switch (s.kind) {
    case "primitive":
      return occtTry(() => occtMetrics(occt, occtPrimitive(occt, s.shape)));
    case "boolean": {
      return occtTry(() => {
        const a = occtPrimitive(occt, s.a);
        const b = occtPrimitive(occt, s.b);
        const out =
          s.op === "union"
            ? occt.fuse(a, b)
            : s.op === "difference"
              ? occt.cut(a, b)
              : occt.common(a, b);
        return occtMetrics(occt, out);
      });
    }
    case "fillet":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const verts = verticalOcctEdges(occt, shape);
        const pick =
          s.selection === "three-corner"
            ? occt.getSubShapes(shape, "edge").slice(0, 3)
            : s.selection === "two-corner"
              ? occt.getSubShapes(shape, "edge").slice(0, 2)
              : verts.slice(0, 1);
        const out = occt.fillet(shape, pick, s.radius);
        return occtMetrics(occt, out);
      });
    case "chamfer":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const pick = verticalOcctEdges(occt, shape).slice(0, 1);
        const dist = s.distance2
          ? { distance1: s.distance, distance2: s.distance2 }
          : s.distance;
        const out = occt.chamfer(shape, pick, dist);
        return occtMetrics(occt, out);
      });
    case "variable-fillet":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const edge = verticalOcctEdges(occt, shape)[0]!;
        const out = occt.filletVariable
          ? occt.filletVariable(shape, edge, s.rStart, s.rEnd)
          : occt.fillet(shape, [edge], { start: s.rStart, end: s.rEnd });
        return occtMetrics(occt, out);
      });
    case "shell":
      return occtTry(() => {
        throw new Error("async");
      });
    case "thicken":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const offset = occt.offset(shape, s.distance, 1e-3, JoinType.Intersection);
        return occtMetrics(occt, offset);
      });
    case "draft":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const faces = occt.getSubShapes(shape, "face");
        const side = faces.find((f) => {
          const data = occt.surfaceData(f);
          return data.kind === "plane" && Math.abs(data.normal.z) < 0.2;
        }) ?? faces[0]!;
        const out = occt.draft(
          shape,
          side,
          (s.angleDeg * Math.PI) / 180,
          { x: 0, y: 0, z: 1 },
          { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } },
        );
        return occtMetrics(occt, out);
      });
    case "offset":
      return occtTry(() => {
        const shape = occtPrimitive(occt, s.shape);
        const out = occt.offset(shape, s.distance, 1e-3, JoinType.Intersection);
        return occtMetrics(occt, out);
      });
    case "loft":
      return occtTry(() => {
        const topW = s.w * (s.topScale ?? 1);
        const topD = s.d * (s.topScale ?? 1);
        const w1 = rectWire(occt, s.w, s.d, 0);
        const w2 = rectWire(occt, topW, topD, s.h);
        const out = occt.loft([w1, w2], true, !s.smooth);
        return occtMetrics(occt, out);
      });
    case "sweep":
      return occtTry(() => {
        const profile = rectWire(occt, s.w, s.d, 0);
        const spine = occt.makeWire([
          occt.makeLineEdge({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: s.length }),
        ]);
        const out = occt.sweep(profile, spine);
        return occtMetrics(occt, out);
      });
    case "pipe":
      return occtTry(() => {
        // Straight pipe ≡ cylinder (OCCT `pipe` of a circle wire is a shell).
        let out = occt.makeCylinder(s.radius, s.length);
        if (s.inner) {
          out = occt.cut(out, occt.makeCylinder(s.inner, s.length));
        }
        return occtMetrics(occt, out);
      });
    case "step-file":
      return occtTry(() => {
        const step = readFixture(s.file);
        const shape = occt.importStep(step);
        return occtMetrics(occt, shape);
      });
    default:
      return { kind: "failed", message: "unknown scenario" };
  }
}

export async function runOcctShell(
  occt: OcctKernel,
  s: Extract<Scenario, { kind: "shell" }>,
): Promise<SideResult> {
  try {
    const shape = occtPrimitive(occt, s.shape);
    const opts: { direction: "inward" | "outward"; faceIndices?: number[] } = {
      direction: s.direction,
    };
    if (s.openTop) {
      const faces = occt.getSubShapes(shape, "face");
      let topIndex = 0;
      faces.forEach((f, i) => {
        const data = occt.surfaceData(f);
        if (data.kind === "plane" && Math.abs(data.normal.z - 1) < 1e-6) {
          topIndex = i;
        }
      });
      opts.faceIndices = [topIndex];
    }
    const hollow = await shellSolid(occt, shape, s.thickness, opts);
    return { kind: "ok", metrics: occtMetrics(occt, hollow) };
  } catch (err) {
    return {
      kind: "failed",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function scenarioVolTol(s: Scenario): number | undefined {
  if (s.kind === "pipe") return s.volTol ?? PIPE_VOL_TOL;
  if (s.kind === "step-file") {
    if (s.expectVolume && s.volTol) {
      return s.volTol / Math.max(s.expectVolume, 1);
    }
  }
  return undefined;
}

export { PIPE_VOL_TOL };
