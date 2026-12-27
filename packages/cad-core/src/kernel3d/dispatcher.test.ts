import { afterEach, describe, expect, it } from "vitest";
import { parseKernel3dError, shouldFallbackToOcct } from "./errors";
import {
  rustModelFromResponse,
  setRust3dEvalForTests,
  tryRust3dEval,
} from "./rust3dClient";
import {
  createRebuildKernelCtx,
  rustActive,
  rustBridgeToOcct,
  rustEvalModel,
} from "./dispatcher";

afterEach(() => {
  setRust3dEvalForTests(null);
});

function boxMesh() {
  return {
    positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0],
    indices: [0, 1, 2, 3, 4, 5],
    face_groups: [
      { tri_start: 0, tri_count: 1, face_id: "f:feat/ex/cap/bottom" },
      { tri_start: 1, tri_count: 1, face_id: "f:feat/ex/cap/top" },
    ],
    edge_polylines: [
      {
        positions: [0, 0, 0, 1, 0, 0],
        edge_id: "e:feat/ex/profile/e0",
      },
    ],
    vertices: [
      { position: [0, 0, 0], vertex_id: "v:feat/ex/profile/v0" },
    ],
  };
}

describe("rust-3d dispatcher", () => {
  it("does not route when backend is occt", () => {
    const ctx = createRebuildKernelCtx("occt");
    expect(rustActive(ctx)).toBe(false);
  });

  it("routes when backend is rust-3d", () => {
    const ctx = createRebuildKernelCtx("rust-3d");
    expect(rustActive(ctx)).toBe(true);
  });

  it("falls back on Unsupported", async () => {
    setRust3dEvalForTests(() => {
      throw { code: "unsupported", message: "corner blend", entities: ["e0"] };
    });
    const result = await tryRust3dEval("fillet", { feature_id: "f" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected fallback");
    expect(result.fallback).toBe(true);
    expect(result.reason).toMatch(/Unsupported/);
    expect(result.reason).toMatch(/corner blend/);
  });

  it("falls back on NotImplemented", async () => {
    setRust3dEvalForTests(() => {
      throw {
        code: "not_implemented",
        message: "loft is not implemented in this kernel version",
        entities: [],
      };
    });
    const result = await tryRust3dEval("loft", {});
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected fallback");
    expect(result.fallback).toBe(true);
    expect(result.reason).toMatch(/NotImplemented/);
  });

  it("records rust-3d success without OCCT bridge when eval returns a model", async () => {
    setRust3dEvalForTests((req) => {
      expect(req.op).toBe("extrude");
      return { model: { bodies: [{ kind: "solid" }] } };
    });
    const resp = await tryRust3dEval("extrude", { feature_id: "ex" });
    expect(resp.ok).toBe(true);
    if (!resp.ok) throw new Error("expected ok");
    expect(rustModelFromResponse(resp.value)).toEqual({
      bodies: [{ kind: "solid" }],
    });
  });

  it("rustEvalModel tessellates directly without a STEP round-trip", async () => {
    const ops: string[] = [];
    setRust3dEvalForTests((req) => {
      ops.push(req.op);
      if (req.op === "extrude") return { model: { ok: true } };
      if (req.op === "tessellate") return { mesh: boxMesh() };
      if (req.op === "export_step") {
        throw { code: "unsupported", message: "no step", entities: [] };
      }
      throw new Error(`unexpected ${req.op}`);
    });
    const ctx = createRebuildKernelCtx("rust-3d");
    const solid = await rustEvalModel(ctx, "ex", "extrude", {
      feature_id: "ex",
    });
    expect(solid).not.toBeNull();
    expect(solid?.engine).toBe("rust-3d");
    expect(solid?.bridgedToOcct).toBe(false);
    expect(solid?.shape).toBeUndefined();
    expect(solid?.mesh.faceKeys).toEqual([
      "f:feat/ex/cap/bottom",
      "f:feat/ex/cap/top",
    ]);
    expect(solid?.mesh.edgePolylines?.[0]?.edgeKey).toBe("e:feat/ex/profile/e0");
    expect(solid?.mesh.vertices?.[0]?.vertexKey).toBe("v:feat/ex/profile/v0");
    expect(ops).toEqual(["extrude", "tessellate"]);
    expect(ctx.bridgedToOcct).toBe(false);
    expect(ctx.fallbackReason).toBeNull();
    expect(ctx.rustModels.get("ex")).toEqual({ ok: true });
  });

  it("lazy STEP bridge runs only when rustBridgeToOcct is called", async () => {
    const ops: string[] = [];
    setRust3dEvalForTests((req) => {
      ops.push(req.op);
      if (req.op === "extrude") return { model: { ok: true } };
      if (req.op === "tessellate") return { mesh: boxMesh() };
      if (req.op === "export_step") {
        throw { code: "unsupported", message: "no step", entities: [] };
      }
      throw new Error(`unexpected ${req.op}`);
    });
    const ctx = createRebuildKernelCtx("rust-3d");
    const solid = await rustEvalModel(ctx, "ex", "extrude", {
      feature_id: "ex",
    });
    expect(solid).not.toBeNull();
    expect(ops).toEqual(["extrude", "tessellate"]);
    const shape = await rustBridgeToOcct(ctx, "ex");
    expect(shape).toBeNull();
    expect(ops).toEqual(["extrude", "tessellate", "export_step"]);
    expect(ctx.fallbackReason).toMatch(/Unsupported/);
  });

  it("does not call rust eval when backend is occt", async () => {
    let called = 0;
    setRust3dEvalForTests(() => {
      called += 1;
      throw new Error("rust should not run");
    });
    const ctx = createRebuildKernelCtx("occt");
    const solid = await rustEvalModel(ctx, "ex", "extrude", {});
    expect(solid).toBeNull();
    expect(called).toBe(0);
    expect(ctx.fallbackReason).toBeNull();
  });
});

describe("kernel error parsing", () => {
  it("treats unsupported and not_implemented as OCCT fallback", () => {
    expect(
      shouldFallbackToOcct(
        parseKernel3dError({ code: "unsupported", message: "x" }),
      ),
    ).toBe(true);
    expect(
      shouldFallbackToOcct(
        parseKernel3dError({ code: "not_implemented", message: "x" }),
      ),
    ).toBe(true);
    expect(
      shouldFallbackToOcct(
        parseKernel3dError({ code: "degenerate", message: "x" }),
      ),
    ).toBe(false);
  });
});
