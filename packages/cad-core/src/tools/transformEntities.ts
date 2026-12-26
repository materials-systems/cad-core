import type { CadEntity, Vec2 } from "../domain/types";

export function translateEntity(e: CadEntity, dx: number, dy: number): CadEntity {
  switch (e.type) {
    case "line":
      return {
        ...e,
        start: { x: e.start.x + dx, y: e.start.y + dy },
        end: { x: e.end.x + dx, y: e.end.y + dy },
      };
    case "rect":
      return {
        ...e,
        origin: { x: e.origin.x + dx, y: e.origin.y + dy },
      };
    case "circle":
      return {
        ...e,
        center: { x: e.center.x + dx, y: e.center.y + dy },
      };
    case "ellipse":
      return {
        ...e,
        center: { x: e.center.x + dx, y: e.center.y + dy },
      };
    case "pill":
      return {
        ...e,
        origin: { x: e.origin.x + dx, y: e.origin.y + dy },
      };
    case "dimension":
      return {
        ...e,
        from: { x: e.from.x + dx, y: e.from.y + dy },
        to: { x: e.to.x + dx, y: e.to.y + dy },
      };
    case "gdtFrame":
    case "datumTag":
      return {
        ...e,
        origin: { x: e.origin.x + dx, y: e.origin.y + dy },
      };
    case "polyline":
      return {
        ...e,
        vertices: e.vertices.map((v) => ({
          x: v.x + dx,
          y: v.y + dy,
          bulge: v.bulge,
        })),
      };
    case "arc":
      return {
        ...e,
        center: { x: e.center.x + dx, y: e.center.y + dy },
      };
    case "text":
      return {
        ...e,
        origin: { x: e.origin.x + dx, y: e.origin.y + dy },
      };
    case "spline":
      return {
        ...e,
        controlPoints: e.controlPoints.map((p) => ({
          x: p.x + dx,
          y: p.y + dy,
        })),
      };
  }
}

function rot(p: Vec2, origin: Vec2, angleRad: number): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const x = p.x - origin.x;
  const y = p.y - origin.y;
  return { x: origin.x + x * c - y * s, y: origin.y + x * s + y * c };
}

export function rotateEntity(
  e: CadEntity,
  origin: Vec2,
  angleRad: number,
): CadEntity {
  switch (e.type) {
    case "line":
      return {
        ...e,
        start: rot(e.start, origin, angleRad),
        end: rot(e.end, origin, angleRad),
      };
    case "rect": {
      // Convert to corner points, rotate, rebuild AABB (lossy for rotated rects —
      // acceptable until we have oriented rects / polylines).
      const p0 = e.origin;
      const p1 = { x: e.origin.x + e.width, y: e.origin.y };
      const p2 = { x: e.origin.x + e.width, y: e.origin.y + e.height };
      const p3 = { x: e.origin.x, y: e.origin.y + e.height };
      const pts = [p0, p1, p2, p3].map((p) => rot(p, origin, angleRad));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return {
        ...e,
        origin: { x: minX, y: minY },
        width: maxX - minX,
        height: maxY - minY,
      };
    }
    case "circle":
      return {
        ...e,
        center: rot(e.center, origin, angleRad),
      };
    case "ellipse": {
      // Axis-aligned only: rotate center; radii stay (lossy orientation).
      return {
        ...e,
        center: rot(e.center, origin, angleRad),
      };
    }
    case "pill": {
      const x0 = e.origin.x;
      const y0 = e.origin.y;
      const p0 = { x: x0, y: y0 };
      const p1 = { x: x0 + e.width, y: y0 };
      const p2 = { x: x0 + e.width, y: y0 + e.height };
      const p3 = { x: x0, y: y0 + e.height };
      const pts = [p0, p1, p2, p3].map((p) => rot(p, origin, angleRad));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return {
        ...e,
        origin: { x: minX, y: minY },
        width: maxX - minX,
        height: maxY - minY,
      };
    }
    case "dimension":
      return {
        ...e,
        from: rot(e.from, origin, angleRad),
        to: rot(e.to, origin, angleRad),
      };
    case "gdtFrame":
    case "datumTag":
      return {
        ...e,
        origin: rot(e.origin, origin, angleRad),
        rotationDeg: (e.rotationDeg ?? 0) + (angleRad * 180) / Math.PI,
      };
    case "polyline":
      return {
        ...e,
        vertices: e.vertices.map((v) => ({
          ...rot(v, origin, angleRad),
          bulge: v.bulge,
        })),
      };
    case "arc":
      return {
        ...e,
        center: rot(e.center, origin, angleRad),
        startAngle: e.startAngle + angleRad,
        endAngle: e.endAngle + angleRad,
      };
    case "text":
      return {
        ...e,
        origin: rot(e.origin, origin, angleRad),
        rotationDeg: (e.rotationDeg ?? 0) + (angleRad * 180) / Math.PI,
      };
    case "spline":
      return {
        ...e,
        controlPoints: e.controlPoints.map((p) => rot(p, origin, angleRad)),
      };
  }
}

/** Reflect point across the infinite line through `a` → `b`. */
export function mirrorPoint(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-18) return { ...p };
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  const qx = a.x + t * dx;
  const qy = a.y + t * dy;
  return { x: 2 * qx - p.x, y: 2 * qy - p.y };
}

function mirrorAngle(ang: number, axisAng: number): number {
  return 2 * axisAng - ang;
}

/** Mirror entity across the line from `a` to `b` (orientation-reversing). */
export function mirrorEntity(e: CadEntity, a: Vec2, b: Vec2): CadEntity {
  const axisAng = Math.atan2(b.y - a.y, b.x - a.x);
  switch (e.type) {
    case "line":
      return {
        ...e,
        start: mirrorPoint(e.start, a, b),
        end: mirrorPoint(e.end, a, b),
      };
    case "rect": {
      const p0 = e.origin;
      const p1 = { x: e.origin.x + e.width, y: e.origin.y };
      const p2 = { x: e.origin.x + e.width, y: e.origin.y + e.height };
      const p3 = { x: e.origin.x, y: e.origin.y + e.height };
      const pts = [p0, p1, p2, p3].map((p) => mirrorPoint(p, a, b));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return {
        ...e,
        origin: { x: minX, y: minY },
        width: maxX - minX,
        height: maxY - minY,
      };
    }
    case "circle":
      return {
        ...e,
        center: mirrorPoint(e.center, a, b),
      };
    case "ellipse":
      return {
        ...e,
        center: mirrorPoint(e.center, a, b),
      };
    case "pill": {
      const x0 = e.origin.x;
      const y0 = e.origin.y;
      const pts = [
        { x: x0, y: y0 },
        { x: x0 + e.width, y: y0 },
        { x: x0 + e.width, y: y0 + e.height },
        { x: x0, y: y0 + e.height },
      ].map((p) => mirrorPoint(p, a, b));
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return {
        ...e,
        origin: { x: Math.min(...xs), y: Math.min(...ys) },
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
    }
    case "dimension":
      return {
        ...e,
        from: mirrorPoint(e.from, a, b),
        to: mirrorPoint(e.to, a, b),
        offset: -e.offset,
      };
    case "gdtFrame":
    case "datumTag": {
      const rotDeg = e.rotationDeg ?? 0;
      const axisDeg = (axisAng * 180) / Math.PI;
      return {
        ...e,
        origin: mirrorPoint(e.origin, a, b),
        rotationDeg: 2 * axisDeg - rotDeg,
      };
    }
    case "polyline":
      return {
        ...e,
        vertices: e.vertices.map((v) => ({
          ...mirrorPoint(v, a, b),
          bulge: v.bulge !== undefined ? -v.bulge : undefined,
        })),
      };
    case "arc":
      return {
        ...e,
        center: mirrorPoint(e.center, a, b),
        startAngle: mirrorAngle(e.startAngle, axisAng),
        endAngle: mirrorAngle(e.endAngle, axisAng),
        ccw: !e.ccw,
      };
    case "text": {
      const rotDeg = e.rotationDeg ?? 0;
      const axisDeg = (axisAng * 180) / Math.PI;
      return {
        ...e,
        origin: mirrorPoint(e.origin, a, b),
        rotationDeg: 2 * axisDeg - rotDeg,
      };
    }
    case "spline":
      return {
        ...e,
        controlPoints: e.controlPoints.map((p) => mirrorPoint(p, a, b)),
      };
  }
}
