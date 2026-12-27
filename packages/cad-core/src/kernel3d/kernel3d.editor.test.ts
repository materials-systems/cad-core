// @vitest-environment node
/**
 * Editor dispatcher against the committed cad-kernel-3d WASM (API_VERSION = 6).
 * Excluded from `tsc` (`tsconfig.json`) — Node `fs`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import init, { kernel3d_eval, kernel3d_version } from "./pkg/cad_kernel_3d.js";
import { asRecord } from "./json";
import {
  setRust3dEvalForTests,
  tryRust3dEval,
} from "./rust3dClient";

const here = dirname(fileURLToPath(import.meta.url));

beforeAll(async () => {
  const wasm = readFileSync(join(here, "pkg/cad_kernel_3d_bg.wasm"));
  await init(wasm);
});

afterEach(() => {
  setRust3dEvalForTests(null);
});

function boxArgs(featureId: string) {
  return {
    feature_id: featureId,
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
  };
}

describe("editor rust-3d routing (WASM API 6)", () => {
  it("WASM reports api version 6", () => {
    const v = asRecord(kernel3d_version());
    expect(v.api).toBe(6);
  });

  it("routes extrude through kernel3d_eval when rust-3d is selected", async () => {
    setRust3dEvalForTests((req) => kernel3d_eval(req));
    const result = await tryRust3dEval("extrude", boxArgs("ex-editor"));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected rust extrude");
    expect(result.value.model).toBeTruthy();
  });

  it("falls back cleanly when an op returns Unsupported", async () => {
    setRust3dEvalForTests((req) => {
      if (req.op === "fillet") {
        throw {
          code: "unsupported",
          message: "multi-edge corner blend",
          entities: [],
        };
      }
      return kernel3d_eval(req);
    });
    const result = await tryRust3dEval("fillet", {
      model: {},
      edge_ids: ["a", "b"],
      radius: 1,
      feature_id: "fil",
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected fallback");
    expect(result.fallback).toBe(true);
    expect(result.reason).toMatch(/Unsupported/);
  });
});
