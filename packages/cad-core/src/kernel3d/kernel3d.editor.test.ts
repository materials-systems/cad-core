// @vitest-environment node
/**
 * Editor dispatcher against the committed cad-kernel-3d WASM (API_VERSION = 8).
 * Excluded from `tsc` (`tsconfig.json`) — Node `fs`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import init, { kernel3d_eval, kernel3d_version } from "./pkg/cad_kernel_3d.js";
import { asRecord } from "./json";
import {
  rustFaceInfo,
  rustTessellateModel,
  setRust3dEvalForTests,
  tryRust3dEval,
} from "./rust3dClient";
import { createRebuildKernelCtx, rustEvalModel } from "./dispatcher";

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

describe("editor rust-3d routing (WASM API 8)", () => {
  it("WASM reports api version 8", () => {
    const v = asRecord(kernel3d_version());
    expect(v.api).toBe(8);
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

  it("tessellates a box with face/edge/vertex provenance (no STEP)", async () => {
    setRust3dEvalForTests((req) => kernel3d_eval(req));
    const ctx = createRebuildKernelCtx("rust-3d");
    const solid = await rustEvalModel(ctx, "ex-tess", "extrude", boxArgs("ex-tess"));
    expect(solid).not.toBeNull();
    expect(solid?.bridgedToOcct).toBe(false);
    expect(solid?.shape).toBeUndefined();
    expect(ctx.bridgedToOcct).toBe(false);
    expect(solid?.mesh.faceKeys?.some((k) => k.includes("f:feat/ex-tess/"))).toBe(
      true,
    );
    expect(solid?.mesh.edgePolylines?.length).toBeGreaterThan(0);
    expect(
      solid?.mesh.edgePolylines?.every((e) => e.edgeKey.startsWith("e:feat/")),
    ).toBe(true);
    expect(solid?.mesh.vertices?.length).toBeGreaterThan(0);
    expect(
      solid?.mesh.vertices?.every((v) => v.vertexKey.startsWith("v:feat/")),
    ).toBe(true);
    const mesh = await rustTessellateModel(solid!.model, {
      chord_tol_mm: 0.2,
      angle_tol_rad: 0.2,
    });
    expect(mesh?.indices.length).toBeGreaterThan(0);
    const top = solid!.mesh.faceKeys?.find((k) => k.includes("/cap/top"));
    expect(top).toBeTruthy();
    const info = await rustFaceInfo(solid!.model, top!);
    expect(info?.planar).toBe(true);
    expect(info?.frame).toBeTruthy();
  });
});
