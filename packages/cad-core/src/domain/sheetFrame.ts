import {
  SHEET_SIZE_MM,
  type SheetFrameStyle,
  type SheetOrientation,
  type SheetSize,
} from "./types";

export type { SheetFrameStyle };

function sheetExtent(
  size: SheetSize,
  orientation: SheetOrientation = "portrait",
): { width: number; height: number } {
  const base = SHEET_SIZE_MM[size];
  if (orientation === "landscape") {
    return { width: base.height, height: base.width };
  }
  return { width: base.width, height: base.height };
}

/**
 * ISO 5457 sheet-frame geometry (optional; default in the document is none).
 *
 * Size tables and layout numbers below are taken from publicly accessible
 * summaries, not from memory and not by copying ISO standard text. Source URL
 * is next to each value. Anything we could not source is a configurable
 * default marked unverified.
 */

export type SheetFrameMarginsMm = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type SheetFrameOptions = {
  /** Grid reference zones around the frame. Default true. */
  grid?: boolean;
  /** Corner trimming marks. Default false. */
  trimMarks?: boolean;
  /**
   * Override ISO 5457 margins (mm). Defaults: left 20, other edges 10.
   * Source: https://isogram.design/guides/iso-5457-sheet-borders/
   */
  marginsMm?: Partial<SheetFrameMarginsMm>;
};

export type RectMm = { x: number; y: number; w: number; h: number };

export type SheetFrameLineKind = "frame" | "centering" | "grid" | "trim";

export type SheetFrameLine = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  widthMm: number;
  kind: SheetFrameLineKind;
};

export type SheetFrameLabel = {
  text: string;
  x: number;
  y: number;
  /** sheet coords; text is centred on (x, y) */
};

export type GridBand = {
  /** Start along the axis (mm from sheet origin). */
  start: number;
  end: number;
  /** "A"…"Z" skipping I/O, or "1"…"n". */
  id: string;
};

export type SheetFrameGeometry = {
  sheet: { width: number; height: number };
  drawingArea: RectMm;
  margins: SheetFrameMarginsMm;
  lines: SheetFrameLine[];
  labels: SheetFrameLabel[];
  /** Number fields along the horizontal (long-or-short) axis, left → right. */
  numberBands: GridBand[];
  /** Letter fields along the vertical axis, top → bottom. */
  letterBands: GridBand[];
};

/** Left filing margin, mm. https://isogram.design/guides/iso-5457-sheet-borders/ */
export const ISO5457_LEFT_MARGIN_MM = 20;
/** Top / right / bottom margin, mm. https://isogram.design/guides/iso-5457-sheet-borders/ */
export const ISO5457_OTHER_MARGIN_MM = 10;
/**
 * Frame line width, mm.
 * https://mechpilot.agentflowbind.com/standards/iso-5457-sheet-sizes/
 */
export const ISO5457_FRAME_LINE_MM = 0.7;
/**
 * Grid line width, mm.
 * https://cadsetterout.com/drawing-standards/grid-reference-frame/
 */
export const ISO5457_GRID_LINE_MM = 0.35;
/**
 * Nominal grid field length, mm. Corner fields absorb the remainder.
 * https://cadsetterout.com/drawing-standards/grid-reference-frame/
 * https://isogram.design/guides/iso-5457-sheet-borders/
 */
export const ISO5457_GRID_FIELD_MM = 50;
/**
 * Centring-mark length, mm (straddles the frame at each edge midpoint).
 * https://isogram.design/guides/iso-5457-sheet-borders/
 */
export const ISO5457_CENTERING_MARK_MM = 10;
/**
 * Grid letters/numerals height, mm.
 * https://cadsetterout.com/drawing-standards/grid-reference-frame/
 */
export const ISO5457_GRID_LABEL_MM = 3.5;
/**
 * Offset from the drawing frame to the outer grid border, mm.
 * https://cadsetterout.com/drawing-standards/grid-reference-frame/
 */
export const ISO5457_GRID_OFFSET_MM = 5;
/**
 * Trimming-mark rectangle, mm. Arrangement on a trimmed sheet is unverified
 * (ISO figures not copied); we draw a 10×5 mm L at each trimmed corner.
 * https://mechpilot.agentflowbind.com/standards/iso-5457-sheet-sizes/
 */
export const ISO5457_TRIM_MARK_LONG_MM = 10;
export const ISO5457_TRIM_MARK_SHORT_MM = 5;

/** I and O omitted (confusion with 1 and 0). https://cadsetterout.com/drawing-standards/grid-reference-frame/ */
export const ISO5457_GRID_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export const DEFAULT_ISO5457_MARGINS: SheetFrameMarginsMm = {
  left: ISO5457_LEFT_MARGIN_MM,
  right: ISO5457_OTHER_MARGIN_MM,
  top: ISO5457_OTHER_MARGIN_MM,
  bottom: ISO5457_OTHER_MARGIN_MM,
};

export function normalizeSheetFrameStyle(raw: unknown): SheetFrameStyle {
  return raw === "iso5457" ? "iso5457" : "none";
}

export function iso5457Margins(
  override?: Partial<SheetFrameMarginsMm>,
): SheetFrameMarginsMm {
  return {
    left: override?.left ?? DEFAULT_ISO5457_MARGINS.left,
    right: override?.right ?? DEFAULT_ISO5457_MARGINS.right,
    top: override?.top ?? DEFAULT_ISO5457_MARGINS.top,
    bottom: override?.bottom ?? DEFAULT_ISO5457_MARGINS.bottom,
  };
}

/** Drawing-space rectangle in sheet coords (origin bottom-left, +Y up). */
export function iso5457DrawingArea(
  size: SheetSize,
  orientation: SheetOrientation = "portrait",
  margins?: Partial<SheetFrameMarginsMm>,
): RectMm {
  const { width, height } = sheetExtent(size, orientation);
  const m = iso5457Margins(margins);
  return {
    x: m.left,
    y: m.bottom,
    w: Math.max(0, width - m.left - m.right),
    h: Math.max(0, height - m.top - m.bottom),
  };
}

/**
 * Even field count from the 50 mm rule. Matches the published A-series table
 * (A4 4×6, A3 8×6, …) when the sheet is that size.
 * https://cadsetterout.com/drawing-standards/grid-reference-frame/
 *
 * For Letter/Legal (and odd orientations) the count is derived, not tabulated
 * — unverified against ISO 5457.
 */
export function iso5457GridFieldCount(lengthMm: number): number {
  const n = Math.max(2, Math.round(lengthMm / ISO5457_GRID_FIELD_MM));
  return n % 2 === 0 ? n : n + 1;
}

/** Field boundaries including 0 and `length`, centred on the sheet mid-line. */
export function iso5457GridBoundaries(
  lengthMm: number,
  fieldCount = iso5457GridFieldCount(lengthMm),
): number[] {
  const count = Math.max(2, fieldCount - (fieldCount % 2));
  const center = lengthMm / 2;
  const innerSteps = count / 2 - 1;
  const corner = center - innerSteps * ISO5457_GRID_FIELD_MM;
  const bounds: number[] = [0];
  let x = corner;
  bounds.push(x);
  for (let i = 0; i < innerSteps * 2; i++) {
    x += ISO5457_GRID_FIELD_MM;
    bounds.push(x);
  }
  bounds.push(lengthMm);
  return bounds;
}

export function iso5457GridBands(
  lengthMm: number,
  ids: string[],
): GridBand[] {
  const bounds = iso5457GridBoundaries(lengthMm, ids.length);
  const bands: GridBand[] = [];
  for (let i = 0; i < ids.length; i++) {
    const start = bounds[i]!;
    const end = bounds[i + 1]!;
    bands.push({ start, end, id: ids[i]! });
  }
  return bands;
}

function letterIds(count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) => ISO5457_GRID_LETTERS[i] ?? String(i + 1),
  );
}

function numberIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String(i + 1));
}

function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  widthMm: number,
  kind: SheetFrameLineKind,
): SheetFrameLine {
  return { x1, y1, x2, y2, widthMm, kind };
}

function rectLines(
  r: RectMm,
  widthMm: number,
  kind: SheetFrameLineKind,
): SheetFrameLine[] {
  const x1 = r.x;
  const y1 = r.y;
  const x2 = r.x + r.w;
  const y2 = r.y + r.h;
  return [
    line(x1, y1, x2, y1, widthMm, kind),
    line(x2, y1, x2, y2, widthMm, kind),
    line(x2, y2, x1, y2, widthMm, kind),
    line(x1, y2, x1, y1, widthMm, kind),
  ];
}

/**
 * Compute ISO 5457 frame geometry from the existing sheet size + orientation.
 * Returns null when the frame style is `none`.
 */
export function computeSheetFrame(
  size: SheetSize,
  orientation: SheetOrientation = "portrait",
  style: SheetFrameStyle = "none",
  opts: SheetFrameOptions = {},
): SheetFrameGeometry | null {
  if (style !== "iso5457") return null;

  const { width, height } = sheetExtent(size, orientation);
  const margins = iso5457Margins(opts.marginsMm);
  const drawingArea = iso5457DrawingArea(size, orientation, margins);
  const grid = opts.grid !== false;
  const trimMarks = opts.trimMarks === true;
  /** A4 labels only on top and right. https://mechpilot.agentflowbind.com/standards/iso-5457-sheet-sizes/ */
  const a4SparseLabels = size === "A4";

  const nCount = iso5457GridFieldCount(width);
  const lCount = iso5457GridFieldCount(height);
  const numberBands = iso5457GridBands(width, numberIds(nCount));
  // Letters run top → bottom (A at the top of the sheet). Assign ids from
  // the bottom up so A lands on the highest-y field, then list top-down.
  // https://cadsetterout.com/drawing-standards/grid-reference-frame/
  const lettersBottomUp = [...letterIds(lCount)].reverse();
  const letterBandsTopDown = iso5457GridBands(height, lettersBottomUp)
    .slice()
    .reverse();

  const lines: SheetFrameLine[] = [
    ...rectLines(drawingArea, ISO5457_FRAME_LINE_MM, "frame"),
  ];

  const cx = width / 2;
  const cy = height / 2;
  const half = ISO5457_CENTERING_MARK_MM / 2;
  const frameBottom = drawingArea.y;
  const frameTop = drawingArea.y + drawingArea.h;
  const frameLeft = drawingArea.x;
  const frameRight = drawingArea.x + drawingArea.w;
  lines.push(
    line(cx, frameBottom - half, cx, frameBottom + half, ISO5457_FRAME_LINE_MM, "centering"),
    line(cx, frameTop - half, cx, frameTop + half, ISO5457_FRAME_LINE_MM, "centering"),
    line(frameLeft - half, cy, frameLeft + half, cy, ISO5457_FRAME_LINE_MM, "centering"),
    line(frameRight - half, cy, frameRight + half, cy, ISO5457_FRAME_LINE_MM, "centering"),
  );

  const labels: SheetFrameLabel[] = [];
  if (grid) {
    const go = ISO5457_GRID_OFFSET_MM;
    const gridRect: RectMm = {
      x: drawingArea.x - go,
      y: drawingArea.y - go,
      w: drawingArea.w + go * 2,
      h: drawingArea.h + go * 2,
    };
    lines.push(...rectLines(gridRect, ISO5457_GRID_LINE_MM, "grid"));

    const xBounds = iso5457GridBoundaries(width, nCount);
    const yBounds = iso5457GridBoundaries(height, lCount);
    for (let i = 1; i < xBounds.length - 1; i++) {
      const x = xBounds[i]!;
      lines.push(
        line(x, drawingArea.y, x, drawingArea.y - go, ISO5457_GRID_LINE_MM, "grid"),
        line(x, frameTop, x, frameTop + go, ISO5457_GRID_LINE_MM, "grid"),
      );
    }
    for (let i = 1; i < yBounds.length - 1; i++) {
      const y = yBounds[i]!;
      lines.push(
        line(drawingArea.x, y, drawingArea.x - go, y, ISO5457_GRID_LINE_MM, "grid"),
        line(frameRight, y, frameRight + go, y, ISO5457_GRID_LINE_MM, "grid"),
      );
    }

    const topY = height - margins.top / 2;
    const bottomY = margins.bottom / 2;
    const rightX = width - margins.right / 2;
    const leftX = margins.left / 2;
    for (const band of numberBands) {
      const x = (band.start + band.end) / 2;
      labels.push({ text: band.id, x, y: topY });
      if (!a4SparseLabels) labels.push({ text: band.id, x, y: bottomY });
    }
    for (const band of letterBandsTopDown) {
      const y = (band.start + band.end) / 2;
      labels.push({ text: band.id, x: rightX, y });
      if (!a4SparseLabels) labels.push({ text: band.id, x: leftX, y });
    }
  }

  if (trimMarks) {
    const L = ISO5457_TRIM_MARK_LONG_MM;
    const S = ISO5457_TRIM_MARK_SHORT_MM;
    const w = ISO5457_FRAME_LINE_MM;
    lines.push(
      line(0, 0, L, 0, w, "trim"),
      line(0, 0, 0, S, w, "trim"),
      line(width, 0, width - L, 0, w, "trim"),
      line(width, 0, width, S, w, "trim"),
      line(0, height, L, height, w, "trim"),
      line(0, height, 0, height - S, w, "trim"),
      line(width, height, width - L, height, w, "trim"),
      line(width, height, width, height - S, w, "trim"),
    );
  }

  return {
    sheet: { width, height },
    drawingArea,
    margins,
    lines,
    labels,
    numberBands,
    letterBands: letterBandsTopDown,
  };
}
