/**
 * Kernel boundary — UI talks only to this adapter / workerClient.
 * Sync TS ops here; heavy async ops (booleans) go through `workerClient` → WASM.
 */

import { distPointToArc } from "../domain/arcs";
import { samplePolylineVertices } from "../domain/bulge";
import { distPointToEllipse, distPointToPill } from "../domain/ellipsePill";
import { distPointToGdt, gdtLayout } from "../domain/gdt";
import { sampleCatmullRom } from "../domain/spline";
import type { CadEntity, Vec2 } from "../domain/types";

export type KernelAdapter = {
  length(a: Vec2, b: Vec2): number;
  distancePointToEntity(point: Vec2, entity: CadEntity): number;
  hitTest(point: Vec2, entity: CadEntity, toleranceMm: number): boolean;
  /** Parallel offset; positive = left of directed segment / outward for circle. */
  offsetEntity(entity: CadEntity, distanceMm: number): CadEntity | null;
};

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

export const tsKernel: KernelAdapter = {
  length(a, b) {
    return dist(a, b);
  },

  distancePointToEntity(point, entity) {
    switch (entity.type) {
      case "line":
        return distToSegment(point, entity.start, entity.end);
      case "circle":
        return Math.abs(dist(point, entity.center) - entity.radius);
      case "ellipse":
        return distPointToEllipse(
          point,
          entity.center,
          entity.radiusX,
          entity.radiusY,
        );
      case "pill":
        return distPointToPill(point, entity);
      case "rect": {
        const p0 = entity.origin;
        const p1 = { x: entity.origin.x + entity.width, y: entity.origin.y };
        const p2 = {
          x: entity.origin.x + entity.width,
          y: entity.origin.y + entity.height,
        };
        const p3 = { x: entity.origin.x, y: entity.origin.y + entity.height };
        return Math.min(
          distToSegment(point, p0, p1),
          distToSegment(point, p1, p2),
          distToSegment(point, p2, p3),
          distToSegment(point, p3, p0),
        );
      }
      case "dimension":
        return distToSegment(point, entity.from, entity.to);
      case "gdtFrame":
      case "datumTag":
        return distPointToGdt(point, gdtLayout(entity));
      case "polyline": {
        const verts = samplePolylineVertices(
          entity.vertices,
          entity.closed,
          32,
        );
        if (verts.length < 2) return Infinity;
        let best = Infinity;
        const n = entity.closed ? verts.length : verts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = verts[i]!;
          const b = verts[(i + 1) % verts.length]!;
          best = Math.min(best, distToSegment(point, a, b));
        }
        return best;
      }
      case "arc":
        return distPointToArc(
          point,
          entity.center,
          entity.radius,
          entity.startAngle,
          entity.endAngle,
          entity.ccw,
        );
      case "text":
        return dist(point, entity.origin);
      case "spline": {
        const verts = sampleCatmullRom(
          entity.controlPoints,
          16,
          !!entity.closed,
        );
        if (verts.length < 2) return Infinity;
        let best = Infinity;
        for (let i = 0; i < verts.length - 1; i++) {
          best = Math.min(
            best,
            distToSegment(point, verts[i]!, verts[i + 1]!),
          );
        }
        return best;
      }
    }
  },

  hitTest(point, entity, toleranceMm) {
    return this.distancePointToEntity(point, entity) <= toleranceMm;
  },

  offsetEntity(entity, distanceMm) {
    if (entity.type === "line") {
      const dx = entity.end.x - entity.start.x;
      const dy = entity.end.y - entity.start.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-9) return null;
      const nx = -dy / len;
      const ny = dx / len;
      return {
        ...entity,
        id: entity.id,
        start: {
          x: entity.start.x + nx * distanceMm,
          y: entity.start.y + ny * distanceMm,
        },
        end: {
          x: entity.end.x + nx * distanceMm,
          y: entity.end.y + ny * distanceMm,
        },
      };
    }
    if (entity.type === "circle") {
      const r = entity.radius + distanceMm;
      if (r <= 0) return null;
      return { ...entity, radius: r };
    }
    if (entity.type === "ellipse") {
      const rx = entity.radiusX + distanceMm;
      const ry = entity.radiusY + distanceMm;
      if (rx <= 0 || ry <= 0) return null;
      return { ...entity, radiusX: rx, radiusY: ry };
    }
    if (entity.type === "pill") {
      const o = distanceMm;
      return {
        ...entity,
        origin: { x: entity.origin.x - o, y: entity.origin.y - o },
        width: entity.width + 2 * o,
        height: entity.height + 2 * o,
      };
    }
    if (entity.type === "rect") {
      const o = distanceMm;
      return {
        ...entity,
        origin: { x: entity.origin.x - o, y: entity.origin.y - o },
        width: entity.width + 2 * o,
        height: entity.height + 2 * o,
      };
    }
    if (entity.type === "arc") {
      const r = entity.radius + distanceMm;
      if (r <= 0) return null;
      return { ...entity, radius: r };
    }
    if (entity.type === "polyline" && entity.vertices.length >= 2) {
      // Simple vertex offset along average normals — coarse until WASM offset for closed rings.
      const verts = entity.vertices;
      const n = verts.length;
      const out = [];
      for (let i = 0; i < n; i++) {
        const prev = verts[(i - 1 + n) % n]!;
        const cur = verts[i]!;
        const next = verts[(i + 1) % n]!;
        const dx0 = cur.x - prev.x;
        const dy0 = cur.y - prev.y;
        const dx1 = next.x - cur.x;
        const dy1 = next.y - cur.y;
        const l0 = Math.hypot(dx0, dy0) || 1;
        const l1 = Math.hypot(dx1, dy1) || 1;
        const nx = -dy0 / l0 + -dy1 / l1;
        const ny = dx0 / l0 + dx1 / l1;
        const nl = Math.hypot(nx, ny) || 1;
        out.push({
          x: cur.x + (nx / nl) * distanceMm,
          y: cur.y + (ny / nl) * distanceMm,
          bulge: cur.bulge,
        });
      }
      return { ...entity, vertices: out };
    }
    return null;
  },
};

export const kernel: KernelAdapter = tsKernel;
