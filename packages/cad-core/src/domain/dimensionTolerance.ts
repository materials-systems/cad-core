import type { DimensionTolerance } from "./types";

/** ISO 129-1 dimension figure height used in SVG / PDF (mm). */
export const DIM_TEXT_HEIGHT_MM = 3;

/** Stacked deviation / limit figures relative to the nominal height. */
export const DIM_TOLERANCE_TEXT_SCALE = 0.7;

/**
 * Hole/shaft class (ISO 286 style), e.g. `H7`, `g6`, `H7/g6`.
 * Letters + IT grade only — not a lookup of numeric deviations.
 */
export const FIT_DESIGNATION_RE =
  /^[A-Za-z]{1,2}\d{1,2}(\/[A-Za-z]{1,2}\d{1,2})?$/;

export type ToleranceIssue = {
  code: "not-finite" | "upper-below-lower" | "invalid-fit" | "negative-symmetric";
  field?: string;
  message: string;
};

/**
 * Extension point for a licensed ISO 286 (or similar) size/deviation table.
 * cad-core does not implement this: fundamental deviations and IT grades
 * must come from a source the distributor is allowed to use.
 */
export type ToleranceTableLookup = {
  designation: string;
  nominalMm: number;
};

export type ToleranceTableResult = {
  designation: string;
  upper: number;
  lower: number;
};

export interface ToleranceTableProvider {
  lookup(query: ToleranceTableLookup): ToleranceTableResult | null;
}

export type DimLabelStack = {
  prefix: string;
  upper: string;
  lower: string;
  suffix: string;
};

/** Pieces used by canvas / SVG. Single `line` when stacking is not needed. */
export type DimLabelPieces = {
  line: string;
  stack?: DimLabelStack;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asNumberLoose(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v.replace(/,/g, "."));
  return Number.NaN;
}

/** Drop `none` so omitted remains the on-disk default. */
export function normalizeDimensionTolerance(
  raw: unknown,
): DimensionTolerance | undefined {
  const t = readDimensionTolerance(raw);
  if (!t || t.kind === "none") return undefined;
  return t;
}

/**
 * Structural read of a stored / drafted tolerance. Invalid numbers stay
 * so drawing checks can report them; unknown kinds are ignored.
 */
export function readDimensionTolerance(raw: unknown): DimensionTolerance | undefined {
  if (raw == null) return undefined;
  if (!isRecord(raw)) return undefined;
  const kind = raw.kind;
  if (kind === "none" || kind == null || kind === "") {
    return { kind: "none" };
  }
  if (kind === "symmetric") {
    return { kind: "symmetric", value: asNumberLoose(raw.value) };
  }
  if (kind === "deviation") {
    return {
      kind: "deviation",
      upper: asNumberLoose(raw.upper),
      lower: asNumberLoose(raw.lower),
    };
  }
  if (kind === "limits") {
    return {
      kind: "limits",
      upper: asNumberLoose(raw.upper),
      lower: asNumberLoose(raw.lower),
    };
  }
  if (kind === "fit") {
    const designation = typeof raw.designation === "string" ? raw.designation : "";
    const upper =
      raw.upper === undefined || raw.upper === null
        ? undefined
        : asNumberLoose(raw.upper);
    const lower =
      raw.lower === undefined || raw.lower === null
        ? undefined
        : asNumberLoose(raw.lower);
    return { kind: "fit", designation, upper, lower };
  }
  return undefined;
}

export function isFitDesignation(label: string): boolean {
  return FIT_DESIGNATION_RE.test(label.trim());
}

export function toleranceIssues(
  raw: DimensionTolerance | undefined,
): ToleranceIssue[] {
  const t = raw && raw.kind === "none" ? undefined : raw;
  if (!t) return [];
  const issues: ToleranceIssue[] = [];
  const finite = (n: number, field: string) => {
    if (!Number.isFinite(n)) {
      issues.push({
        code: "not-finite",
        field,
        message: `Tolerance ${field} is not a finite number`,
      });
      return false;
    }
    return true;
  };
  const bounds = (upper: number, lower: number) => {
    const uOk = finite(upper, "upper");
    const lOk = finite(lower, "lower");
    if (uOk && lOk && lower > upper) {
      issues.push({
        code: "upper-below-lower",
        message: "Tolerance lower value is greater than upper",
      });
    }
  };

  switch (t.kind) {
    case "symmetric":
      if (finite(t.value, "value") && t.value < 0) {
        issues.push({
          code: "negative-symmetric",
          field: "value",
          message: "Symmetric tolerance must be ≥ 0",
        });
      }
      break;
    case "deviation":
    case "limits":
      bounds(t.upper, t.lower);
      break;
    case "fit": {
      if (!isFitDesignation(t.designation)) {
        issues.push({
          code: "invalid-fit",
          field: "designation",
          message: `Fit designation "${t.designation}" is not a hole/shaft class (e.g. H7, g6, H7/g6)`,
        });
      }
      const hasU = t.upper !== undefined;
      const hasL = t.lower !== undefined;
      if (hasU || hasL) {
        bounds(t.upper ?? Number.NaN, t.lower ?? Number.NaN);
      }
      break;
    }
    default:
      break;
  }
  return issues;
}

export function isValidTolerance(raw: DimensionTolerance | undefined): boolean {
  return toleranceIssues(raw).length === 0;
}

/** Trim trailing zeros; keep a leading minus only for negatives. */
export function formatTolNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  const rounded = Math.round(n * 1e6) / 1e6;
  if (rounded === 0) return "0";
  const sign = rounded < 0 ? "-" : "";
  const body = Math.abs(rounded)
    .toFixed(6)
    .replace(/\.?0+$/, "");
  return `${sign}${body}`;
}

export function formatSignedDeviation(n: number, ascii = false): string {
  if (!Number.isFinite(n)) return "";
  if (n > 0) return `+${formatTolNumber(n)}`;
  if (n < 0) {
    const mag = formatTolNumber(Math.abs(n));
    return ascii ? `-${mag}` : `\u2212${mag}`;
  }
  return "0";
}

function plusMinus(ascii: boolean): string {
  return ascii ? "%%p" : "\u00b1";
}

/**
 * Single-line display / fallback (no stacking). Used in tests and DXF
 * when MTEXT stacking is not applied.
 */
export function formatTolerancePlain(
  tolerance: DimensionTolerance | undefined,
  opts?: { ascii?: boolean; nominal?: string },
): string {
  const t = normalizeDimensionTolerance(tolerance);
  if (!t) return "";
  const ascii = opts?.ascii === true;
  const nom = opts?.nominal ?? "";
  switch (t.kind) {
    case "symmetric":
      return `${nom ? `${nom} ` : ""}${plusMinus(ascii)}${formatTolNumber(Math.abs(t.value))}`.trim();
    case "deviation":
      return `${nom ? `${nom} ` : ""}${formatSignedDeviation(t.upper, ascii)}/${formatSignedDeviation(t.lower, ascii)}`.trim();
    case "limits":
      return `${formatTolNumber(t.upper)} / ${formatTolNumber(t.lower)}`;
    case "fit": {
      const cls = t.designation.trim();
      const nums =
        t.upper !== undefined && t.lower !== undefined
          ? ` [${formatSignedDeviation(t.upper, ascii)}/${formatSignedDeviation(t.lower, ascii)}]`
          : "";
      return `${nom ? `${nom} ` : ""}${cls}${nums}`.trim();
    }
    default:
      return "";
  }
}

export function dimensionLabelPieces(
  nominal: string,
  tolerance: DimensionTolerance | undefined,
): DimLabelPieces {
  const t = normalizeDimensionTolerance(tolerance);
  if (!t) return { line: nominal };
  switch (t.kind) {
    case "symmetric":
      if (!Number.isFinite(t.value)) return { line: nominal };
      return {
        line: `${nominal} \u00b1${formatTolNumber(Math.abs(t.value))}`,
      };
    case "deviation":
      return {
        line: `${nominal} ${formatSignedDeviation(t.upper)}/${formatSignedDeviation(t.lower)}`,
        stack: {
          prefix: nominal ? `${nominal} ` : "",
          upper: formatSignedDeviation(t.upper),
          lower: formatSignedDeviation(t.lower),
          suffix: "",
        },
      };
    case "limits":
      return {
        line: `${formatTolNumber(t.upper)} / ${formatTolNumber(t.lower)}`,
        stack: {
          prefix: "",
          upper: formatTolNumber(t.upper),
          lower: formatTolNumber(t.lower),
          suffix: "",
        },
      };
    case "fit": {
      const cls = t.designation.trim();
      if (t.upper !== undefined && t.lower !== undefined) {
        const head = [nominal, cls].filter((s) => s.length > 0).join(" ");
        return {
          line: formatTolerancePlain(t, { nominal }),
          stack: {
            prefix: head ? `${head} [` : "[",
            upper: formatSignedDeviation(t.upper),
            lower: formatSignedDeviation(t.lower),
            suffix: "]",
          },
        };
      }
      return {
        line: [nominal, cls].filter((s) => s.length > 0).join(" "),
      };
    }
    default:
      return { line: nominal };
  }
}

function dxfNominal(shownText: string | undefined): string {
  const t = shownText?.trim();
  if (!t || t === "<>") return "<>";
  return t;
}

/**
 * DIMENSION group 1 override. Empty string keeps the legacy “no override”
 * behaviour when there is no tolerance.
 */
export function formatDimensionDxfText(
  shownText: string | undefined,
  tolerance: DimensionTolerance | undefined,
): string {
  const t = normalizeDimensionTolerance(tolerance);
  const shown = shownText?.trim() ?? "";
  if (!t) return shown;
  const nom = dxfNominal(shownText);
  switch (t.kind) {
    case "symmetric":
      return `${nom}%%p${formatTolNumber(Math.abs(t.value))}`;
    case "deviation":
      return `${nom}\\S${formatSignedDeviation(t.upper, true)}^${formatSignedDeviation(t.lower, true)};`;
    case "limits":
      return `\\S${formatTolNumber(t.upper)}^${formatTolNumber(t.lower)};`;
    case "fit": {
      const cls = t.designation.trim();
      if (t.upper !== undefined && t.lower !== undefined) {
        return `${nom} ${cls} [${formatSignedDeviation(t.upper, true)}/${formatSignedDeviation(t.lower, true)}]`;
      }
      return `${nom} ${cls}`.trim();
    }
    default:
      return shown;
  }
}

function parseNumberToken(raw: string): number | null {
  const s = raw
    .trim()
    .replace(/[−–—]/g, "-")
    .replace(/,/g, ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function looksSigned(raw: string): boolean {
  return /^[+\-±\u2212]/.test(raw.trim());
}

function stripNominal(prefix: string): string | undefined {
  const t = prefix.replace(/[Øø]/g, "").trim();
  if (!t || t === "<>") return undefined;
  return t;
}

function unescapeDxfDimCodes(s: string): string {
  return s
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "\u00b1")
    .replace(/%%u/gi, "")
    .replace(/%%o/gi, "");
}

export type ParsedDimensionText = {
  shownText?: string;
  tolerance?: DimensionTolerance;
};

/**
 * If a DXF dimension override contains a recognisable ± / stacked / fit
 * tolerance, split it into `shownText` + structured `tolerance`. Otherwise
 * return the original override as `shownText` (legacy behaviour).
 */
export function parseToleranceFromDimensionText(
  raw: string | undefined,
): ParsedDimensionText {
  if (raw == null) return {};
  const original = raw.trim();
  if (!original) return {};
  const text = unescapeDxfDimCodes(original).trim();
  if (!text || text === "<>") return {};

  const stackMatch = text.match(/^(.*?)\\S([^\\^]+)\^([^;]*);(.*)$/i);
  if (stackMatch) {
    const prefix = (stackMatch[1] ?? "").trim();
    const upperStr = stackMatch[2] ?? "";
    const lowerStr = stackMatch[3] ?? "";
    const upper = parseNumberToken(upperStr);
    const lower = parseNumberToken(lowerStr);
    if (upper != null && lower != null) {
      const shownText = stripNominal(prefix.replace(/[[(]$/, "").trim());
      const signed = looksSigned(upperStr) || looksSigned(lowerStr);
      const tolerance: DimensionTolerance = signed
        ? { kind: "deviation", upper, lower }
        : { kind: "limits", upper, lower };
      return shownText ? { shownText, tolerance } : { tolerance };
    }
  }

  const pm = text.match(/^(.*?)(?:\u00b1|%%p)\s*([0-9]*\.?[0-9]+)\s*$/i);
  if (pm) {
    const value = parseNumberToken(pm[2] ?? "");
    if (value != null) {
      const shownText = stripNominal(pm[1] ?? "");
      const tolerance: DimensionTolerance = { kind: "symmetric", value };
      return shownText ? { shownText, tolerance } : { tolerance };
    }
  }

  const fit = text.match(
    /^(.*?)(?:^|\s)([A-Za-z]{1,2}\d{1,2}(?:\/[A-Za-z]{1,2}\d{1,2})?)(?:\s*[[(]\s*([+\-\u00b1\u2212]?\d+(?:[.,]\d+)?)\s*[,/]\s*([+\-\u00b1\u2212]?\d+(?:[.,]\d+)?)\s*[)\]])?\s*$/,
  );
  if (fit && isFitDesignation(fit[2] ?? "")) {
    const designation = fit[2]!;
    const shownText = stripNominal(fit[1] ?? "");
    const u = fit[3] != null ? parseNumberToken(fit[3]) : undefined;
    const l = fit[4] != null ? parseNumberToken(fit[4]) : undefined;
    const tolerance: DimensionTolerance =
      u != null && l != null
        ? { kind: "fit", designation, upper: u, lower: l }
        : { kind: "fit", designation };
    return shownText ? { shownText, tolerance } : { tolerance };
  }

  return { shownText: original };
}
