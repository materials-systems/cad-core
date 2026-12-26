/**
 * Instant2D-style measurement callouts for 2D sketch entities.
 * Pure geometry — the store still commits through applyEntityUpdate.
 */

import { sampleArc } from "./arcs";
import { entityBounds, unionAabb, type Aabb } from "./bounds";
import { sampleBulgeSegment } from "./bulge";
import {
  applyEntityField,
  formatFieldValue,
  type EntityFieldKind,
} from "./entityEdit";
import type { CadEntity, PolylineEntity, Unit, Vec2 } from "./types";

const MIN = 1e-4;
const MAX_POLYLINE_SEGMENTS = 8;

export type InlineMeasurement = {
  id: string;
  /** Entity id, or `__bbox__` for a multi-selection envelope. */
  sourceId: string;
  fieldId: string;
  kind: EntityFieldKind;
  value: number;
  label: string;
  editable: boolean;
  /** World-space callout anchor (already offset off the geometry). */
  at: Vec2;
  /** Witness line endpoints in world space (optional). */
  from?: Vec2;
  to?: Vec2;
};

function mid(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function hypotVec(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function dirOrX(from: Vec2, to: Vec2): Vec2 {
  const len = hypotVec(from, to);
  if (len < MIN) return { x: 1, y: 0 };
  return { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
}

/** Offset a point along the left-hand normal of `from→to`. */
function offsetNormal(from: Vec2, to: Vec2, dist: number, at?: Vec2): Vec2 {
  const d = dirOrX(from, to);
  const p = at ?? mid(from, to);
  return { x: p.x - d.y * dist, y: p.y + d.x * dist };
}

/** Offset off the segment, away from `interior` (box/entity centre). */
function offsetOutward(
  from: Vec2,
  to: Vec2,
  dist: number,
  interior: Vec2,
  at?: Vec2,
): Vec2 {
  const d = dirOrX(from, to);
  const p = at ?? mid(from, to);
  const left = { x: p.x - d.y * dist, y: p.y + d.x * dist };
  const right = { x: p.x + d.y * dist, y: p.y - d.x * dist };
  const dl = Math.hypot(left.x - interior.x, left.y - interior.y);
  const dr = Math.hypot(right.x - interior.x, right.y - interior.y);
  return dl >= dr ? left : right;
}

function boxCenter(box: Aabb): Vec2 {
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}

function offsetAway(origin: Vec2, toward: Vec2, dist: number): Vec2 {
  const d = dirOrX(origin, toward);
  return { x: toward.x + d.x * dist, y: toward.y + d.y * dist };
}

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function rad(d: number): number {
  return (d * Math.PI) / 180;
}

function linear(
  sourceId: string,
  fieldId: string,
  label: string,
  value: number,
  from: Vec2,
  to: Vec2,
  editable: boolean,
  kind: EntityFieldKind = "length",
  offsetMm = 10,
  interior?: Vec2,
): InlineMeasurement {
  const at = interior
    ? offsetOutward(from, to, offsetMm, interior)
    : offsetNormal(from, to, offsetMm);
  return {
    id: `${sourceId}:${fieldId}`,
    sourceId,
    fieldId,
    kind,
    value,
    label,
    editable,
    at,
    from,
    to,
  };
}

function radial(
  sourceId: string,
  fieldId: string,
  label: string,
  value: number,
  center: Vec2,
  rim: Vec2,
  editable: boolean,
): InlineMeasurement {
  return {
    id: `${sourceId}:${fieldId}`,
    sourceId,
    fieldId,
    kind: "length",
    value,
    label,
    editable,
    at: offsetAway(center, rim, 10),
    from: center,
    to: rim,
  };
}

export function arcSweepRad(e: Extract<CadEntity, { type: "arc" }>): number {
  let sweep = e.endAngle - e.startAngle;
  if (e.ccw) {
    while (sweep <= 0) sweep += Math.PI * 2;
  } else {
    while (sweep >= 0) sweep -= Math.PI * 2;
  }
  return sweep;
}

export function bulgeSegmentLength(a: Vec2, b: Vec2, bulge: number): number {
  const chord = hypotVec(a, b);
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-12) return chord;
  const angle = 4 * Math.atan(bulge);
  const absAngle = Math.abs(angle);
  if (absAngle < 1e-12) return chord;
  const s = Math.sin(absAngle / 2);
  if (Math.abs(s) < 1e-12) return chord;
  const radius = chord / (2 * s);
  return radius * absAngle;
}

function bulgeMidpoint(a: Vec2, b: Vec2, bulge: number): Vec2 {
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-12) return mid(a, b);
  const samples = sampleBulgeSegment(a, b, bulge, 16);
  const last = { x: b.x, y: b.y };
  const all = samples.length > 0 ? [...samples, last] : [a, last];
  return all[Math.floor(all.length / 2)] ?? mid(a, b);
}

function aabbSizeCallouts(
  sourceId: string,
  box: Aabb,
  editable: boolean,
): InlineMeasurement[] {
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const interior = boxCenter(box);
  const out: InlineMeasurement[] = [];
  if (width > MIN) {
    out.push(
      linear(
        sourceId,
        "bboxWidth",
        "Width",
        width,
        { x: box.minX, y: box.maxY },
        { x: box.maxX, y: box.maxY },
        editable,
        "length",
        10,
        interior,
      ),
    );
  }
  if (height > MIN) {
    out.push(
      linear(
        sourceId,
        "bboxHeight",
        "Height",
        height,
        { x: box.maxX, y: box.minY },
        { x: box.maxX, y: box.maxY },
        editable,
        "length",
        10,
        interior,
      ),
    );
  }
  return out;
}

function polylineSegments(e: PolylineEntity): Array<{
  i: number;
  a: Vec2;
  b: Vec2;
  bulge: number;
  length: number;
}> {
  const nSeg = e.closed ? e.vertices.length : e.vertices.length - 1;
  const segs: Array<{
    i: number;
    a: Vec2;
    b: Vec2;
    bulge: number;
    length: number;
  }> = [];
  for (let i = 0; i < nSeg; i++) {
    const a = e.vertices[i]!;
    const b = e.vertices[(i + 1) % e.vertices.length]!;
    const bulge = a.bulge ?? 0;
    segs.push({
      i,
      a: { x: a.x, y: a.y },
      b: { x: b.x, y: b.y },
      bulge,
      length: bulgeSegmentLength(a, b, bulge),
    });
  }
  return segs;
}

/**
 * Live on-canvas measurements for one sketch entity.
 * Coordinate fields (X/Y) are omitted so the overlay stays uncluttered.
 */
export function measurementsForEntity(
  e: CadEntity,
  editable = true,
): InlineMeasurement[] {
  switch (e.type) {
    case "line": {
      const len = hypotVec(e.start, e.end);
      if (len < MIN) return [];
      return [
        linear(e.id, "length", "Length", len, e.start, e.end, editable),
      ];
    }
    case "rect": {
      const box = entityBounds(e);
      const interior = boxCenter(box);
      return [
        linear(
          e.id,
          "width",
          "Width",
          Math.abs(e.width),
          { x: box.minX, y: box.maxY },
          { x: box.maxX, y: box.maxY },
          editable,
          "length",
          10,
          interior,
        ),
        linear(
          e.id,
          "height",
          "Height",
          Math.abs(e.height),
          { x: box.maxX, y: box.minY },
          { x: box.maxX, y: box.maxY },
          editable,
          "length",
          10,
          interior,
        ),
      ];
    }
    case "circle": {
      const rimR: Vec2 = { x: e.center.x + e.radius, y: e.center.y };
      const rimD: Vec2 = { x: e.center.x - e.radius, y: e.center.y };
      return [
        linear(
          e.id,
          "diameter",
          "Diameter",
          e.radius * 2,
          rimD,
          rimR,
          editable,
          "length",
          e.radius + 10,
        ),
        radial(e.id, "radius", "Radius", e.radius, e.center, rimR, editable),
      ];
    }
    case "ellipse": {
      const rx: Vec2 = { x: e.center.x + e.radiusX, y: e.center.y };
      const ry: Vec2 = { x: e.center.x, y: e.center.y + e.radiusY };
      return [
        radial(e.id, "radiusX", "Radius X", e.radiusX, e.center, rx, editable),
        radial(e.id, "radiusY", "Radius Y", e.radiusY, e.center, ry, editable),
      ];
    }
    case "pill": {
      const box = entityBounds(e);
      const w = Math.abs(e.width);
      const h = Math.abs(e.height);
      const horizontal = w >= h;
      const interior = boxCenter(box);
      return [
        linear(
          e.id,
          "length",
          "Length",
          horizontal ? w : h,
          horizontal
            ? { x: box.minX, y: box.maxY }
            : { x: box.maxX, y: box.minY },
          horizontal
            ? { x: box.maxX, y: box.maxY }
            : { x: box.maxX, y: box.maxY },
          editable,
          "length",
          10,
          interior,
        ),
        linear(
          e.id,
          "slot",
          "Width",
          horizontal ? h : w,
          horizontal
            ? { x: box.maxX, y: box.minY }
            : { x: box.minX, y: box.maxY },
          horizontal
            ? { x: box.maxX, y: box.maxY }
            : { x: box.maxX, y: box.maxY },
          editable,
          "length",
          10,
          interior,
        ),
      ];
    }
    case "arc": {
      const sweep = Math.abs(arcSweepRad(e));
      const midAng = e.startAngle + arcSweepRad(e) / 2;
      const rim: Vec2 = {
        x: e.center.x + Math.cos(midAng) * e.radius,
        y: e.center.y + Math.sin(midAng) * e.radius,
      };
      const start: Vec2 = {
        x: e.center.x + Math.cos(e.startAngle) * e.radius,
        y: e.center.y + Math.sin(e.startAngle) * e.radius,
      };
      const end: Vec2 = {
        x: e.center.x + Math.cos(e.endAngle) * e.radius,
        y: e.center.y + Math.sin(e.endAngle) * e.radius,
      };
      const samples = sampleArc(
        e.center,
        e.radius * 0.55,
        e.startAngle,
        e.endAngle,
        e.ccw,
        8,
      );
      const arcMid = samples[Math.floor(samples.length / 2)] ?? rim;
      return [
        radial(e.id, "radius", "Radius", e.radius, e.center, rim, editable),
        {
          id: `${e.id}:sweep`,
          sourceId: e.id,
          fieldId: "sweep",
          kind: "angle",
          value: deg(sweep),
          label: "Sweep",
          editable,
          at: offsetAway(e.center, arcMid, 8),
          from: start,
          to: end,
        },
      ];
    }
    case "dimension": {
      const len = hypotVec(e.from, e.to);
      if (len < MIN) return [];
      return [
        linear(e.id, "length", "Length", len, e.from, e.to, editable),
      ];
    }
    case "gdtFrame":
    case "datumTag":
      return [];
    case "polyline": {
      const segs = polylineSegments(e);
      if (segs.length === 0) return aabbSizeCallouts(e.id, entityBounds(e), false);
      if (segs.length > MAX_POLYLINE_SEGMENTS) {
        const total = segs.reduce((s, seg) => s + seg.length, 0);
        const box = entityBounds(e);
        const c = {
          x: (box.minX + box.maxX) / 2,
          y: (box.minY + box.maxY) / 2,
        };
        return [
          {
            id: `${e.id}:length`,
            sourceId: e.id,
            fieldId: "length",
            kind: "length",
            value: total,
            label: "Length",
            editable: false,
            at: { x: c.x, y: box.maxY + 6 },
          },
          ...aabbSizeCallouts(e.id, box, false),
        ];
      }
      return segs
        .filter((seg) => seg.length > MIN)
        .map((seg) => {
          const m = bulgeMidpoint(seg.a, seg.b, seg.bulge);
          const at = offsetNormal(seg.a, seg.b, 6, m);
          return {
            id: `${e.id}:seg${seg.i}`,
            sourceId: e.id,
            fieldId: `seg${seg.i}`,
            kind: "length" as const,
            value: seg.length,
            label: `Seg ${seg.i}`,
            editable,
            at,
            from: seg.a,
            to: seg.b,
          };
        });
    }
    case "spline":
      return aabbSizeCallouts(e.id, entityBounds(e), false);
    case "text":
      return [];
  }
}

/**
 * Hover one entity, or the current selection.
 * Multiple selected entities collapse to a combined bounding box.
 */
export function measurementsForSelection(
  entities: CadEntity[],
  opts?: { editable?: boolean },
): InlineMeasurement[] {
  const editable = opts?.editable ?? true;
  if (entities.length === 0) return [];
  if (entities.length === 1) {
    return measurementsForEntity(entities[0]!, editable);
  }
  let box: Aabb | null = null;
  for (const e of entities) {
    const b = entityBounds(e);
    box = box ? unionAabb(box, b) : b;
  }
  if (!box) return [];
  return aabbSizeCallouts("__bbox__", box, false);
}

function calloutPrefix(label?: string): string {
  if (!label) return "";
  if (label === "Diameter") return "Ø";
  if (label === "Radius") return "R";
  if (label === "Radius X") return "Rx";
  if (label === "Radius Y") return "Ry";
  return "";
}

export function formatCalloutText(
  value: number,
  kind: EntityFieldKind,
  unit: Unit,
  label?: string,
): string {
  if (kind === "angle") {
    const body = `${formatFieldValue(value, kind, unit)}°`;
    return label === "Sweep" ? `∠${body}` : body;
  }
  if (kind === "raw") return formatFieldValue(value, kind, unit);
  const n = formatFieldValue(value, kind, unit);
  const body = `${n} ${unit}`;
  const prefix = calloutPrefix(label);
  return prefix ? `${prefix} ${body}` : body;
}

export function applyPolylineSegmentLength(
  e: PolylineEntity,
  index: number,
  lengthMm: number,
): PolylineEntity | null {
  if (!(lengthMm > 0)) return null;
  const nSeg = e.closed ? e.vertices.length : e.vertices.length - 1;
  if (index < 0 || index >= nSeg) return null;
  const a = e.vertices[index]!;
  const bIndex = (index + 1) % e.vertices.length;
  const b = e.vertices[bIndex]!;
  const d = dirOrX(a, b);
  const nextB = { ...b, x: a.x + d.x * lengthMm, y: a.y + d.y * lengthMm };
  const vertices = e.vertices.map((v, i) => (i === bIndex ? nextB : v));
  return { ...e, vertices };
}

export function applyArcSweep(
  e: Extract<CadEntity, { type: "arc" }>,
  sweepDeg: number,
): CadEntity | null {
  if (!(sweepDeg > 0) || sweepDeg > 360) return null;
  const sweep = rad(sweepDeg);
  const endAngle = e.ccw ? e.startAngle + sweep : e.startAngle - sweep;
  return { ...e, endAngle };
}

/**
 * Apply one on-canvas measurement. Returns null when the value is invalid
 * (caller must leave the entity unchanged).
 */
export function applyInlineMeasurement(
  e: CadEntity,
  fieldId: string,
  value: number,
): CadEntity | null {
  if (!Number.isFinite(value)) return null;
  if (fieldId === "sweep") {
    if (e.type !== "arc") return null;
    return applyArcSweep(e, value);
  }
  const seg = /^seg(\d+)$/.exec(fieldId);
  if (seg) {
    if (e.type !== "polyline") return null;
    return applyPolylineSegmentLength(e, Number(seg[1]), value);
  }
  if (fieldId === "bboxWidth" || fieldId === "bboxHeight") return null;
  if (e.type === "polyline" && fieldId === "length") return null;
  return applyEntityField(e, fieldId, value);
}
