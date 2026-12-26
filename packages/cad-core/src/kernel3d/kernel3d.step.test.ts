// @vitest-environment node
/**
 * Phase 4 STEP round-trips against OCCT: Rust→STEP→OCCT and OCCT→STEP→Rust.
 * Excluded from `tsc` (`tsconfig.json`) — Node `fs` + occt-wasm in Vitest.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OcctKernel } from "occt-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { exportNamedSolidsStep } from "../kernel/occtGeometry";
import init, { kernel3d_eval } from "./pkg/cad_kernel_3d.js";

const here = dirname(fileURLToPath(import.meta.url));

let occt: OcctKernel;

beforeAll(async () => {
  const wasm = readFileSync(join(here, "pkg/cad_kernel_3d_bg.wasm"));
  await init(wasm);
  occt = await OcctKernel.init();
}, 120_000);

function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries(value) as Record<string, unknown>;
  }
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }
  throw new Error(`expected object, got ${typeof value}`);
}

function evalOp(op: string, args: unknown): Record<string, unknown> {
  return asRecord(kernel3d_eval({ op, args }));
}

function frameXy() {
  return {
    origin: [0, 0, 0],
    x_dir: [1, 0, 0],
    y_dir: [0, 1, 0],
    z_dir: [0, 0, 1],
  };
}

function boxModel() {
  return evalOp("extrude", {
    feature_id: "extrude-1",
    profile: {
      frame: frameXy(),
      outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
    },
    extent: { kind: "blind", depth: 20, offset: 0 },
  }).model;
}

function cylinderModel() {
  return evalOp("extrude", {
    feature_id: "cyl",
    profile: null,
    curve_profile: {
      frame: frameXy(),
      outer: [
        {
          id: "c0",
          curve: { kind: "circle", center: [0, 0], radius: 10 },
          range: null,
        },
      ],
      holes: [],
    },
    chord_tol_mm: 0.1,
    extent: { kind: "blind", depth: 20, offset: 0 },
  }).model;
}

function boxWithHoleModel() {
  return evalOp("extrude", {
    feature_id: "box-hole",
    profile: null,
    curve_profile: {
      frame: frameXy(),
      outer: [
        {
          id: "e0",
          curve: { kind: "line", origin: [0, 0], direction: [1, 0] },
          range: [0, 60],
        },
        {
          id: "e1",
          curve: { kind: "line", origin: [60, 0], direction: [0, 1] },
          range: [0, 40],
        },
        {
          id: "e2",
          curve: { kind: "line", origin: [60, 40], direction: [-1, 0] },
          range: [0, 60],
        },
        {
          id: "e3",
          curve: { kind: "line", origin: [0, 40], direction: [0, -1] },
          range: [0, 40],
        },
      ],
      holes: [
        [
          {
            id: "h0",
            curve: { kind: "circle", center: [30, 20], radius: 5 },
            range: null,
          },
        ],
      ],
    },
    chord_tol_mm: 0.1,
    extent: { kind: "blind", depth: 20, offset: 0 },
  }).model;
}

function booleanCutModel() {
  const a = boxModel();
  const b = evalOp("extrude", {
    feature_id: "tool",
    profile: {
      frame: frameXy(),
      outer: { points: [[20, 10], [40, 10], [40, 30], [20, 30]] },
    },
    extent: { kind: "blind", depth: 20, offset: 0 },
  }).model;
  return evalOp("boolean", { op: "difference", a, b }).model;
}

function rustCheck(model: unknown) {
  return evalOp("geometry_check", { model });
}

function rustExport(model: unknown, name: string): string {
  return String(evalOp("export_step", { model, name }).step);
}

function rustImport(step: string) {
  return evalOp("import_step", { step });
}

function occtFaceCount(shape: unknown): number {
  return occt.subShapeCount(shape as never, "face");
}

function occtVolume(shape: unknown): number {
  return occt.getVolume(shape as never);
}

describe("cad-kernel-3d STEP ↔ OCCT", () => {
  it("Rust → STEP → Rust box keeps volume, faces, name", () => {
    const step = rustExport(boxModel(), "Box");
    const imported = rustImport(step);
    const chk = rustCheck(imported.model);
    expect(chk.watertight).toBe(true);
    expect(chk.volume).toBeCloseTo(48_000, 3);
    expect(chk.face_count).toBe(6);
    expect(step).toContain("Box");
  });

  it("Rust → STEP → OCCT box", () => {
    const step = rustExport(boxModel(), "Box");
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(48_000, 1);
    expect(occtFaceCount(shape)).toBe(6);
    expect(step).toContain("Box");
  });

  it("OCCT → STEP → Rust box", () => {
    const box = occt.makeBox(60, 40, 20);
    const step = exportNamedSolidsStep(occt, [{ name: "Box", shape: box }]);
    const imported = rustImport(step);
    const chk = rustCheck(imported.model);
    expect(chk.watertight).toBe(true);
    expect(chk.volume).toBeCloseTo(48_000, 1);
    expect(chk.face_count).toBe(6);
    const bodies = (imported.model as { bodies?: { name?: string }[] }).bodies;
    expect(bodies?.some((b) => b.name === "Box")).toBe(true);
  });

  it("Rust → STEP → OCCT box with Ø10 hole", () => {
    const exact = 48_000 - 500 * Math.PI;
    const step = rustExport(boxWithHoleModel(), "BoxHole");
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(exact, 1);
    expect(occtFaceCount(shape)).toBe(7);
  });

  it("OCCT → STEP → Rust box with Ø10 hole", () => {
    const box = occt.makeBox(60, 40, 20);
    const drill = occt.translate(occt.makeCylinder(5, 20), 30, 20, 0);
    const cut = occt.cut(box, drill);
    const exact = 48_000 - 500 * Math.PI;
    const step = exportNamedSolidsStep(occt, [{ name: "BoxHole", shape: cut }]);
    const imported = rustImport(step);
    const chk = rustCheck(imported.model);
    expect(chk.watertight).toBe(true);
    expect(chk.volume).toBeCloseTo(exact, 1);
    expect(chk.face_count).toBe(7);
  });

  it("Rust → STEP → OCCT cylinder", () => {
    const exact = Math.PI * 100 * 20;
    const step = rustExport(cylinderModel(), "Cylinder");
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(exact, 1);
    expect(occtFaceCount(shape)).toBe(3);
  });

  it("OCCT → STEP → Rust cylinder", () => {
    const cyl = occt.makeCylinder(10, 20);
    const exact = Math.PI * 100 * 20;
    const step = exportNamedSolidsStep(occt, [{ name: "Cylinder", shape: cyl }]);
    const imported = rustImport(step);
    const chk = rustCheck(imported.model);
    expect(chk.watertight).toBe(true);
    expect(chk.volume).toBeCloseTo(exact, 1);
    expect(chk.face_count).toBe(3);
  });

  it("Rust → STEP → OCCT boolean cut", () => {
    const exact = (60 * 40 - 20 * 20) * 20;
    const step = rustExport(booleanCutModel(), "BooleanCut");
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(exact, 1);
  });

  it("OCCT → STEP → Rust boolean cut", () => {
    const box = occt.makeBox(60, 40, 20);
    const tool = occt.translate(occt.makeBox(20, 20, 20), 20, 10, 0);
    const cut = occt.cut(box, tool);
    const exact = (60 * 40 - 20 * 20) * 20;
    const step = exportNamedSolidsStep(occt, [
      { name: "BooleanCut", shape: cut },
    ]);
    const imported = rustImport(step);
    const chk = rustCheck(imported.model);
    expect(chk.watertight).toBe(true);
    expect(chk.volume).toBeCloseTo(exact, 1);
  });

  function loftedBoxModel() {
    return evalOp("loft", {
      feature_id: "loft-1",
      smooth: false,
      cap: true,
      profiles: [
        {
          frame: frameXy(),
          outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
        },
        {
          frame: {
            origin: [0, 0, 20],
            x_dir: [1, 0, 0],
            y_dir: [0, 1, 0],
            z_dir: [0, 0, 1],
          },
          outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
        },
      ],
    }).model;
  }

  function sweptBoxModel() {
    return evalOp("sweep", {
      feature_id: "sweep-1",
      profile: {
        frame: frameXy(),
        outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
      },
      path: { kind: "line", origin: [0, 0, 0], direction: [0, 0, 20] },
      cap: true,
    }).model;
  }

  function pipeModel() {
    return evalOp("pipe", {
      feature_id: "pipe-1",
      path: { kind: "line", origin: [0, 0, 0], direction: [0, 0, 20] },
      radius: 10,
      cap: true,
    }).model;
  }

  it("Rust → STEP → OCCT lofted box matches extrude volume", () => {
    const step = rustExport(loftedBoxModel(), "LoftBox");
    expect(step).toMatch(/B_SPLINE/);
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(48_000, 1);
    expect(occtFaceCount(shape)).toBe(6);
  });

  it("Rust → STEP → OCCT sweep along a line matches extrude volume", () => {
    const step = rustExport(sweptBoxModel(), "SweepBox");
    const shape = occt.importStep(step);
    expect(occtVolume(shape)).toBeCloseTo(48_000, 1);
    expect(occtFaceCount(shape)).toBe(6);
  });

  it("Rust → STEP → OCCT pipe along a line is within 8% of π r² L", () => {
    const exact = Math.PI * 100 * 20;
    const step = rustExport(pipeModel(), "Pipe");
    expect(step).toMatch(/B_SPLINE/);
    const shape = occt.importStep(step);
    expect(Math.abs(occtVolume(shape) - exact) / exact).toBeLessThan(0.08);
  });
});
