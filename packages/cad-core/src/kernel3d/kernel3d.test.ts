// @vitest-environment node
/**
 * Phase 4 3D kernel WASM: version, capabilities, eval(extrude), booleans,
 * imprint, split-body, cut, and STEP.
 * The editor still uses OCCT as the default 3D backend; this module is
 * not wired into modelling commands.
 *
 * Loads WASM bytes from disk because wasm-pack's default `fetch(import.meta.url)`
 * is not implemented in this Vitest/Node environment. Excluded from `tsc`
 * (`tsconfig.json`) so we can use Node `fs` without adding `@types/node`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import init, {
  kernel3d_capabilities,
  kernel3d_eval,
  kernel3d_version,
} from "./pkg/cad_kernel_3d.js";

const here = dirname(fileURLToPath(import.meta.url));

beforeAll(async () => {
  const wasm = readFileSync(join(here, "pkg/cad_kernel_3d_bg.wasm"));
  await init(wasm);
});

function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries(value) as Record<string, unknown>;
  }
  if (value && typeof value === "object") {
    return value as Record<string, unknown>;
  }
  throw new Error(`expected object, got ${typeof value}`);
}

function boxArgs(featureId: string, w: number, d: number, h: number) {
  return {
    feature_id: featureId,
    profile: {
      frame: {
        origin: [0, 0, 0],
        x_dir: [1, 0, 0],
        y_dir: [0, 1, 0],
        z_dir: [0, 0, 1],
      },
      outer: { points: [[0, 0], [w, 0], [w, d], [0, d]] },
    },
    extent: { kind: "blind", depth: h, offset: 0 },
  };
}

function extrudeBox() {
  return asRecord(kernel3d_eval({ op: "extrude", args: boxArgs("extrude-1", 60, 40, 20) }));
}

describe("cad-kernel-3d WASM (Phase 4)", () => {
  it("reports api version 4", () => {
    const v = asRecord(kernel3d_version());
    expect(v.api).toBe(4);
    expect(v.crate).toBe("0.1.0");
  });

  it("lists Phase 4 operations including STEP and omits fillets", () => {
    const caps = kernel3d_capabilities() as string[];
    for (const op of [
      "extrude",
      "revolve",
      "transform",
      "mirror",
      "linear_pattern",
      "circular_pattern",
      "boolean",
      "imprint",
      "split_body",
      "cut",
      "offset_face",
      "move_face",
      "move_edge",
      "face_frame",
      "tessellate",
      "mass_properties",
      "geometry_check",
      "serialize",
      "export_step",
      "import_step",
    ]) {
      expect(caps).toContain(op);
    }
    expect(caps.some((c) => c.includes("fillet"))).toBe(false);
  });

  it("extrudes a 60×40×20 box via kernel3d_eval", () => {
    const resp = extrudeBox();
    expect(resp.model).toBeTruthy();
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: resp.model },
      }),
    );
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 3);
    expect(check.face_count).toBe(6);
  });

  it("unions two overlapping boxes via kernel3d_eval", () => {
    const a = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("a", 60, 40, 20),
      }),
    );
    const b = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("b", 30, 30, 30),
      }),
    );
    const union = asRecord(
      kernel3d_eval({
        op: "boolean",
        args: {
          op: "union",
          a: a.model,
          b: b.model,
        },
      }),
    );
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: union.model },
      }),
    );
    expect(check.watertight).toBe(true);
    // 60×40×20 ∪ 30×30×30 overlapping from the origin: 48000 + 27000 − 18000
    expect(check.volume).toBeCloseTo(57_000, 3);
  });

  it("imprints a curve, splits a box, and cuts a half-volume", () => {
    const box = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: boxArgs("box", 60, 40, 20),
      }),
    );
    const imprinted = asRecord(
      kernel3d_eval({
        op: "imprint",
        args: {
          target: box.model,
          curve: [
            [10, 0, 20],
            [50, 40, 20],
          ],
          feature_id: "imprint-1",
        },
      }),
    );
    const imprintCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: imprinted.model },
      }),
    );
    expect(imprintCheck.watertight).toBe(true);
    expect(imprintCheck.volume).toBeCloseTo(48_000, 3);

    const split = asRecord(
      kernel3d_eval({
        op: "split_body",
        args: {
          model: box.model,
          origin: [30, 0, 0],
          normal: [1, 0, 0],
          feature_id: "split-1",
        },
      }),
    );
    const splitCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: split.model },
      }),
    );
    expect(splitCheck.watertight).toBe(true);
    expect(splitCheck.volume).toBeCloseTo(48_000, 1);

    const cut = asRecord(
      kernel3d_eval({
        op: "cut",
        args: {
          model: box.model,
          origin: [30, 0, 0],
          normal: [1, 0, 0],
          keep_positive: true,
          feature_id: "cut-1",
        },
      }),
    );
    const cutCheck = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: cut.model },
      }),
    );
    expect(cutCheck.watertight).toBe(true);
    expect(cutCheck.volume).toBeCloseTo(24_000, 1);
  });

  it("round-trips a named box through export_step / import_step", () => {
    const resp = extrudeBox();
    const exported = asRecord(
      kernel3d_eval({
        op: "export_step",
        args: { model: resp.model, name: "BoxBody" },
      }),
    );
    const step = String(exported.step);
    expect(step).toContain("MANIFOLD_SOLID_BREP");
    expect(step).toContain("SI_UNIT(.MILLI.,.METRE.)");
    expect(step).toContain("BoxBody");
    const imported = asRecord(
      kernel3d_eval({
        op: "import_step",
        args: { step },
      }),
    );
    expect(imported.model).toBeTruthy();
    const check = asRecord(
      kernel3d_eval({
        op: "geometry_check",
        args: { model: imported.model },
      }),
    );
    expect(check.watertight).toBe(true);
    expect(check.volume).toBeCloseTo(48_000, 3);
    expect(check.face_count).toBe(6);
  });
});
