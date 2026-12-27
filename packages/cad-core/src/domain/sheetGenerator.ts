/**
 * Deterministic 2D drawing-sheet generator.
 *
 * Composes ISO/ANSI sheet borders, a configurable title block (with
 * first/third-angle projection symbol), and a multi-view layout of
 * strokes + dimensions + GD&T into sheet-space primitives.
 */

import {
  arrowHead,
  dimensionLabelForEntity,
  dimensionLayout,
} from "./dimensionDraw";
import { DIM_TEXT_HEIGHT_MM } from "./dimensionTolerance";
import { gdtLayout } from "./gdt";
import type { RectMm } from "./sheetFrame";
import { ISO5457_GRID_LABEL_MM } from "./sheetFrame";
import {
  ANSI_FORMATS,
  ISO_A_FORMATS,
  formatSpec,
  innerDrawingArea,
  normalizeSheetSize,
  outerBorderRect,
  rectsOverlap,
  unionRect,
  zoneFieldCounts,
  zoneLetterIds,
  zoneNumberIds,
  type ProjectionAngle,
  type SheetFormatId,
} from "./sheetFormats";

export { ANSI_FORMATS, ISO_A_FORMATS, type SheetFormatId, type ProjectionAngle };
import {
  DEFAULT_ANNOTATION_PAD_MM,
  DEFAULT_VIEW_GAP_MM,
  layoutSheetViews,
  mapViewPoint,
  type DrawingViewKind,
  type IsoScale,
  type LayoutViewInput,
  type PlacedView,
  type SheetViewLayout,
  type ViewBoundsMm,
} from "./sheetLayout";
import { sheetExtentMm } from "./sheet";
import type {
  CadDocument,
  CadEntity,
  DatumTagEntity,
  DimensionEntity,
  DimensionTolerance,
  GdtFrameEntity,
  SheetOrientation,
  Vec2,
} from "./types";
import { DEFAULT_SHEET } from "./types";

export type SheetStrokeLayer =
  | "border"
  | "title-block"
  | "visible"
  | "hidden"
  | "center"
  | "dimension"
  | "gdt";

export const SHEET_LAYER_STROKE_MM: Record<SheetStrokeLayer, number> = {
  border: 0.7,
  "title-block": 0.35,
  visible: 0.5,
  hidden: 0.25,
  center: 0.25,
  dimension: 0.25,
  gdt: 0.25,
};

export const SHEET_LAYER_NAMES: Record<SheetStrokeLayer, string> = {
  border: "SHEET-BORDER",
  "title-block": "TITLE-BLOCK",
  visible: "VISIBLE",
  hidden: "HIDDEN",
  center: "CENTER",
  dimension: "DIMENSION",
  gdt: "GDT",
};

export type SheetLineStyle = "solid" | "dashed" | "center";

export type SheetPrimitive =
  | {
      kind: "line";
      layer: SheetStrokeLayer;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      strokeWidthMm?: number;
      lineStyle?: SheetLineStyle;
    }
  | {
      kind: "polyline";
      layer: SheetStrokeLayer;
      points: Vec2[];
      closed?: boolean;
      filled?: boolean;
      strokeWidthMm?: number;
      lineStyle?: SheetLineStyle;
    }
  | {
      kind: "circle";
      layer: SheetStrokeLayer;
      cx: number;
      cy: number;
      r: number;
      strokeWidthMm?: number;
      lineStyle?: SheetLineStyle;
    }
  | {
      kind: "text";
      layer: SheetStrokeLayer;
      x: number;
      y: number;
      text: string;
      heightMm: number;
      anchor?: "start" | "middle" | "end";
      baseline?: "middle" | "alphabetic" | "hanging";
      rotationDeg?: number;
      weight?: "normal" | "bold";
      fill?: string;
    };

export type SheetTitleMeta = {
  title: string;
  drawingNumber: string;
  revision: string;
  /** Filled by the generator after scale selection when omitted / `auto`. */
  scale: string;
  units: string;
  projection: ProjectionAngle;
  material: string;
  author: string;
  date: string;
  company?: string;
};

export type SheetViewStroke = {
  layer: Extract<SheetStrokeLayer, "visible" | "hidden" | "center">;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type SheetViewPolyline = {
  layer: Extract<SheetStrokeLayer, "visible" | "hidden" | "center">;
  points: Vec2[];
  closed?: boolean;
};

export type SheetDimensionInput = {
  from: Vec2;
  to: Vec2;
  offset: number;
  shownText?: string;
  tolerance?: DimensionTolerance;
};

export type SheetViewInput = {
  kind: DrawingViewKind;
  bounds?: ViewBoundsMm;
  strokes?: SheetViewStroke[];
  polylines?: SheetViewPolyline[];
  dimensions?: SheetDimensionInput[];
  gdt?: Array<GdtFrameEntity | DatumTagEntity>;
};

export type GenerateDrawingSheetInput = {
  format: SheetFormatId;
  orientation?: SheetOrientation;
  projection?: ProjectionAngle;
  zones?: boolean;
  title: SheetTitleMeta;
  views?: SheetViewInput[];
  scale?: string | "auto";
  viewGapMm?: number;
  annotationPadMm?: number;
};

export type TitleBlockCell = {
  key: keyof SheetTitleMeta | "projection";
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
};

export type TitleBlockLayout = {
  /** Sheet rectangle (origin bottom-left, +Y up). */
  rect: RectMm;
  width: number;
  height: number;
  /** Local cells: origin top-left of the block, +Y down. */
  cells: TitleBlockCell[];
};

export type DrawingSheet = {
  format: SheetFormatId;
  family: "iso" | "ansi";
  orientation: SheetOrientation;
  width: number;
  height: number;
  scale: IsoScale;
  projection: ProjectionAngle;
  inner: RectMm;
  outer: RectMm;
  titleBlock: TitleBlockLayout;
  layout: SheetViewLayout | null;
  primitives: SheetPrimitive[];
};

/** Generator title-block size (mm). Width matches ISO 7200 / A4 drawing space. */
export const GEN_TITLE_W_MM = 180;
export const GEN_TITLE_H_MM = 35;

const TITLE_LABEL_H = 1.6;
const TITLE_VALUE_H = 2.5;

export function generatorTitleBlockSize(): { w: number; h: number } {
  return { w: GEN_TITLE_W_MM, h: GEN_TITLE_H_MM };
}

/**
 * Non-overlapping title-block cells in local coords (top-left origin, +Y down).
 * Projection symbol occupies the top-right 24×21 mm cell.
 */
export function generatorTitleBlockCells(): TitleBlockCell[] {
  return [
    { key: "title", x: 0, y: 0, w: 156, h: 14, label: "Title" },
    { key: "projection", x: 156, y: 0, w: 24, h: 21, label: "Proj" },
    { key: "drawingNumber", x: 0, y: 14, w: 70, h: 7, label: "Drawing no." },
    { key: "revision", x: 70, y: 14, w: 22, h: 7, label: "Rev" },
    { key: "scale", x: 92, y: 14, w: 32, h: 7, label: "Scale" },
    { key: "units", x: 124, y: 14, w: 32, h: 7, label: "Units" },
    { key: "material", x: 0, y: 21, w: 70, h: 7, label: "Material" },
    { key: "author", x: 70, y: 21, w: 55, h: 7, label: "Author" },
    { key: "date", x: 125, y: 21, w: 55, h: 7, label: "Date" },
    { key: "company", x: 0, y: 28, w: 180, h: 7, label: "Owner" },
  ];
}

export function titleBlockCellsOverlap(cells: TitleBlockCell[]): boolean {
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i]!;
      const b = cells[j]!;
      if (rectsOverlap(a, b)) return true;
    }
  }
  return false;
}

export function titleBlockRectOnSheet(
  format: SheetFormatId,
  orientation: SheetOrientation,
): RectMm {
  const inner = innerDrawingArea(format, orientation);
  const { w, h } = generatorTitleBlockSize();
  return {
    x: inner.x + inner.w - w,
    y: inner.y,
    w,
    h,
  };
}

function approxTextWidthMm(text: string, heightMm: number): number {
  return text.length * heightMm * 0.55;
}

function fitText(text: string, maxW: number, heightMm: number): string {
  const t = text.trim();
  if (!t) return "";
  if (approxTextWidthMm(t, heightMm) <= maxW) return t;
  if (t.length <= 1) return t;
  let s = t;
  while (s.length > 1 && approxTextWidthMm(`${s}…`, heightMm) > maxW) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

/**
 * First/third-angle projection symbol (ISO 5456-2 / ISO 128 style).
 * Geometry is reconstructed from public descriptions; standard plates
 * are not copied. Local origin is the projection cell top-left (+Y down
 * in cell space — converted to sheet +Y up by the caller).
 */
export function projectionSymbolPrimitives(
  cellX: number,
  cellYTopDown: number,
  cellW: number,
  cellH: number,
  projection: ProjectionAngle,
  sheetBlockTopY: number,
): SheetPrimitive[] {
  // Convert cell-local (top-left, +Y down) to sheet (block bottom-left, +Y up)
  // sheetY = sheetBlockTopY - localY, where sheetBlockTopY is the top of the block.
  const toSheet = (lx: number, ly: number): Vec2 => ({
    x: cellX + lx,
    y: sheetBlockTopY - (cellYTopDown + ly),
  });

  const cx = cellW / 2;
  const cy = cellH / 2;
  const trapW = 8;
  const trapH = 7;
  const rOuter = 3.2;
  const rInner = 1.6;
  const gap = 1.6;
  const pairW = trapW + gap + rOuter * 2;
  const left = cx - pairW / 2;
  const trapLeft = projection === "third" ? left : left + rOuter * 2 + gap;
  const circCx = projection === "third"
    ? left + trapW + gap + rOuter
    : left + rOuter;
  const midY = cy;

  const topY = midY - trapH / 2;
  const botY = midY + trapH / 2;
  const topInset = 1.8;
  const p1 = toSheet(trapLeft + topInset, topY);
  const p2 = toSheet(trapLeft + trapW - topInset, topY);
  const p3 = toSheet(trapLeft + trapW, botY);
  const p4 = toSheet(trapLeft, botY);
  const c = toSheet(circCx, midY);

  const out: SheetPrimitive[] = [
    {
      kind: "polyline",
      layer: "title-block",
      points: [p1, p2, p3, p4],
      closed: true,
      strokeWidthMm: 0.25,
    },
    {
      kind: "circle",
      layer: "title-block",
      cx: c.x,
      cy: c.y,
      r: rOuter,
      strokeWidthMm: 0.25,
    },
    {
      kind: "circle",
      layer: "title-block",
      cx: c.x,
      cy: c.y,
      r: rInner,
      strokeWidthMm: 0.25,
    },
  ];
  return out;
}

function line(
  layer: SheetStrokeLayer,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidthMm: number,
  lineStyle: SheetLineStyle = "solid",
): SheetPrimitive {
  return { kind: "line", layer, x1, y1, x2, y2, strokeWidthMm, lineStyle };
}

function rectLines(
  r: RectMm,
  layer: SheetStrokeLayer,
  widthMm: number,
): SheetPrimitive[] {
  const x2 = r.x + r.w;
  const y2 = r.y + r.h;
  return [
    line(layer, r.x, r.y, x2, r.y, widthMm),
    line(layer, x2, r.y, x2, y2, widthMm),
    line(layer, x2, y2, r.x, y2, widthMm),
    line(layer, r.x, y2, r.x, r.y, widthMm),
  ];
}

function evenBounds(lengthMm: number, count: number): number[] {
  const n = Math.max(2, count);
  const step = lengthMm / n;
  const bounds: number[] = [0];
  for (let i = 1; i < n; i++) bounds.push(i * step);
  bounds.push(lengthMm);
  return bounds;
}

export function borderPrimitives(
  format: SheetFormatId,
  orientation: SheetOrientation,
  zones: boolean,
): SheetPrimitive[] {
  const spec = formatSpec(format);
  const { width, height } = sheetExtentMm(
    normalizeSheetSize(spec.id),
    orientation,
  );
  const outer = outerBorderRect(format, orientation);
  const inner = innerDrawingArea(format, orientation);
  const parts: SheetPrimitive[] = [
    ...rectLines(outer, "border", 0.5),
    ...rectLines(inner, "border", 0.7),
  ];
  if (!zones) return parts;

  const { numbers, letters } = zoneFieldCounts(width, height);
  const nIds = zoneNumberIds(numbers);
  const lIds = zoneLetterIds(letters);
  const xBounds = evenBounds(width, nIds.length);
  const yBounds = evenBounds(height, lIds.length);
  const tick = 0.25;

  for (let i = 1; i < xBounds.length - 1; i++) {
    const x = xBounds[i]!;
    parts.push(
      line("border", x, outer.y, x, inner.y, tick),
      line("border", x, inner.y + inner.h, x, outer.y + outer.h, tick),
    );
  }
  for (let i = 1; i < yBounds.length - 1; i++) {
    const y = yBounds[i]!;
    parts.push(
      line("border", outer.x, y, inner.x, y, tick),
      line("border", inner.x + inner.w, y, outer.x + outer.w, y, tick),
    );
  }

  const topY = (inner.y + inner.h + outer.y + outer.h) / 2;
  const botY = (outer.y + inner.y) / 2;
  const rightX = (inner.x + inner.w + outer.x + outer.w) / 2;
  const leftX = (outer.x + inner.x) / 2;
  for (let i = 0; i < nIds.length; i++) {
    const x = (xBounds[i]! + xBounds[i + 1]!) / 2;
    parts.push(
      {
        kind: "text",
        layer: "border",
        x,
        y: topY,
        text: nIds[i]!,
        heightMm: ISO5457_GRID_LABEL_MM,
        anchor: "middle",
        baseline: "middle",
      },
      {
        kind: "text",
        layer: "border",
        x,
        y: botY,
        text: nIds[i]!,
        heightMm: ISO5457_GRID_LABEL_MM,
        anchor: "middle",
        baseline: "middle",
      },
    );
  }
  // Letters A at the top of the sheet (highest Y).
  for (let i = 0; i < lIds.length; i++) {
    const bandIndexFromTop = i;
    const fromBottom = lIds.length - 1 - bandIndexFromTop;
    const y = (yBounds[fromBottom]! + yBounds[fromBottom + 1]!) / 2;
    parts.push(
      {
        kind: "text",
        layer: "border",
        x: rightX,
        y,
        text: lIds[i]!,
        heightMm: ISO5457_GRID_LABEL_MM,
        anchor: "middle",
        baseline: "middle",
      },
      {
        kind: "text",
        layer: "border",
        x: leftX,
        y,
        text: lIds[i]!,
        heightMm: ISO5457_GRID_LABEL_MM,
        anchor: "middle",
        baseline: "middle",
      },
    );
  }
  return parts;
}

function titleValue(
  meta: SheetTitleMeta,
  key: TitleBlockCell["key"],
): string {
  if (key === "projection") return "";
  if (key === "company") return meta.company ?? "";
  return meta[key] ?? "";
}

export function titleBlockPrimitives(
  layout: TitleBlockLayout,
  meta: SheetTitleMeta,
): SheetPrimitive[] {
  const r = layout.rect;
  const parts: SheetPrimitive[] = [
    ...rectLines(r, "title-block", 0.5),
  ];
  const blockTop = r.y + r.h;
  const pad = 0.6;

  for (const cell of layout.cells) {
    const x = r.x + cell.x;
    const topY = blockTop - cell.y;
    const botY = topY - cell.h;
    // Cell outline (skip outer duplicates of the block rect)
    parts.push(
      line("title-block", x, botY, x + cell.w, botY, 0.25),
      line("title-block", x, botY, x, topY, 0.25),
      line("title-block", x + cell.w, botY, x + cell.w, topY, 0.25),
      line("title-block", x, topY, x + cell.w, topY, 0.25),
    );
    if (cell.key === "projection") {
      parts.push(
        ...projectionSymbolPrimitives(
          x,
          cell.y,
          cell.w,
          cell.h,
          meta.projection,
          blockTop,
        ),
      );
      continue;
    }
    parts.push({
      kind: "text",
      layer: "title-block",
      x: x + pad,
      y: topY - 1.6,
      text: cell.label,
      heightMm: TITLE_LABEL_H,
      anchor: "start",
      fill: "#333",
    });
    const raw = titleValue(meta, cell.key);
    const maxW = cell.w - pad * 2;
    const valueH = cell.key === "title" ? 3.2 : TITLE_VALUE_H;
    const fitted = fitText(raw, maxW, valueH);
    if (fitted) {
      parts.push({
        kind: "text",
        layer: "title-block",
        x: x + pad,
        y: botY + 1.4,
        text: fitted,
        heightMm: valueH,
        anchor: "start",
        weight: cell.key === "title" ? "bold" : "normal",
      });
    }
  }
  return parts;
}

function strokesBounds(view: SheetViewInput): ViewBoundsMm | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of view.strokes ?? []) {
    expand(s.x1, s.y1);
    expand(s.x2, s.y2);
  }
  for (const p of view.polylines ?? []) {
    for (const v of p.points) expand(v.x, v.y);
  }
  if (view.bounds) {
    expand(view.bounds.minX, view.bounds.minY);
    expand(view.bounds.maxX, view.bounds.maxY);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function annotationBounds(view: SheetViewInput): ViewBoundsMm | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const d of view.dimensions ?? []) {
    const lay = dimensionLayout(d.from, d.to, d.offset, d.shownText);
    for (const p of [lay.extA0, lay.extA1, lay.extB0, lay.extB1, lay.dimA, lay.dimB, lay.mid]) {
      expand(p.x, p.y);
    }
  }
  for (const g of view.gdt ?? []) {
    const lay = gdtLayout(g);
    expand(lay.bounds.minX, lay.bounds.minY);
    expand(lay.bounds.maxX, lay.bounds.maxY);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function lineStyleForLayer(
  layer: SheetViewStroke["layer"],
): SheetLineStyle {
  if (layer === "hidden") return "dashed";
  if (layer === "center") return "center";
  return "solid";
}

function viewPrimitives(view: SheetViewInput, placed: PlacedView): SheetPrimitive[] {
  const map = (u: number, v: number) => mapViewPoint(placed, u, v);
  const parts: SheetPrimitive[] = [];
  const sw = (layer: SheetViewStroke["layer"]) => SHEET_LAYER_STROKE_MM[layer];

  for (const s of view.strokes ?? []) {
    const a = map(s.x1, s.y1);
    const b = map(s.x2, s.y2);
    parts.push(
      line(s.layer, a.x, a.y, b.x, b.y, sw(s.layer), lineStyleForLayer(s.layer)),
    );
  }
  for (const p of view.polylines ?? []) {
    parts.push({
      kind: "polyline",
      layer: p.layer,
      points: p.points.map((q) => map(q.x, q.y)),
      closed: p.closed,
      strokeWidthMm: sw(p.layer),
      lineStyle: lineStyleForLayer(p.layer),
    });
  }
  for (const d of view.dimensions ?? []) {
    const from = map(d.from.x, d.from.y);
    const to = map(d.to.x, d.to.y);
    const offset = d.offset * placed.scale;
    const lay = dimensionLayout(from, to, offset, d.shownText);
    const dimSw = SHEET_LAYER_STROKE_MM.dimension;
    parts.push(
      line("dimension", lay.extA0.x, lay.extA0.y, lay.extA1.x, lay.extA1.y, dimSw),
      line("dimension", lay.extB0.x, lay.extB0.y, lay.extB1.x, lay.extB1.y, dimSw),
      line("dimension", lay.dimA.x, lay.dimA.y, lay.dimB.x, lay.dimB.y, dimSw),
    );
    const [a1, a2, a3] = arrowHead(lay.dimA, -lay.ux, -lay.uy);
    const [b1, b2, b3] = arrowHead(lay.dimB, lay.ux, lay.uy);
    parts.push(
      {
        kind: "polyline",
        layer: "dimension",
        points: [a1, a2, a3],
        closed: true,
        filled: true,
        strokeWidthMm: dimSw,
      },
      {
        kind: "polyline",
        layer: "dimension",
        points: [b1, b2, b3],
        closed: true,
        filled: true,
        strokeWidthMm: dimSw,
      },
    );
    const dummy: DimensionEntity = {
      id: "dim",
      type: "dimension",
      layerId: "dimension",
      from: d.from,
      to: d.to,
      offset: d.offset,
      shownText: d.shownText,
      tolerance: d.tolerance,
    };
    const pieces = dimensionLabelForEntity(dummy);
    const label = pieces.stack
      ? `${pieces.stack.prefix}${pieces.stack.upper}/${pieces.stack.lower}${pieces.stack.suffix}`
      : pieces.line;
    const ang = (Math.atan2(lay.uy, lay.ux) * 180) / Math.PI;
    const rot = ang > 90 || ang < -90 ? ang + 180 : ang;
    parts.push({
      kind: "text",
      layer: "dimension",
      x: lay.mid.x,
      y: lay.mid.y,
      text: label,
      heightMm: DIM_TEXT_HEIGHT_MM,
      anchor: "middle",
      baseline: "middle",
      rotationDeg: rot,
    });
  }
  for (const g of view.gdt ?? []) {
    const origin = map(g.origin.x, g.origin.y);
    const mapped =
      g.type === "gdtFrame"
        ? { ...g, origin, heightMm: g.heightMm }
        : { ...g, origin, heightMm: g.heightMm };
    const lay = gdtLayout(mapped);
    for (const s of lay.segs) {
      parts.push(
        line("gdt", s.a.x, s.a.y, s.b.x, s.b.y, SHEET_LAYER_STROKE_MM.gdt),
      );
    }
    for (const poly of lay.polys) {
      parts.push({
        kind: "polyline",
        layer: "gdt",
        points: poly.points,
        closed: poly.closed,
        filled: poly.filled,
        strokeWidthMm: SHEET_LAYER_STROKE_MM.gdt,
      });
    }
    for (const glyph of lay.glyphs) {
      parts.push({
        kind: "text",
        layer: "gdt",
        x: glyph.at.x,
        y: glyph.at.y,
        text: glyph.text,
        heightMm: glyph.height,
        anchor: "middle",
        baseline: "middle",
        rotationDeg: glyph.rotationDeg,
      });
    }
  }
  return parts;
}

export function generateDrawingSheet(
  input: GenerateDrawingSheetInput,
): DrawingSheet {
  const orientation = input.orientation ?? "portrait";
  const projection = input.projection ?? input.title.projection ?? "third";
  const format = input.format;
  const spec = formatSpec(format);
  const { width, height } = sheetExtentMm(normalizeSheetSize(format), orientation);
  const inner = innerDrawingArea(format, orientation);
  const outer = outerBorderRect(format, orientation);
  const tbRect = titleBlockRectOnSheet(format, orientation);
  const cells = generatorTitleBlockCells();
  const titleLayout: TitleBlockLayout = {
    rect: tbRect,
    width: GEN_TITLE_W_MM,
    height: GEN_TITLE_H_MM,
    cells,
  };

  const viewInputs = input.views ?? [];
  const layoutViews: LayoutViewInput[] = [];
  for (const v of viewInputs) {
    const b = strokesBounds(v);
    if (!b) continue;
    layoutViews.push({
      kind: v.kind,
      bounds: b,
      annotationBounds: annotationBounds(v) ?? undefined,
    });
  }

  let layout: SheetViewLayout | null = null;
  const primitives: SheetPrimitive[] = [
    ...borderPrimitives(format, orientation, input.zones !== false),
  ];

  let scaleLabel = input.title.scale;
  if (layoutViews.length > 0) {
    layout = layoutSheetViews({
      format,
      orientation,
      projection,
      views: layoutViews,
      scale: input.scale ?? (scaleLabel && scaleLabel !== "auto" ? scaleLabel : "auto"),
      titleBlockHeightMm: GEN_TITLE_H_MM,
      titleBlockWidthMm: GEN_TITLE_W_MM,
      viewGapMm: input.viewGapMm ?? DEFAULT_VIEW_GAP_MM,
      annotationPadMm: input.annotationPadMm ?? DEFAULT_ANNOTATION_PAD_MM,
    });
    scaleLabel = layout.scale.label;
    const byKind = new Map(viewInputs.map((v) => [v.kind, v]));
    for (const placed of layout.views) {
      const src = byKind.get(placed.kind);
      if (!src) continue;
      primitives.push(...viewPrimitives(src, placed));
    }
  } else if (!scaleLabel || scaleLabel === "auto") {
    scaleLabel = "1:1";
  }

  const meta: SheetTitleMeta = {
    ...input.title,
    scale: scaleLabel,
    projection,
  };
  primitives.push(...titleBlockPrimitives(titleLayout, meta));

  return {
    format,
    family: spec.family,
    orientation,
    width,
    height,
    scale: layout?.scale ?? { label: scaleLabel, ratio: 1 },
    projection,
    inner,
    outer,
    titleBlock: titleLayout,
    layout,
    primitives,
  };
}

function entityStrokeLayer(e: CadEntity): SheetViewStroke["layer"] {
  if (e.lineStyle === "dashed") return "hidden";
  if (e.lineStyle === "center") return "center";
  return "visible";
}

/** Pack visible document entities into a single front view (model = entity coords). */
export function documentEntitiesToFrontView(doc: CadDocument): SheetViewInput {
  const strokes: SheetViewStroke[] = [];
  const polylines: SheetViewPolyline[] = [];
  const dimensions: SheetDimensionInput[] = [];
  const gdt: Array<GdtFrameEntity | DatumTagEntity> = [];
  const layerOf = (id: string) =>
    doc.layers.find((l) => l.id === id)?.visible !== false;

  for (const id of doc.entityOrder) {
    const e = doc.entities[id];
    if (!e || !layerOf(e.layerId)) continue;
    const layer = entityStrokeLayer(e);
    if (e.type === "line") {
      strokes.push({ layer, x1: e.start.x, y1: e.start.y, x2: e.end.x, y2: e.end.y });
    } else if (e.type === "rect") {
      const x2 = e.origin.x + e.width;
      const y2 = e.origin.y + e.height;
      polylines.push({
        layer,
        closed: true,
        points: [
          e.origin,
          { x: x2, y: e.origin.y },
          { x: x2, y: y2 },
          { x: e.origin.x, y: y2 },
        ],
      });
    } else if (e.type === "circle") {
      const n = 48;
      const pts: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push({
          x: e.center.x + Math.cos(a) * e.radius,
          y: e.center.y + Math.sin(a) * e.radius,
        });
      }
      polylines.push({ layer, points: pts, closed: true });
    } else if (e.type === "dimension") {
      dimensions.push({
        from: e.from,
        to: e.to,
        offset: e.offset,
        shownText: e.shownText,
        tolerance: e.tolerance,
      });
    } else if (e.type === "gdtFrame" || e.type === "datumTag") {
      gdt.push(e);
    }
  }
  return { kind: "front", strokes, polylines, dimensions, gdt };
}

export function titleMetaFromDocument(doc: CadDocument): SheetTitleMeta {
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const t = sheet.titleBlock;
  return {
    title: t.title || doc.name || "Untitled",
    drawingNumber: t.drawingNo || t.identificationNumber || "—",
    revision: t.revision || t.revisionIndex || "A",
    scale: t.scale || "auto",
    units: doc.unit || "mm",
    projection: sheet.projection === "first" ? "first" : "third",
    material: t.surface || t.material || "",
    author: t.bearb || t.creator || t.drawnBy || "",
    date: t.dateOfIssue || t.bearbDate || t.date || "",
    company: t.company || t.legalOwner || "",
  };
}

export function generateDrawingSheetFromDocument(
  doc: CadDocument,
  extra?: Partial<GenerateDrawingSheetInput> & { views?: SheetViewInput[] },
): DrawingSheet {
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const format = (sheet.size as SheetFormatId) ?? "A4";
  return generateDrawingSheet({
    format,
    orientation: sheet.orientation ?? "portrait",
    projection: extra?.projection ?? sheet.projection ?? "third",
    zones: extra?.zones ?? true,
    title: extra?.title ?? titleMetaFromDocument(doc),
    views: extra?.views ?? [documentEntitiesToFrontView(doc)],
    scale: extra?.scale,
    viewGapMm: extra?.viewGapMm,
    annotationPadMm: extra?.annotationPadMm,
  });
}

export function drawingSheetOccupiedRects(sheet: DrawingSheet): RectMm[] {
  const rects: RectMm[] = [sheet.titleBlock.rect];
  if (sheet.layout) {
    for (const v of sheet.layout.views) rects.push(v.occupiedRect);
  }
  return rects;
}

export function drawingSheetHasOverlaps(sheet: DrawingSheet): boolean {
  const rects = drawingSheetOccupiedRects(sheet);
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsOverlap(rects[i]!, rects[j]!)) return true;
    }
  }
  return false;
}

export function drawingSheetUnion(sheet: DrawingSheet): RectMm {
  const rects = drawingSheetOccupiedRects(sheet);
  return rects.reduce((a, b) => unionRect(a, b), sheet.inner);
}

export type { DrawingViewKind, IsoScale, PlacedView, ViewBoundsMm };
