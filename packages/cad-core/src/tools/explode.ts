import { sampleEllipse, samplePill } from "../domain/ellipsePill";
import { newId } from "../domain/ids";
import { sampleCatmullRom } from "../domain/spline";
import type { ArcEntity, CadEntity, LineEntity, Vec2 } from "../domain/types";

/** Explode closed/compound entities into lines / arcs for trim. */
export function explodeEntity(e: CadEntity): CadEntity[] {
  if (
    e.type === "line" ||
    e.type === "arc" ||
    e.type === "dimension" ||
    e.type === "gdtFrame" ||
    e.type === "datumTag" ||
    e.type === "text"
  ) {
    return [e];
  }

  if (e.type === "rect") {
    const x0 = e.origin.x;
    const y0 = e.origin.y;
    const x1 = x0 + e.width;
    const y1 = y0 + e.height;
    const corners: Vec2[] = [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ];
    const lines: LineEntity[] = [];
    for (let i = 0; i < 4; i++) {
      lines.push({
        id: newId("ent"),
        type: "line",
        layerId: e.layerId,
        stroke: e.stroke,
        strokeWidthMm: e.strokeWidthMm,
        lineStyle: e.lineStyle,
        start: corners[i]!,
        end: corners[(i + 1) % 4]!,
      });
    }
    return lines;
  }

  if (e.type === "circle") {
    const a: ArcEntity = {
      id: newId("ent"),
      type: "arc",
      layerId: e.layerId,
      stroke: e.stroke,
      strokeWidthMm: e.strokeWidthMm,
      lineStyle: e.lineStyle,
      center: { ...e.center },
      radius: e.radius,
      startAngle: 0,
      endAngle: Math.PI,
      ccw: true,
    };
    const b: ArcEntity = {
      ...a,
      id: newId("ent"),
      startAngle: Math.PI,
      endAngle: Math.PI * 2,
    };
    return [a, b];
  }

  if (e.type === "ellipse" || e.type === "pill") {
    // Approximate as polyline segments for trim
    const ring =
      e.type === "ellipse"
        ? sampleEllipse(e.center, e.radiusX, e.radiusY, 48)
        : samplePill(e.origin, e.width, e.height, 16);
    const lines: LineEntity[] = [];
    for (let i = 0; i < ring.length; i++) {
      lines.push({
        id: newId("ent"),
        type: "line",
        layerId: e.layerId,
        stroke: e.stroke,
        strokeWidthMm: e.strokeWidthMm,
        lineStyle: e.lineStyle,
        start: ring[i]!,
        end: ring[(i + 1) % ring.length]!,
      });
    }
    return lines;
  }

  if (e.type === "polyline") {
    const verts = e.vertices;
    if (verts.length < 2) return [];
    const out: CadEntity[] = [];
    const n = e.closed ? verts.length : verts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = verts[i]!;
      const b = verts[(i + 1) % verts.length]!;
      const bulge = a.bulge ?? 0;
      if (Math.abs(bulge) < 1e-12) {
        out.push({
          id: newId("ent"),
          type: "line",
          layerId: e.layerId,
          stroke: e.stroke,
          strokeWidthMm: e.strokeWidthMm,
          lineStyle: e.lineStyle,
          start: { x: a.x, y: a.y },
          end: { x: b.x, y: b.y },
        });
        continue;
      }
      const arc = bulgeToArc(a, b, bulge, e);
      if (arc) out.push(arc);
    }
    return out;
  }

  if (e.type === "spline") {
    const samples = sampleCatmullRom(e.controlPoints, 20, !!e.closed);
    if (samples.length < 2) return [];
    const lines: LineEntity[] = [];
    // Closed sampler appends the start point; open ends on the last control.
    const segCount = samples.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = samples[i]!;
      const b = samples[i + 1]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-12) continue;
      lines.push({
        id: newId("ent"),
        type: "line",
        layerId: e.layerId,
        stroke: e.stroke,
        strokeWidthMm: e.strokeWidthMm,
        lineStyle: e.lineStyle,
        start: { x: a.x, y: a.y },
        end: { x: b.x, y: b.y },
      });
    }
    return lines;
  }

  return [e];
}

function bulgeToArc(
  a: Vec2,
  b: Vec2,
  bulge: number,
  style: Pick<CadEntity, "layerId" | "stroke" | "strokeWidthMm" | "lineStyle">,
): ArcEntity | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-12) return null;
  const angle = 4 * Math.atan(bulge);
  const absAngle = Math.abs(angle);
  if (absAngle < 1e-12) return null;
  const radius = chord / (2 * Math.sin(absAngle / 2));
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const nx = -dy / chord;
  const ny = dx / chord;
  const h = Math.cos(absAngle / 2) * radius;
  const side = bulge >= 0 ? 1 : -1;
  const cx = mx + nx * h * side;
  const cy = my + ny * h * side;
  return {
    id: newId("ent"),
    type: "arc",
    layerId: style.layerId,
    stroke: style.stroke,
    strokeWidthMm: style.strokeWidthMm,
    lineStyle: style.lineStyle,
    center: { x: cx, y: cy },
    radius: Math.abs(radius),
    startAngle: Math.atan2(a.y - cy, a.x - cx),
    endAngle: Math.atan2(b.y - cy, b.x - cx),
    ccw: bulge > 0,
  };
}
