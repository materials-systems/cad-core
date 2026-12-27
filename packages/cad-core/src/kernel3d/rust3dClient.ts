/**
 * Lazy WASM client for `cad-kernel-3d` (`kernel3d_eval`, API_VERSION = 6).
 * 2D-only sessions never load this module's WASM.
 *
 * Tests inject `setRust3dEvalForTests` so dispatcher unit tests do not need
 * Node `fs` or wasm-pack's `fetch(import.meta.url)`.
 */
import { asRecord, asString, entityId, listOf } from "./json";
import {
  formatKernel3dError,
  parseKernel3dError,
  shouldFallbackToOcct,
  type Kernel3dError,
} from "./errors";

export type Rust3dRequest = { op: string; args: unknown };

export type Rust3dEvalFn = (req: Rust3dRequest) => unknown | Promise<unknown>;

export type Rust3dAttempt<T> =
  | { ok: true; value: T }
  | { ok: false; fallback: true; reason: string; error: Kernel3dError };

let evalOverride: Rust3dEvalFn | null = null;
let wasmPromise: Promise<Rust3dEvalFn> | null = null;

export function setRust3dEvalForTests(fn: Rust3dEvalFn | null): void {
  evalOverride = fn;
}

async function loadWasmEval(): Promise<Rust3dEvalFn> {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const mod = await import("./pkg/cad_kernel_3d.js");
      await mod.default();
      return (req: Rust3dRequest) => mod.kernel3d_eval(req);
    })().catch((err: unknown) => {
      wasmPromise = null;
      throw err;
    });
  }
  return wasmPromise;
}

async function evalFn(): Promise<Rust3dEvalFn> {
  if (evalOverride) return evalOverride;
  return loadWasmEval();
}

export async function tryRust3dEval(
  op: string,
  args: unknown,
): Promise<Rust3dAttempt<Record<string, unknown>>> {
  try {
    const fn = await evalFn();
    const raw = await fn({ op, args });
    return { ok: true, value: asRecord(raw) };
  } catch (err) {
    const parsed = parseKernel3dError(err);
    if (shouldFallbackToOcct(parsed)) {
      return {
        ok: false,
        fallback: true,
        reason: formatKernel3dError(parsed),
        error: parsed,
      };
    }
    // Mapping mistakes and missing ops should not strand the editor: fall
    // back to OCCT so experimental routing cannot drop a feature.
    if (
      parsed.code === "unknown" ||
      parsed.message.includes("invalid request")
    ) {
      return {
        ok: false,
        fallback: true,
        reason: formatKernel3dError(parsed),
        error: parsed,
      };
    }
    return {
      ok: false,
      fallback: true,
      reason: formatKernel3dError(parsed),
      error: parsed,
    };
  }
}

export function rustModelFromResponse(
  resp: Record<string, unknown>,
): unknown | null {
  return resp.model ?? null;
}

export function rustEdgeIds(model: unknown): string[] {
  try {
    const edges = listOf(asRecord(model).edges);
    return edges.map((e) => entityId(asRecord(e).stable_id));
  } catch {
    return [];
  }
}

export function rustFaceIds(model: unknown): string[] {
  try {
    const faces = listOf(asRecord(model).faces);
    return faces.map((f) => entityId(asRecord(f).stable_id));
  } catch {
    return [];
  }
}

export async function rustExportStep(
  model: unknown,
  name = "Solid",
): Promise<Rust3dAttempt<string>> {
  const resp = await tryRust3dEval("export_step", { model, name });
  if (!resp.ok) return resp;
  const step = asString(resp.value.step);
  if (!step) {
    return {
      ok: false,
      fallback: true,
      reason: "rust-3d export_step returned no STEP",
      error: {
        code: "unknown",
        message: "export_step returned no STEP",
        entities: [],
      },
    };
  }
  return { ok: true, value: step };
}

export async function rustImportStep(
  step: string,
): Promise<Rust3dAttempt<unknown>> {
  const resp = await tryRust3dEval("import_step", { step });
  if (!resp.ok) return resp;
  const model = rustModelFromResponse(resp.value);
  if (!model) {
    return {
      ok: false,
      fallback: true,
      reason: "rust-3d import_step returned no model",
      error: {
        code: "unknown",
        message: "import_step returned no model",
        entities: [],
      },
    };
  }
  return { ok: true, value: model };
}

let lastRustModels: Array<{ featureId: string; name: string; model: unknown }> =
  [];

export function setLastRustModels(
  models: Array<{ featureId: string; name: string; model: unknown }>,
): void {
  lastRustModels = [...models];
}

export function getLastRustModels(): Array<{
  featureId: string;
  name: string;
  model: unknown;
}> {
  return lastRustModels;
}

export async function exportLastRustStep(): Promise<string | null> {
  if (lastRustModels.length === 0) return null;
  const named = lastRustModels[lastRustModels.length - 1]!;
  const step = await rustExportStep(named.model, named.name);
  return step.ok ? step.value : null;
}
