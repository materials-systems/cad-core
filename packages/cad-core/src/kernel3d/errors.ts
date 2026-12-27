import { asRecord, asString, listOf } from "./json";

export type Kernel3dErrorCode =
  | "invalid_input"
  | "unsupported"
  | "tolerance_conflict"
  | "non_manifold"
  | "self_intersecting"
  | "degenerate"
  | "boolean_failed"
  | "not_implemented"
  | "unknown";

export type Kernel3dError = {
  code: Kernel3dErrorCode;
  message: string;
  entities: string[];
};

const FALLBACK_CODES = new Set<string>(["unsupported", "not_implemented"]);

const KNOWN_CODES = new Set<string>([
  "invalid_input",
  "unsupported",
  "tolerance_conflict",
  "non_manifold",
  "self_intersecting",
  "degenerate",
  "boolean_failed",
  "not_implemented",
]);

function normalizeCode(raw: unknown): Kernel3dErrorCode {
  if (typeof raw === "string" && KNOWN_CODES.has(raw)) {
    return raw as Kernel3dErrorCode;
  }
  if (raw && typeof raw === "object") {
    const keys = Object.keys(raw as object);
    const snake = keys[0]?.replace(/([A-Z])/g, "_$1").toLowerCase();
    if (snake && KNOWN_CODES.has(snake)) return snake as Kernel3dErrorCode;
  }
  return "unknown";
}

export function parseKernel3dError(err: unknown): Kernel3dError {
  if (typeof err === "string") {
    return { code: "unknown", message: err, entities: [] };
  }
  try {
    const rec = asRecord(err);
    const code = normalizeCode(rec.code);
    const message =
      asString(rec.message) ||
      (err instanceof Error ? err.message : JSON.stringify(rec));
    const entities = listOf(rec.entities).map((e) => String(e));
    return { code, message, entities };
  } catch {
    if (err instanceof Error) {
      return { code: "unknown", message: err.message, entities: [] };
    }
    return { code: "unknown", message: String(err), entities: [] };
  }
}

/** Editor falls back to OCCT on these structured kernel errors only. */
export function shouldFallbackToOcct(err: Kernel3dError): boolean {
  return FALLBACK_CODES.has(err.code);
}

export function formatKernel3dError(err: Kernel3dError): string {
  const tag =
    err.code === "unsupported"
      ? "Unsupported"
      : err.code === "not_implemented"
        ? "NotImplemented"
        : err.code;
  return err.message ? `${tag}: ${err.message}` : tag;
}
