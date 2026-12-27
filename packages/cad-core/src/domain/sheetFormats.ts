/**
 * Standard drawing-sheet formats (ISO A-series and ANSI Y14.1) in millimetres.
 *
 * Sizes are public catalog values, not copied from ISO/ASME figure plates.
 * ISO 216: https://en.wikipedia.org/wiki/ISO_216
 * ANSI paper: https://en.wikipedia.org/wiki/Paper_size#ANSI_paper_sizes
 * ISO 5457 margins: https://isogram.design/guides/iso-5457-sheet-borders/
 */

import {
  ISO5457_GRID_FIELD_MM,
  ISO5457_GRID_LETTERS,
  ISO5457_LEFT_MARGIN_MM,
  ISO5457_OTHER_MARGIN_MM,
  iso5457GridFieldCount,
  type RectMm,
} from "./sheetFrame";
import {
  SHEET_SIZE_MM,
  type ProjectionAngle,
  type SheetOrientation,
  type SheetSize,
} from "./types";

export type { RectMm, ProjectionAngle };

export type SheetFamily = "iso" | "ansi";

/** Formats the sheet generator accepts (Letter/Legal map onto ANSI_A / legal). */
export type SheetFormatId =
  | "A0"
  | "A1"
  | "A2"
  | "A3"
  | "A4"
  | "ANSI_A"
  | "ANSI_B"
  | "ANSI_C"
  | "ANSI_D"
  | "Letter"
  | "Legal";

export const ISO_A_FORMATS: readonly SheetFormatId[] = [
  "A4",
  "A3",
  "A2",
  "A1",
  "A0",
];

export const ANSI_FORMATS: readonly SheetFormatId[] = [
  "ANSI_A",
  "ANSI_B",
  "ANSI_C",
  "ANSI_D",
];

export const SHEET_FORMAT_IDS: readonly SheetFormatId[] = [
  ...ISO_A_FORMATS,
  ...ANSI_FORMATS,
  "Letter",
  "Legal",
];

/** Outer border inset from the trimmed sheet edge (mm). */
export const OUTER_BORDER_INSET_MM = 5;

/** ANSI Y14.1 typical border margin, 0.5 in. */
export const ANSI_MARGIN_MM = 12.7;

/** Max zone letters/numbers the generator labels (A–H / 1–8). */
export const ZONE_LETTER_MAX = 8;
export const ZONE_NUMBER_MAX = 8;

export type SheetMarginsMm = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type SheetFormatSpec = {
  id: SheetFormatId;
  family: SheetFamily;
  /** Portrait millimetres. */
  width: number;
  height: number;
  innerMargins: SheetMarginsMm;
};

const ISO_INNER: SheetMarginsMm = {
  left: ISO5457_LEFT_MARGIN_MM,
  right: ISO5457_OTHER_MARGIN_MM,
  top: ISO5457_OTHER_MARGIN_MM,
  bottom: ISO5457_OTHER_MARGIN_MM,
};

const ANSI_INNER: SheetMarginsMm = {
  left: ANSI_MARGIN_MM,
  right: ANSI_MARGIN_MM,
  top: ANSI_MARGIN_MM,
  bottom: ANSI_MARGIN_MM,
};

export function sheetFamily(size: SheetSize | SheetFormatId): SheetFamily {
  if (
    size === "Letter" ||
    size === "Legal" ||
    size === "ANSI_A" ||
    size === "ANSI_B" ||
    size === "ANSI_C" ||
    size === "ANSI_D"
  ) {
    return "ansi";
  }
  return "iso";
}

export function isSheetFormatId(raw: unknown): raw is SheetFormatId {
  return (
    typeof raw === "string" &&
    (SHEET_FORMAT_IDS as readonly string[]).includes(raw)
  );
}

export function isSheetSize(raw: unknown): raw is SheetSize {
  return typeof raw === "string" && raw in SHEET_SIZE_MM;
}

/** Unknown / missing sizes fall back to A4 so old JSON keeps loading. */
export function normalizeSheetSize(raw: unknown): SheetSize {
  if (raw === "A" || raw === "ANSI A" || raw === "ansi-a") return "ANSI_A";
  if (raw === "B" || raw === "ANSI B" || raw === "ansi-b") return "ANSI_B";
  if (raw === "C" || raw === "ANSI C" || raw === "ansi-c") return "ANSI_C";
  if (raw === "D" || raw === "ANSI D" || raw === "ansi-d") return "ANSI_D";
  if (isSheetSize(raw)) return raw;
  return "A4";
}

export function normalizeProjectionAngle(raw: unknown): ProjectionAngle {
  return raw === "first" ? "first" : "third";
}

export function formatSpec(id: SheetFormatId): SheetFormatSpec {
  const size = normalizeSheetSize(id);
  const base = SHEET_SIZE_MM[size];
  const family = sheetFamily(size);
  return {
    id,
    family,
    width: base.width,
    height: base.height,
    innerMargins: family === "ansi" ? ANSI_INNER : ISO_INNER,
  };
}

function extent(
  id: SheetFormatId | SheetSize,
  orientation: SheetOrientation = "portrait",
): { width: number; height: number } {
  const spec = formatSpec(normalizeSheetSize(id) as SheetFormatId);
  if (orientation === "landscape") {
    return { width: spec.height, height: spec.width };
  }
  return { width: spec.width, height: spec.height };
}

export function innerDrawingArea(
  id: SheetFormatId | SheetSize,
  orientation: SheetOrientation = "portrait",
): RectMm {
  const { width, height } = extent(id, orientation);
  const m = formatSpec(normalizeSheetSize(id) as SheetFormatId).innerMargins;
  return {
    x: m.left,
    y: m.bottom,
    w: Math.max(0, width - m.left - m.right),
    h: Math.max(0, height - m.top - m.bottom),
  };
}

export function outerBorderRect(
  id: SheetFormatId | SheetSize,
  orientation: SheetOrientation = "portrait",
): RectMm {
  const { width, height } = extent(id, orientation);
  const inset = OUTER_BORDER_INSET_MM;
  return {
    x: inset,
    y: inset,
    w: Math.max(0, width - inset * 2),
    h: Math.max(0, height - inset * 2),
  };
}

/**
 * Zone counts along each edge. ISO uses the 50 mm rule (same as ISO 5457);
 * the generator then caps labels at A–H / 1–8 as requested.
 */
export function zoneFieldCounts(
  widthMm: number,
  heightMm: number,
): { numbers: number; letters: number } {
  const numbers = Math.min(
    ZONE_NUMBER_MAX,
    Math.max(2, iso5457GridFieldCount(widthMm)),
  );
  const letters = Math.min(
    ZONE_LETTER_MAX,
    Math.max(2, iso5457GridFieldCount(heightMm)),
  );
  return { numbers, letters };
}

export function zoneLetterIds(count: number): string[] {
  const n = Math.max(1, Math.min(ZONE_LETTER_MAX, count));
  return Array.from({ length: n }, (_, i) => ISO5457_GRID_LETTERS[i] ?? String(i + 1));
}

export function zoneNumberIds(count: number): string[] {
  const n = Math.max(1, Math.min(ZONE_NUMBER_MAX, count));
  return Array.from({ length: n }, (_, i) => String(i + 1));
}

export function inflateRect(r: RectMm, pad: number): RectMm {
  return {
    x: r.x - pad,
    y: r.y - pad,
    w: r.w + pad * 2,
    h: r.h + pad * 2,
  };
}

export function unionRect(a: RectMm, b: RectMm): RectMm {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w);
  const y2 = Math.max(a.y + a.h, b.y + b.h);
  return { x, y, w: x2 - x, h: y2 - y };
}

/** True when interiors overlap. Edge-adjacent rectangles do not overlap. */
export function rectsOverlap(a: RectMm, b: RectMm, eps = 1e-6): boolean {
  return (
    a.x < b.x + b.w - eps &&
    a.x + a.w > b.x + eps &&
    a.y < b.y + b.h - eps &&
    a.y + a.h > b.y + eps
  );
}

export function rectContains(
  outer: RectMm,
  inner: RectMm,
  eps = 1e-6,
): boolean {
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.w <= outer.x + outer.w + eps &&
    inner.y + inner.h <= outer.y + outer.h + eps
  );
}

export { ISO5457_GRID_FIELD_MM, ISO5457_GRID_LETTERS };
