import {
  dimensionLabelPieces,
  type DimLabelPieces,
} from "./dimensionTolerance";
import type {
  CadEntity,
  DimensionEntity,
  DimensionTolerance,
  Vec2,
} from "./types";

/** DIN EN ISO 129-1 default offset from measured geometry (mm). */
export const DIM_OFFSET_MM = 10;

/** Screen-space dimension figure size used on the 2D canvas. */
export const DIM_CANVAS_FONT_PX = 11;
export const DIM_CANVAS_FONT_FAMILY =
  "ui-monospace, SFMono-Regular, Menlo, monospace";

/** Spacing between stacked dimension lines that share geometry (mm). */
export const DIM_STACK_MM = 7;

function near(a: Vec2, b: Vec2, eps = 0.5): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

function sameMeasuredSegment(
  a0: Vec2,
  a1: Vec2,
  b0: Vec2,
  b1: Vec2,
): boolean {
  return (
    (near(a0, b0) && near(a1, b1)) || (near(a0, b1) && near(a1, b0))
  );
}

/** True when two segments are collinear and their projections overlap. */
function collinearOverlap(
  a0: Vec2,
  a1: Vec2,
  b0: Vec2,
  b1: Vec2,
): boolean {
  const adx = a1.x - a0.x;
  const ady = a1.y - a0.y;
  const alen = Math.hypot(adx, ady);
  if (alen < 1e-9) return false;
  const ux = adx / alen;
  const uy = ady / alen;
  const nx = -uy;
  const ny = ux;
  // b endpoints near the infinite line through a
  const d0 = (b0.x - a0.x) * nx + (b0.y - a0.y) * ny;
  const d1 = (b1.x - a0.x) * nx + (b1.y - a0.y) * ny;
  if (Math.abs(d0) > 0.75 || Math.abs(d1) > 0.75) return false;
  // Parallel (same or opposite direction)
  const bdx = b1.x - b0.x;
  const bdy = b1.y - b0.y;
  const blen = Math.hypot(bdx, bdy);
  if (blen < 1e-9) return false;
  const cross = Math.abs(ux * (bdy / blen) - uy * (bdx / blen));
  if (cross > 0.08) return false;
  // Interval overlap along a’s axis
  const t = (p: Vec2) => (p.x - a0.x) * ux + (p.y - a0.y) * uy;
  const aMin = 0;
  const aMax = alen;
  const tb0 = t(b0);
  const tb1 = t(b1);
  const bMin = Math.min(tb0, tb1);
  const bMax = Math.max(tb0, tb1);
  return bMax >= aMin - 0.5 && bMin <= aMax + 0.5;
}

export function dimensionsSharingGeometry(
  entities: CadEntity[],
  from: Vec2,
  to: Vec2,
): DimensionEntity[] {
  return entities.filter((e): e is DimensionEntity => {
    if (e.type !== "dimension") return false;
    return (
      sameMeasuredSegment(from, to, e.from, e.to) ||
      collinearOverlap(from, to, e.from, e.to)
    );
  });
}

/**
 * Next offset for a new dimension so it stacks 7 mm past existing
 * dimensions on the same / overlapping measured geometry.
 */
export function nextDimensionOffset(
  entities: CadEntity[],
  from: Vec2,
  to: Vec2,
): number {
  const related = dimensionsSharingGeometry(entities, from, to);
  if (related.length === 0) return DIM_OFFSET_MM;

  const positives = related.map((d) => d.offset).filter((o) => o >= 0);
  const negatives = related.map((d) => d.offset).filter((o) => o < 0);

  if (positives.length >= negatives.length) {
    const max = positives.length
      ? Math.max(...positives)
      : DIM_OFFSET_MM - DIM_STACK_MM;
    return max + DIM_STACK_MM;
  }
  const min = Math.min(...negatives);
  return min - DIM_STACK_MM;
}

/**
 * Build dimension geometry: extension lines + dimension line endpoints.
 * Measured segment is from→to; dimension line is parallel, offset by `offset` mm
 * along the left-hand normal of (to-from).
 */
/** Measured length between dimension definition points (mm). */
export function dimensionMeasuredMm(from: Vec2, to: Vec2): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * Label drawn on the dimension. Explicit DXF/host text wins; `<>` or empty
 * means the measured length.
 */
export function dimensionShownLabel(
  from: Vec2,
  to: Vec2,
  shownText?: string,
): string {
  const t = shownText?.trim();
  if (t && t !== "<>") return t;
  return `${dimensionMeasuredMm(from, to).toFixed(2)} mm`;
}

/** Nominal plus optional ISO 129-1 tolerance figures for canvas / SVG / PDF. */
export function dimensionLabelForEntity(e: DimensionEntity): DimLabelPieces {
  return dimensionLabelPieces(
    dimensionShownLabel(e.from, e.to, e.shownText),
    e.tolerance,
  );
}

export function dimensionLabelForPoints(
  from: Vec2,
  to: Vec2,
  shownText?: string,
  tolerance?: DimensionTolerance,
): DimLabelPieces {
  return dimensionLabelPieces(
    dimensionShownLabel(from, to, shownText),
    tolerance,
  );
}

export function dimensionLayout(
  from: Vec2,
  to: Vec2,
  offsetMm: number,
  shownText?: string,
): {
  extA0: Vec2;
  extA1: Vec2;
  extB0: Vec2;
  extB1: Vec2;
  dimA: Vec2;
  dimB: Vec2;
  mid: Vec2;
  label: string;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
} {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // Left normal
  const nx = -uy;
  const ny = ux;
  const o = offsetMm;
  const gap = 1; // small gap from object (mm)
  const overshoot = 2;

  const extA0 = {
    x: from.x + nx * gap,
    y: from.y + ny * gap,
  };
  const extA1 = {
    x: from.x + nx * (o + overshoot),
    y: from.y + ny * (o + overshoot),
  };
  const extB0 = {
    x: to.x + nx * gap,
    y: to.y + ny * gap,
  };
  const extB1 = {
    x: to.x + nx * (o + overshoot),
    y: to.y + ny * (o + overshoot),
  };
  const dimA = { x: from.x + nx * o, y: from.y + ny * o };
  const dimB = { x: to.x + nx * o, y: to.y + ny * o };
  const mid = {
    x: (dimA.x + dimB.x) / 2,
    y: (dimA.y + dimB.y) / 2,
  };
  return {
    extA0,
    extA1,
    extB0,
    extB1,
    dimA,
    dimB,
    mid,
    label: dimensionShownLabel(from, to, shownText),
    ux,
    uy,
    nx,
    ny,
  };
}

/**
 * Filled arrow triangle: tip at `tip`, pointing along unit (dirX, dirY).
 * For DIN linear dims, tip sits on the extension line and dir points
 * outward (from inside the span against the witness line).
 */
export function arrowHead(
  tip: Vec2,
  dirX: number,
  dirY: number,
  sizeMm = 2.5,
): [Vec2, Vec2, Vec2] {
  const bx = -dirX;
  const by = -dirY;
  const px = -by;
  const py = bx;
  const back = {
    x: tip.x + bx * sizeMm,
    y: tip.y + by * sizeMm,
  };
  return [
    tip,
    { x: back.x + px * sizeMm * 0.35, y: back.y + py * sizeMm * 0.35 },
    { x: back.x - px * sizeMm * 0.35, y: back.y - py * sizeMm * 0.35 },
  ];
}

/**
 * Screen/world angle (radians) for dimension label, flipped so text stays upright.
 * Pass a direction along the dimension line in the same Y-up world as points.
 */
export function dimensionLabelAngle(ux: number, uy: number): number {
  let angle = Math.atan2(uy, ux);
  if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
    angle += Math.PI;
  }
  return angle;
}
