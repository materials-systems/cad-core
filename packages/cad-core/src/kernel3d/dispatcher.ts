/**
 * Route a 3D op to the Rust WASM kernel, then bridge the resulting B-rep
 * into an OCCT ShapeHandle via STEP so the rest of the editor (picking,
 * BREP cache, downstream OCCT ops, export) keeps working.
 *
 * Fallback: `Unsupported` / `NotImplemented` (and eval/mapping failures)
 * return `null` and set `ctx.fallbackReason` so rebuild can run OCCT and
 * record which backend actually handled the feature.
 */
import type { ShapeHandle } from "occt-wasm";
import { importStepToMesh, exportStepFromShape } from "../kernel/occtClient";
import type { MeshBuffers } from "../viewports/meshFromDocument";
import type { Kernel3dBackendId } from "./backend";
import { shouldRouteToRust3d } from "./backend";
import {
  rustExportStep,
  rustImportStep,
  rustModelFromResponse,
  tryRust3dEval,
} from "./rust3dClient";

export type RebuildKernelCtx = {
  backend: Kernel3dBackendId;
  rustModels: Map<string, unknown>;
  fallbackReason: string | null;
};

export function createRebuildKernelCtx(
  backend: Kernel3dBackendId,
): RebuildKernelCtx {
  return { backend, rustModels: new Map(), fallbackReason: null };
}

export type RustSolid = {
  mesh: MeshBuffers;
  shape: ShapeHandle;
  model: unknown;
  engine: "rust-3d";
};

export function rustActive(ctx: RebuildKernelCtx): boolean {
  return shouldRouteToRust3d(ctx.backend);
}

function failFallback(ctx: RebuildKernelCtx, reason: string): null {
  ctx.fallbackReason = reason;
  return null;
}

async function bridgeModelToOcct(
  ctx: RebuildKernelCtx,
  featureId: string,
  model: unknown,
): Promise<RustSolid | null> {
  const step = await rustExportStep(model, featureId);
  if (!step.ok) {
    return failFallback(ctx, step.reason);
  }
  const occt = await importStepToMesh(step.value);
  if (!occt) {
    return failFallback(ctx, "rust-3d STEP bridge to OCCT failed");
  }
  ctx.rustModels.set(featureId, model);
  ctx.fallbackReason = null;
  return {
    mesh: occt.mesh,
    shape: occt.shape,
    model,
    engine: "rust-3d",
  };
}

export async function rustEvalModel(
  ctx: RebuildKernelCtx,
  featureId: string,
  op: string,
  args: unknown,
): Promise<RustSolid | null> {
  if (!rustActive(ctx)) return null;
  const resp = await tryRust3dEval(op, args);
  if (!resp.ok) {
    return failFallback(ctx, resp.reason);
  }
  const model = rustModelFromResponse(resp.value);
  if (!model) {
    return failFallback(ctx, `rust-3d ${op} returned no model`);
  }
  return bridgeModelToOcct(ctx, featureId, model);
}

/** Prefer a live rust model; otherwise import the OCCT solid via STEP. */
export async function rustModelForShape(
  ctx: RebuildKernelCtx,
  featureId: string,
  shape: ShapeHandle | undefined,
): Promise<unknown | null> {
  const existing = ctx.rustModels.get(featureId);
  if (existing) return existing;
  if (!shape) return null;
  const step = await exportStepFromShape(shape);
  if (!step) return null;
  const imported = await rustImportStep(step);
  if (!imported.ok) return null;
  ctx.rustModels.set(featureId, imported.value);
  return imported.value;
}

export async function importStepPreferRust(
  ctx: RebuildKernelCtx,
  step: string,
): Promise<RustSolid | null> {
  if (!rustActive(ctx)) return null;
  const imported = await rustImportStep(step);
  if (!imported.ok) return failFallback(ctx, imported.reason);
  return bridgeModelToOcct(ctx, "imported", imported.value);
}
