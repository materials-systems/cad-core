import type { CadDocument, CadEntity, PointRef, Vec2 } from "./types";

export type { PointRef };

export function getPoint(doc: CadDocument, ref: PointRef): Vec2 | null {
  const e = doc.entities[ref.entityId];
  if (!e) return null;
  return pointOnEntity(e, ref.role);
}

export function pointOnEntity(e: CadEntity, role: string): Vec2 | null {
  switch (e.type) {
    case "line":
      if (role === "start") return { ...e.start };
      if (role === "end") return { ...e.end };
      return null;
    case "ellipse":
      if (role === "center") return { ...e.center };
      return null;
    case "pill":
      if (role === "origin") return { ...e.origin };
      return null;
    case "circle":
    case "arc":
      if (role === "center") return { ...e.center };
      if (e.type === "arc" && role === "start") {
        return {
          x: e.center.x + Math.cos(e.startAngle) * e.radius,
          y: e.center.y + Math.sin(e.startAngle) * e.radius,
        };
      }
      if (e.type === "arc" && role === "end") {
        return {
          x: e.center.x + Math.cos(e.endAngle) * e.radius,
          y: e.center.y + Math.sin(e.endAngle) * e.radius,
        };
      }
      return null;
    case "rect":
      if (role === "origin") return { ...e.origin };
      if (role === "v0") return { ...e.origin };
      if (role === "v1")
        return { x: e.origin.x + e.width, y: e.origin.y };
      if (role === "v2")
        return { x: e.origin.x + e.width, y: e.origin.y + e.height };
      if (role === "v3")
        return { x: e.origin.x, y: e.origin.y + e.height };
      return null;
    case "dimension":
      if (role === "from") return { ...e.from };
      if (role === "to") return { ...e.to };
      return null;
    case "gdtFrame":
    case "datumTag":
      if (role === "origin") return { ...e.origin };
      return null;
    case "polyline": {
      const m = /^v(\d+)$/.exec(role);
      if (!m) return null;
      const i = Number(m[1]);
      const v = e.vertices[i];
      return v ? { x: v.x, y: v.y } : null;
    }
    case "text":
      if (role === "origin") return { ...e.origin };
      return null;
    case "spline": {
      const m = /^v(\d+)$/.exec(role);
      if (!m) return null;
      const i = Number(m[1]);
      const v = e.controlPoints[i];
      return v ? { ...v } : null;
    }
  }
}

/** Move a point; returns updated entity or null if unsupported. */
export function setPoint(e: CadEntity, role: string, p: Vec2): CadEntity | null {
  switch (e.type) {
    case "line":
      if (role === "start") return { ...e, start: { ...p } };
      if (role === "end") return { ...e, end: { ...p } };
      return null;
    case "circle":
      if (role === "center") return { ...e, center: { ...p } };
      return null;
    case "ellipse":
      if (role === "center") return { ...e, center: { ...p } };
      return null;
    case "pill":
      if (role === "origin") return { ...e, origin: { ...p } };
      return null;
    case "arc":
      if (role === "center") return { ...e, center: { ...p } };
      return null;
    case "rect":
      if (role === "origin" || role === "v0")
        return { ...e, origin: { ...p } };
      return null;
    case "dimension":
      if (role === "from") return { ...e, from: { ...p } };
      if (role === "to") return { ...e, to: { ...p } };
      return null;
    case "gdtFrame":
    case "datumTag":
      if (role === "origin") return { ...e, origin: { ...p } };
      return null;
    case "polyline": {
      const m = /^v(\d+)$/.exec(role);
      if (!m) return null;
      const i = Number(m[1]);
      if (i < 0 || i >= e.vertices.length) return null;
      const vertices = e.vertices.map((v, idx) =>
        idx === i ? { ...v, x: p.x, y: p.y } : v,
      );
      return { ...e, vertices };
    }
    case "text":
      if (role === "origin") return { ...e, origin: { ...p } };
      return null;
    case "spline": {
      const m = /^v(\d+)$/.exec(role);
      if (!m) return null;
      const i = Number(m[1]);
      if (i < 0 || i >= e.controlPoints.length) return null;
      const controlPoints = e.controlPoints.map((v, idx) =>
        idx === i ? { ...p } : v,
      );
      return { ...e, controlPoints };
    }
  }
}

/** Nearest named point on entity to `world` (for constraint picking). */
export function nearestPointRef(
  entity: CadEntity,
  world: Vec2,
): { ref: PointRef; point: Vec2; dist: number } | null {
  const roles = rolesForEntity(entity);
  let best: { ref: PointRef; point: Vec2; dist: number } | null = null;
  for (const role of roles) {
    const point = pointOnEntity(entity, role);
    if (!point) continue;
    const dist = Math.hypot(point.x - world.x, point.y - world.y);
    if (!best || dist < best.dist) {
      best = {
        ref: { entityId: entity.id, role },
        point,
        dist,
      };
    }
  }
  return best;
}

function rolesForEntity(e: CadEntity): string[] {
  switch (e.type) {
    case "line":
      return ["start", "end"];
    case "circle":
      return ["center"];
    case "ellipse":
      return ["center"];
    case "pill":
      return ["origin"];
    case "arc":
      return ["center", "start", "end"];
    case "rect":
      return ["v0", "v1", "v2", "v3"];
    case "dimension":
      return ["from", "to"];
    case "gdtFrame":
    case "datumTag":
      return ["origin"];
    case "polyline":
      return e.vertices.map((_, i) => `v${i}`);
    case "text":
      return ["origin"];
    case "spline":
      return e.controlPoints.map((_, i) => `v${i}`);
  }
}
