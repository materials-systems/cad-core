import { entityBounds } from "../domain/bounds";
import { samplePill } from "../domain/ellipsePill";
import { sampleCatmullRom } from "../domain/spline";
import { samplePolylineVertices } from "../domain/bulge";
import { sampleArc } from "../domain/arcs";
import type { CadEntity, Vec2 } from "../domain/types";

/** Ray-cast point-in-polygon (even-odd). */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const intersect =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-15) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Axis-aligned ellipse test (rx, ry half-axes). */
export function pointInEllipse(
  p: Vec2,
  center: Vec2,
  rx: number,
  ry: number,
): boolean {
  if (rx < 1e-9 || ry < 1e-9) return false;
  const dx = (p.x - center.x) / rx;
  const dy = (p.y - center.y) / ry;
  return dx * dx + dy * dy <= 1;
}

/** Sample points used for region hit-tests. */
export function entitySamplePoints(e: CadEntity): Vec2[] {
  switch (e.type) {
    case "line":
      return [e.start, e.end, midpoint(e.start, e.end)];
    case "rect": {
      const x0 = e.origin.x;
      const y0 = e.origin.y;
      const x1 = x0 + e.width;
      const y1 = y0 + e.height;
      return [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
        { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
      ];
    }
    case "circle": {
      const pts: Vec2[] = [e.center];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        pts.push({
          x: e.center.x + Math.cos(a) * e.radius,
          y: e.center.y + Math.sin(a) * e.radius,
        });
      }
      return pts;
    }
    case "ellipse": {
      const pts: Vec2[] = [e.center];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        pts.push({
          x: e.center.x + Math.cos(a) * e.radiusX,
          y: e.center.y + Math.sin(a) * e.radiusY,
        });
      }
      return pts;
    }
    case "pill":
      return samplePill(e.origin, e.width, e.height, 12);
    case "dimension":
      return [e.from, e.to, midpoint(e.from, e.to)];
    case "gdtFrame":
    case "datumTag":
      return [e.origin];
    case "polyline":
      return samplePolylineVertices(e.vertices, e.closed, 16);
    case "arc":
      return sampleArc(
        e.center,
        e.radius,
        e.startAngle,
        e.endAngle,
        e.ccw,
        16,
      );
    case "text":
      return [e.origin];
    case "spline":
      return sampleCatmullRom(e.controlPoints, 12, !!e.closed);
  }
}

function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** True if any sample point lies inside the lasso polygon. */
export function entityHitsLasso(e: CadEntity, poly: Vec2[]): boolean {
  if (poly.length < 3) return false;
  const samples = entitySamplePoints(e);
  if (samples.some((p) => pointInPolygon(p, poly))) return true;
  // Also accept if entity AABB center is inside (thin entities)
  const b = entityBounds(e);
  return pointInPolygon(
    { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
    poly,
  );
}

/** Ellipse from drag corner `a` to `b` (bounding box of ellipse). */
export function ellipseFromCorners(
  a: Vec2,
  b: Vec2,
): { center: Vec2; rx: number; ry: number } {
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return {
    center,
    rx: Math.abs(b.x - a.x) / 2,
    ry: Math.abs(b.y - a.y) / 2,
  };
}

export function entityHitsEllipse(
  e: CadEntity,
  center: Vec2,
  rx: number,
  ry: number,
): boolean {
  if (rx < 1e-9 || ry < 1e-9) return false;
  const samples = entitySamplePoints(e);
  if (samples.some((p) => pointInEllipse(p, center, rx, ry))) return true;
  const b = entityBounds(e);
  return pointInEllipse(
    { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
    center,
    rx,
    ry,
  );
}

/**
 * Object select: closed profile entities select as a unit (same layer + nearby),
 * otherwise single entity. For v1 we treat rect/circle/closed polyline as the object.
 */
export function objectSelectIds(
  hitId: string,
  entities: Record<string, CadEntity>,
): string[] {
  const e = entities[hitId];
  if (!e) return [];
  if (
    e.type === "rect" ||
    e.type === "circle" ||
    e.type === "ellipse" ||
    e.type === "pill" ||
    (e.type === "polyline" && e.closed)
  ) {
    return [hitId];
  }
  return [hitId];
}
