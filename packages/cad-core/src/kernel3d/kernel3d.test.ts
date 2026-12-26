// @vitest-environment node
/**
 * Phase 2 3D kernel WASM: version, capabilities, and eval(extrude).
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

describe("cad-kernel-3d WASM (Phase 2)", () => {
  it("reports api version 2", () => {
    const v = asRecord(kernel3d_version());
    expect(v.api).toBe(2);
    expect(v.crate).toBe("0.1.0");
  });

  it("lists Phase 2 operations and omits fillets/STEP", () => {
    const caps = kernel3d_capabilities() as string[];
    for (const op of [
      "extrude",
      "revolve",
      "transform",
      "mirror",
      "linear_pattern",
      "circular_pattern",
      "boolean",
      "offset_face",
      "move_face",
      "move_edge",
      "face_frame",
      "tessellate",
      "mass_properties",
      "geometry_check",
      "serialize",
    ]) {
      expect(caps).toContain(op);
    }
    expect(caps.some((c) => c.includes("fillet") || c.includes("step"))).toBe(false);
  });

  it("extrudes a 60×40×20 box via kernel3d_eval", () => {
    const resp = asRecord(
      kernel3d_eval({
        op: "extrude",
        args: {
          feature_id: "extrude-1",
          profile: {
            frame: {
              origin: [0, 0, 0],
              x_dir: [1, 0, 0],
              y_dir: [0, 1, 0],
              z_dir: [0, 0, 1],
            },
            outer: { points: [[0, 0], [60, 0], [60, 40], [0, 40]] },
          },
          extent: { kind: "blind", depth: 20, offset: 0 },
        },
      }),
    );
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
});
