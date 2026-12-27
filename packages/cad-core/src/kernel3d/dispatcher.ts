/**
 * Route a 3D op to the Rust WASM kernel and tessellate the resulting B-rep
 * directly (no STEP → OCCT round-trip on supported rebuilds).
 *
 * Lazy STEP bridging runs only when an OCCT-only downstream op or OCCT
 * export needs a ShapeHandle.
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
  rustTessellateModel,
  tryRust3dEval,
} from "./rust3dClient";
import {
  DEFAULT_RUST_TESSELLATE_OPTIONS,
  type RustTessellateOptions,
} from "./tessellate";

export type RebuildKernelCtx = {
  backend: Kernel3dBackendId;
  rustModels: Map<string, unknown>;
  fallbackReason: string | null;
  /** Lazy OCCT handles produced by STEP bridge (OCCT-only ops / export). */
  occtShapes: Map<string, ShapeHandle>;
  /** True if this rebuild called the STEP → OCCT bridge. */
  bridgedToOcct: boolean;
  tessellateOptions: RustTessellateOptions;
};

export function createRebuildKernelCtx(
  backend: Kernel3dBackendId,
  tessellateOptions: RustTessellateOptions = DEFAULT_RUST_TESSELLATE_OPTIONS,
): RebuildKernelCtx {
  return {
    backend,
    rustModels: new Map(),
    fallbackReason: null,
    occtShapes: new Map(),
    bridgedToOcct: false,
    tessellateOptions,
  };
}

export type RustSolid = {
  mesh: MeshBuffers;
  /** Present only after a lazy STEP → OCCT bridge. */
  shape?: ShapeHandle;
  model: unknown;
  engine: "rust-3d";
  bridgedToOcct: boolean;
};

export function rustActive(ctx: RebuildKernelCtx): boolean {
  return shouldRouteToRust3d(ctx.backend);
}

function failFallback(ctx: RebuildKernelCtx, reason: string): null {
  ctx.fallbackReason = reason;
  return null;
}

async function tessellateDirect(
  ctx: RebuildKernelCtx,
  featureId: string,
  model: unknown,
): Promise<RustSolid | null> {
  const mesh = await rustTessellateModel(model, ctx.tessellateOptions);
  if (!mesh) {
    return failFallback(ctx, "rust-3d tessellate returned no mesh");
  }
  ctx.rustModels.set(featureId, model);
  ctx.fallbackReason = null;
  return {
    mesh,
    model,
    engine: "rust-3d",
    bridgedToOcct: false,
  };
}

/**
 * STEP-export a rust Model and import it into OCCT. Used only when an
 * OCCT-only downstream op (or OCCT export) needs a ShapeHandle.
 */
export async function rustBridgeToOcct(
  ctx: RebuildKernelCtx,
  featureId: string,
  model?: unknown,
): Promise<ShapeHandle | null> {
  const cached = ctx.occtShapes.get(featureId);
  if (cached) return cached;
  const src = model ?? ctx.rustModels.get(featureId);
  if (!src) return null;
  const step = await rustExportStep(src, featureId);
  if (!step.ok) {
    ctx.fallbackReason = step.reason;
    return null;
  }
  const occt = await importStepToMesh(step.value);
  if (!occt) {
    ctx.fallbackReason = "rust-3d STEP bridge to OCCT failed";
    return null;
  }
  ctx.occtShapes.set(featureId, occt.shape);
  ctx.bridgedToOcct = true;
  ctx.fallbackReason = null;
  return occt.shape;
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
  return tessellateDirect(ctx, featureId, model);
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
  return tessellateDirect(ctx, "imported", imported.value);
}
