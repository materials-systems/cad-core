/**
 * Multi-view drawing layout: ISO 5455 scales and first/third-angle placement.
 *
 * View arrangement (ISO 128 / ASME Y14.3 summaries; figure plates not copied):
 * - Third angle: top above front, right to the right of front.
 * - First angle: top below front, right to the left of front.
 * Shared axes keep corresponding features aligned. Isometric sits beside
 * the orthographic cluster and is not aligned.
 */

import type { RectMm } from "./sheetFrame";
import {
  inflateRect,
  innerDrawingArea,
  rectContains,
  unionRect,
  type ProjectionAngle,
  type SheetFormatId,
} from "./sheetFormats";
import type { SheetOrientation } from "./types";

export type DrawingViewKind =
  | "front"
  | "top"
  | "right"
  | "left"
  | "isometric";

export type ViewBoundsMm = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type IsoScale = {
  /** Canonical label, e.g. `1:2` or `2:1`. */
  label: string;
  /** Paper millimetres per model millimetre. */
  ratio: number;
};

/**
 * ISO 5455 preferred scales (enlargement then reduction).
 * https://en.wikipedia.org/wiki/Scale_(ratio)#Engineering_drawing_scales
 */
export const ISO_SCALES: readonly IsoScale[] = [
  { label: "50:1", ratio: 50 },
  { label: "20:1", ratio: 20 },
  { label: "10:1", ratio: 10 },
  { label: "5:1", ratio: 5 },
  { label: "2:1", ratio: 2 },
  { label: "1:1", ratio: 1 },
  { label: "1:2", ratio: 0.5 },
  { label: "1:2.5", ratio: 0.4 },
  { label: "1:5", ratio: 0.2 },
  { label: "1:10", ratio: 0.1 },
  { label: "1:20", ratio: 0.05 },
  { label: "1:25", ratio: 0.04 },
  { label: "1:50", ratio: 0.02 },
  { label: "1:100", ratio: 0.01 },
  { label: "1:200", ratio: 0.005 },
  { label: "1:500", ratio: 0.002 },
  { label: "1:1000", ratio: 0.001 },
];

export const DEFAULT_VIEW_GAP_MM = 20;
export const DEFAULT_ANNOTATION_PAD_MM = 12;
export const DEFAULT_VIEW_AREA_PAD_MM = 8;

export type LayoutViewInput = {
  kind: DrawingViewKind;
  bounds: ViewBoundsMm;
  /** Extra model-space AABB of dimensions / GD&T attached to this view. */
  annotationBounds?: ViewBoundsMm;
};

export type PlacedView = {
  kind: DrawingViewKind;
  bounds: ViewBoundsMm;
  scale: number;
  scaleLabel: string;
  /** Sheet position of model origin (0, 0). */
  originX: number;
  originY: number;
  /** Geometry AABB in sheet millimetres. */
  sheetRect: RectMm;
  /** Geometry plus annotation padding — used for overlap tests. */
  occupiedRect: RectMm;
};

export type SheetViewLayout = {
  scale: IsoScale;
  /** False when even the smallest ISO scale overflows the view area. */
  fits: boolean;
  projection: ProjectionAngle;
  views: PlacedView[];
  cluster: RectMm;
  viewArea: RectMm;
};

export type LayoutSheetViewsInput = {
  format: SheetFormatId;
  orientation?: SheetOrientation;
  projection?: ProjectionAngle;
  views: LayoutViewInput[];
  /** Forced scale label (`1:2`). `auto` (default) picks the largest ISO scale that fits. */
  scale?: string | "auto";
  /** Title-block height reserved along the bottom of the inner frame (mm). */
  titleBlockHeightMm: number;
  titleBlockWidthMm?: number;
  viewGapMm?: number;
  annotationPadMm?: number;
  viewAreaPadMm?: number;
};

export function parseScaleLabel(label: string): IsoScale | null {
  const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(label.trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!(a > 0) || !(b > 0)) return null;
  return { label: `${trimNum(a)}:${trimNum(b)}`, ratio: a / b };
}

function trimNum(n: number): string {
  const s = n.toFixed(4).replace(/\.?0+$/, "");
  return s.length ? s : "0";
}

export function isoScaleByLabel(label: string): IsoScale | null {
  const parsed = parseScaleLabel(label);
  if (!parsed) return null;
  const hit = ISO_SCALES.find(
    (s) => Math.abs(s.ratio - parsed.ratio) < 1e-12,
  );
  return hit ?? parsed;
}

export function boundsSize(b: ViewBoundsMm): { w: number; h: number } {
  return {
    w: Math.max(0, b.maxX - b.minX),
    h: Math.max(0, b.maxY - b.minY),
  };
}

export function boundsToRect(b: ViewBoundsMm): RectMm {
  return {
    x: b.minX,
    y: b.minY,
    w: Math.max(0, b.maxX - b.minX),
    h: Math.max(0, b.maxY - b.minY),
  };
}

export function unionBounds(
  a: ViewBoundsMm | null | undefined,
  b: ViewBoundsMm | null | undefined,
): ViewBoundsMm | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function mapViewPoint(
  placed: Pick<PlacedView, "originX" | "originY" | "scale">,
  u: number,
  v: number,
): { x: number; y: number } {
  return {
    x: placed.originX + u * placed.scale,
    y: placed.originY + v * placed.scale,
  };
}

function occupiedModelBounds(view: LayoutViewInput): ViewBoundsMm {
  return unionBounds(view.bounds, view.annotationBounds) ?? view.bounds;
}

function placeAt(
  view: LayoutViewInput,
  scale: IsoScale,
  originX: number,
  originY: number,
  annotationPadMm: number,
): PlacedView {
  const s = scale.ratio;
  const g = view.bounds;
  const sheetRect: RectMm = {
    x: originX + g.minX * s,
    y: originY + g.minY * s,
    w: Math.max(0, (g.maxX - g.minX) * s),
    h: Math.max(0, (g.maxY - g.minY) * s),
  };
  const occ = occupiedModelBounds(view);
  const occupiedFromAnno: RectMm = {
    x: originX + occ.minX * s,
    y: originY + occ.minY * s,
    w: Math.max(0, (occ.maxX - occ.minX) * s),
    h: Math.max(0, (occ.maxY - occ.minY) * s),
  };
  const occupiedRect = inflateRect(
    unionRect(sheetRect, occupiedFromAnno),
    annotationPadMm,
  );
  return {
    kind: view.kind,
    bounds: view.bounds,
    scale: s,
    scaleLabel: scale.label,
    originX,
    originY,
    sheetRect,
    occupiedRect,
  };
}

function byKind(
  views: LayoutViewInput[],
  kind: DrawingViewKind,
): LayoutViewInput | undefined {
  return views.find((v) => v.kind === kind);
}

function shiftPlaced(p: PlacedView, dx: number, dy: number): PlacedView {
  return {
    ...p,
    originX: p.originX + dx,
    originY: p.originY + dy,
    sheetRect: { ...p.sheetRect, x: p.sheetRect.x + dx, y: p.sheetRect.y + dy },
    occupiedRect: {
      ...p.occupiedRect,
      x: p.occupiedRect.x + dx,
      y: p.occupiedRect.y + dy,
    },
  };
}

/**
 * Place orthographic views in first/third-angle relation, then isometric
 * to the right of the cluster. Occupied rectangles (geometry + annotation
 * pad) are separated by `gap` so they never overlap.
 */
function placeRelative(
  views: LayoutViewInput[],
  scale: IsoScale,
  projection: ProjectionAngle,
  gap: number,
  annotationPadMm: number,
): PlacedView[] {
  const frontIn = byKind(views, "front");
  const topIn = byKind(views, "top");
  const rightIn = byKind(views, "right");
  const leftIn = byKind(views, "left");
  const isoIn = byKind(views, "isometric");
  const placed: PlacedView[] = [];

  const front = frontIn
    ? placeAt(frontIn, scale, 0, 0, annotationPadMm)
    : undefined;
  if (front) placed.push(front);

  if (front && topIn) {
    // Shared X: same originX. Separate occupied rects along Y.
    let top = placeAt(topIn, scale, front.originX, front.originY, annotationPadMm);
    let dy: number;
    if (projection === "first") {
      dy = front.occupiedRect.y - gap - top.occupiedRect.h - top.occupiedRect.y;
    } else {
      dy =
        front.occupiedRect.y +
        front.occupiedRect.h +
        gap -
        top.occupiedRect.y;
    }
    top = shiftPlaced(top, 0, dy);
    placed.push(top);
  } else if (topIn) {
    placed.push(placeAt(topIn, scale, 0, 0, annotationPadMm));
  }

  if (front && rightIn) {
    let right = placeAt(
      rightIn,
      scale,
      front.originX,
      front.originY,
      annotationPadMm,
    );
    let dx: number;
    if (projection === "first") {
      dx =
        front.occupiedRect.x - gap - right.occupiedRect.w - right.occupiedRect.x;
    } else {
      dx =
        front.occupiedRect.x +
        front.occupiedRect.w +
        gap -
        right.occupiedRect.x;
    }
    right = shiftPlaced(right, dx, 0);
    placed.push(right);
  } else if (rightIn) {
    placed.push(placeAt(rightIn, scale, 0, 0, annotationPadMm));
  }

  if (front && leftIn) {
    let left = placeAt(
      leftIn,
      scale,
      front.originX,
      front.originY,
      annotationPadMm,
    );
    let dx: number;
    if (projection === "first") {
      dx =
        front.occupiedRect.x +
        front.occupiedRect.w +
        gap -
        left.occupiedRect.x;
    } else {
      dx =
        front.occupiedRect.x - gap - left.occupiedRect.w - left.occupiedRect.x;
    }
    left = shiftPlaced(left, dx, 0);
    placed.push(left);
  } else if (leftIn && !front) {
    placed.push(placeAt(leftIn, scale, 0, 0, annotationPadMm));
  }

  const ortho = placed.filter((p) => p.kind !== "isometric");
  if (isoIn) {
    const cluster = ortho.length
      ? ortho.map((p) => p.occupiedRect).reduce((a, b) => unionRect(a, b))
      : { x: 0, y: 0, w: 0, h: 0 };
    let iso = placeAt(isoIn, scale, 0, 0, annotationPadMm);
    const dx = cluster.x + cluster.w + gap - iso.occupiedRect.x;
    const dy =
      cluster.y +
      Math.max(0, cluster.h - iso.occupiedRect.h) -
      iso.occupiedRect.y;
    iso = shiftPlaced(iso, dx, dy);
    placed.push(iso);
  }

  const leftover = views.filter(
    (v) => !placed.some((p) => p.kind === v.kind),
  );
  const clusterNow = placed.length
    ? placed.map((p) => p.occupiedRect).reduce((a, b) => unionRect(a, b))
    : { x: 0, y: 0, w: 0, h: 0 };
  let cursorX = clusterNow.x + clusterNow.w + (placed.length ? gap : 0);
  for (const v of leftover) {
    let p = placeAt(v, scale, 0, 0, annotationPadMm);
    p = shiftPlaced(p, cursorX - p.occupiedRect.x, -p.occupiedRect.y);
    placed.push(p);
    cursorX = p.occupiedRect.x + p.occupiedRect.w + gap;
  }

  return placed;
}

function translatePlaced(views: PlacedView[], dx: number, dy: number): PlacedView[] {
  return views.map((v) => shiftPlaced(v, dx, dy));
}

export function drawingViewArea(
  format: SheetFormatId,
  orientation: SheetOrientation,
  titleBlockHeightMm: number,
  viewAreaPadMm = DEFAULT_VIEW_AREA_PAD_MM,
): RectMm {
  const inner = innerDrawingArea(format, orientation);
  const bottomReserve = Math.max(0, titleBlockHeightMm);
  return {
    x: inner.x + viewAreaPadMm,
    y: inner.y + bottomReserve + viewAreaPadMm,
    w: Math.max(0, inner.w - viewAreaPadMm * 2),
    h: Math.max(0, inner.h - bottomReserve - viewAreaPadMm * 2),
  };
}

function clusterOf(views: PlacedView[]): RectMm {
  if (views.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  return views.map((v) => v.occupiedRect).reduce((a, b) => unionRect(a, b));
}

function layoutAtScale(
  input: LayoutSheetViewsInput,
  scale: IsoScale,
  viewArea: RectMm,
): { views: PlacedView[]; cluster: RectMm; fits: boolean } {
  const gap = input.viewGapMm ?? DEFAULT_VIEW_GAP_MM;
  const pad = input.annotationPadMm ?? DEFAULT_ANNOTATION_PAD_MM;
  const projection = input.projection === "first" ? "first" : "third";
  const raw = placeRelative(input.views, scale, projection, gap, pad);
  const cluster = clusterOf(raw);
  const dx = viewArea.x + (viewArea.w - cluster.w) / 2 - cluster.x;
  const dy = viewArea.y + (viewArea.h - cluster.h) / 2 - cluster.y;
  const views = translatePlaced(raw, dx, dy);
  const placedCluster = clusterOf(views);
  const fits =
    cluster.w <= viewArea.w + 1e-6 && cluster.h <= viewArea.h + 1e-6;
  return { views, cluster: placedCluster, fits };
}

/**
 * Pick an ISO scale and place views so occupied bounds do not overlap
 * and sit inside the drawing view area (inner frame minus title block).
 */
export function layoutSheetViews(input: LayoutSheetViewsInput): SheetViewLayout {
  const orientation = input.orientation ?? "portrait";
  const projection = input.projection === "first" ? "first" : "third";
  const viewArea = drawingViewArea(
    input.format,
    orientation,
    input.titleBlockHeightMm,
    input.viewAreaPadMm,
  );

  const forced =
    input.scale && input.scale !== "auto"
      ? isoScaleByLabel(input.scale)
      : null;

  const candidates: IsoScale[] = forced ? [forced] : [...ISO_SCALES];
  let chosen: {
    scale: IsoScale;
    views: PlacedView[];
    cluster: RectMm;
    fits: boolean;
  } | null = null;

  for (const scale of candidates) {
    const trial = layoutAtScale(input, scale, viewArea);
    if (forced) {
      chosen = { scale, ...trial };
      break;
    }
    if (trial.fits) {
      chosen = { scale, ...trial };
      break;
    }
    // Keep the smallest (last) as fallback if nothing fits.
    chosen = { scale, ...trial };
  }

  if (!chosen) {
    const scale = ISO_SCALES[ISO_SCALES.length - 1]!;
    const trial = layoutAtScale(input, scale, viewArea);
    chosen = { scale, ...trial };
  }

  return {
    scale: chosen.scale,
    fits: chosen.fits,
    projection,
    views: chosen.views,
    cluster: chosen.cluster,
    viewArea,
  };
}

export function placedViewsOverlap(views: PlacedView[]): boolean {
  for (let i = 0; i < views.length; i++) {
    for (let j = i + 1; j < views.length; j++) {
      const a = views[i]!.occupiedRect;
      const b = views[j]!.occupiedRect;
      if (
        a.x < b.x + b.w - 1e-6 &&
        a.x + a.w > b.x + 1e-6 &&
        a.y < b.y + b.h - 1e-6 &&
        a.y + a.h > b.y + 1e-6
      ) {
        return true;
      }
    }
  }
  return false;
}

export function placedViewsInsideArea(
  views: PlacedView[],
  area: RectMm,
): boolean {
  return views.every((v) => rectContains(area, v.occupiedRect));
}
