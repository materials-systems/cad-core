/**
 * Inspector value parse/apply and 2D edit-handle geometry.
 * Pure functions — the store still commits through updateEntity + constraints.
 */

import { setPoint } from "./points";
import { translateEntity } from "../tools/transformEntities";
import type { CadEntity, Unit, Vec2 } from "./types";

/** Lengths / radii / sizes below this are treated as degenerate. */
export const MIN_SIZE_MM = 1e-4;

export type EntityFieldKind = "length" | "signed" | "angle" | "raw";

export type EntityField = {
  id: string;
  label: string;
  kind: EntityFieldKind;
  /** mm (length/signed), degrees (angle), or unitless (raw). */
  value: number;
};

export type EditHandleKind =
  | "point"
  | "body"
  | "radius"
  | "rx"
  | "ry"
  | "corner"
  | "edge";

export type EditHandle = {
  id: string;
  entityId: string;
  kind: EditHandleKind;
  /** Named point role (`start`, `v2`, …) or corner/edge index as string. */
  role: string;
  at: Vec2;
  /** CSS cursor while hovering / dragging. */
  cursor: string;
};

function mid(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function hypotVec(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function dirOrX(from: Vec2, to: Vec2): Vec2 {
  const len = hypotVec(from, to);
  if (len < MIN_SIZE_MM) return { x: 1, y: 0 };
  return { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
}

export function unitToMm(value: number, unit: Unit): number {
  if (unit === "cm") return value * 10;
  if (unit === "m") return value * 1000;
  return value;
}

export function mmToUnit(mm: number, unit: Unit): number {
  if (unit === "cm") return mm / 10;
  if (unit === "m") return mm / 1000;
  return mm;
}

const UNIT_SUFFIX = /^(mm|cm|m)$/i;

/**
 * Parse a typed inspector value.
 * Bare numbers use `unit`. An optional `mm`/`cm`/`m` suffix overrides.
 * Returns document millimetres for length/signed; degrees for angle; raw otherwise.
 */
export function parseFieldInput(
  raw: string,
  kind: EntityFieldKind,
  unit: Unit,
): number | null {
  const s = raw.trim().replace(/,/g, ".");
  if (!s) return null;

  if (kind === "angle" || kind === "raw") {
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return n;
  }

  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|m)?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const suffix = m[2];
  const src: Unit =
    suffix && UNIT_SUFFIX.test(suffix) ? (suffix.toLowerCase() as Unit) : unit;
  const mm = unitToMm(n, src);
  if (!Number.isFinite(mm)) return null;
  if (kind === "length" && mm <= 0) return null;
  return mm;
}

export function formatFieldValue(
  value: number,
  kind: EntityFieldKind,
  unit: Unit,
): string {
  if (kind === "angle") return value.toFixed(1);
  if (kind === "raw") {
    if (Math.abs(value) < 1e-12) return "0";
    return String(Number(value.toFixed(4)));
  }
  return mmToUnit(value, unit).toFixed(2);
}

function normalizeAabb(
  origin: Vec2,
  width: number,
  height: number,
): { origin: Vec2; width: number; height: number } | null {
  const x0 = width >= 0 ? origin.x : origin.x + width;
  const y0 = height >= 0 ? origin.y : origin.y + height;
  const w = Math.abs(width);
  const h = Math.abs(height);
  if (w < MIN_SIZE_MM || h < MIN_SIZE_MM) return null;
  return { origin: { x: x0, y: y0 }, width: w, height: h };
}

/** Scale a line to `lengthMm`, keeping start fixed. */
export function setLineLength(
  start: Vec2,
  end: Vec2,
  lengthMm: number,
): { start: Vec2; end: Vec2 } | null {
  if (!(lengthMm > 0)) return null;
  const d = dirOrX(start, end);
  return {
    start: { ...start },
    end: { x: start.x + d.x * lengthMm, y: start.y + d.y * lengthMm },
  };
}

/** Resize AABB by dragging corner 0=min, 1=maxX/minY, 2=max, 3=minX/maxY. */
export function resizeAabbCorner(
  origin: Vec2,
  width: number,
  height: number,
  corner: number,
  p: Vec2,
): { origin: Vec2; width: number; height: number } | null {
  const x0 = origin.x;
  const y0 = origin.y;
  const x1 = origin.x + width;
  const y1 = origin.y + height;
  let nx0 = x0;
  let ny0 = y0;
  let nx1 = x1;
  let ny1 = y1;
  if (corner === 0) {
    nx0 = p.x;
    ny0 = p.y;
  } else if (corner === 1) {
    nx1 = p.x;
    ny0 = p.y;
  } else if (corner === 2) {
    nx1 = p.x;
    ny1 = p.y;
  } else if (corner === 3) {
    nx0 = p.x;
    ny1 = p.y;
  } else {
    return null;
  }
  return normalizeAabb({ x: nx0, y: ny0 }, nx1 - nx0, ny1 - ny0);
}

/** Resize AABB by dragging edge midpoint 0=minY, 1=maxX, 2=maxY, 3=minX. */
export function resizeAabbEdge(
  origin: Vec2,
  width: number,
  height: number,
  edge: number,
  p: Vec2,
): { origin: Vec2; width: number; height: number } | null {
  const x0 = origin.x;
  const y0 = origin.y;
  const x1 = origin.x + width;
  const y1 = origin.y + height;
  let nx0 = x0;
  let ny0 = y0;
  let nx1 = x1;
  let ny1 = y1;
  if (edge === 0) ny0 = p.y;
  else if (edge === 1) nx1 = p.x;
  else if (edge === 2) ny1 = p.y;
  else if (edge === 3) nx0 = p.x;
  else return null;
  return normalizeAabb({ x: nx0, y: ny0 }, nx1 - nx0, ny1 - ny0);
}

function pillLongShort(width: number, height: number): {
  length: number;
  slot: number;
  horizontal: boolean;
} {
  const w = Math.abs(width);
  const h = Math.abs(height);
  const horizontal = w >= h;
  return {
    length: horizontal ? w : h,
    slot: horizontal ? h : w,
    horizontal,
  };
}

function applyPillLength(
  e: Extract<CadEntity, { type: "pill" }>,
  lengthMm: number,
): CadEntity | null {
  if (!(lengthMm > 0)) return null;
  const { horizontal } = pillLongShort(e.width, e.height);
  const next = horizontal
    ? normalizeAabb(e.origin, lengthMm, e.height)
    : normalizeAabb(e.origin, e.width, lengthMm);
  if (!next) return null;
  return { ...e, ...next };
}

function applyPillSlot(
  e: Extract<CadEntity, { type: "pill" }>,
  slotMm: number,
): CadEntity | null {
  if (!(slotMm > 0)) return null;
  const { horizontal } = pillLongShort(e.width, e.height);
  const next = horizontal
    ? normalizeAabb(e.origin, e.width, slotMm)
    : normalizeAabb(e.origin, slotMm, e.height);
  if (!next) return null;
  return { ...e, ...next };
}

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function rad(d: number): number {
  return (d * Math.PI) / 180;
}

export function entityCentroid(e: CadEntity): Vec2 {
  switch (e.type) {
    case "line":
      return mid(e.start, e.end);
    case "rect":
      return {
        x: e.origin.x + e.width / 2,
        y: e.origin.y + e.height / 2,
      };
    case "circle":
    case "ellipse":
    case "arc":
      return { ...e.center };
    case "pill":
      return {
        x: e.origin.x + e.width / 2,
        y: e.origin.y + e.height / 2,
      };
    case "dimension":
      return mid(e.from, e.to);
    case "gdtFrame":
    case "datumTag":
    case "text":
      return { ...e.origin };
    case "polyline": {
      if (e.vertices.length === 0) return { x: 0, y: 0 };
      let sx = 0;
      let sy = 0;
      for (const v of e.vertices) {
        sx += v.x;
        sy += v.y;
      }
      return { x: sx / e.vertices.length, y: sy / e.vertices.length };
    }
    case "spline": {
      if (e.controlPoints.length === 0) return { x: 0, y: 0 };
      let sx = 0;
      let sy = 0;
      for (const p of e.controlPoints) {
        sx += p.x;
        sy += p.y;
      }
      return {
        x: sx / e.controlPoints.length,
        y: sy / e.controlPoints.length,
      };
    }
  }
}

function aabbCorners(origin: Vec2, width: number, height: number): Vec2[] {
  const x0 = origin.x;
  const y0 = origin.y;
  const x1 = origin.x + width;
  const y1 = origin.y + height;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function aabbEdges(origin: Vec2, width: number, height: number): Vec2[] {
  const c = aabbCorners(origin, width, height);
  return [mid(c[0]!, c[1]!), mid(c[1]!, c[2]!), mid(c[2]!, c[3]!), mid(c[3]!, c[0]!)];
}

const CORNER_CURSOR = ["nesw-resize", "nwse-resize", "nesw-resize", "nwse-resize"];
const EDGE_CURSOR = ["ns-resize", "ew-resize", "ns-resize", "ew-resize"];

/** Inspector fields for a selected sketch entity (values in mm / degrees). */
export function fieldsForEntity(e: CadEntity): EntityField[] {
  switch (e.type) {
    case "line":
      return [
        { id: "length", label: "Length", kind: "length", value: hypotVec(e.start, e.end) },
        { id: "startX", label: "Start X", kind: "signed", value: e.start.x },
        { id: "startY", label: "Start Y", kind: "signed", value: e.start.y },
        { id: "endX", label: "End X", kind: "signed", value: e.end.x },
        { id: "endY", label: "End Y", kind: "signed", value: e.end.y },
      ];
    case "rect":
      return [
        { id: "width", label: "Width", kind: "length", value: Math.abs(e.width) },
        { id: "height", label: "Height", kind: "length", value: Math.abs(e.height) },
        { id: "originX", label: "X", kind: "signed", value: e.origin.x },
        { id: "originY", label: "Y", kind: "signed", value: e.origin.y },
      ];
    case "circle":
      return [
        { id: "radius", label: "Radius", kind: "length", value: e.radius },
        { id: "diameter", label: "Diameter", kind: "length", value: e.radius * 2 },
        { id: "centerX", label: "Centre X", kind: "signed", value: e.center.x },
        { id: "centerY", label: "Centre Y", kind: "signed", value: e.center.y },
      ];
    case "ellipse":
      return [
        { id: "radiusX", label: "Radius X", kind: "length", value: e.radiusX },
        { id: "radiusY", label: "Radius Y", kind: "length", value: e.radiusY },
        { id: "centerX", label: "Centre X", kind: "signed", value: e.center.x },
        { id: "centerY", label: "Centre Y", kind: "signed", value: e.center.y },
      ];
    case "pill": {
      const { length, slot } = pillLongShort(e.width, e.height);
      return [
        { id: "length", label: "Length", kind: "length", value: length },
        { id: "slot", label: "Width", kind: "length", value: slot },
        { id: "originX", label: "X", kind: "signed", value: e.origin.x },
        { id: "originY", label: "Y", kind: "signed", value: e.origin.y },
      ];
    }
    case "arc":
      return [
        { id: "radius", label: "Radius", kind: "length", value: e.radius },
        {
          id: "startAngle",
          label: "Start °",
          kind: "angle",
          value: deg(e.startAngle),
        },
        { id: "endAngle", label: "End °", kind: "angle", value: deg(e.endAngle) },
        { id: "centerX", label: "Centre X", kind: "signed", value: e.center.x },
        { id: "centerY", label: "Centre Y", kind: "signed", value: e.center.y },
      ];
    case "dimension":
      return [
        {
          id: "length",
          label: "Length",
          kind: "length",
          value: hypotVec(e.from, e.to),
        },
        { id: "offset", label: "Offset", kind: "signed", value: e.offset },
      ];
    case "gdtFrame":
      return [
        { id: "originX", label: "X", kind: "signed", value: e.origin.x },
        { id: "originY", label: "Y", kind: "signed", value: e.origin.y },
        {
          id: "heightMm",
          label: "Height",
          kind: "length",
          value: e.heightMm ?? 7,
        },
        {
          id: "rotationDeg",
          label: "Rotation",
          kind: "angle",
          value: e.rotationDeg ?? 0,
        },
      ];
    case "datumTag":
      return [
        { id: "originX", label: "X", kind: "signed", value: e.origin.x },
        { id: "originY", label: "Y", kind: "signed", value: e.origin.y },
        {
          id: "heightMm",
          label: "Height",
          kind: "length",
          value: e.heightMm ?? 7,
        },
        {
          id: "rotationDeg",
          label: "Rotation",
          kind: "angle",
          value: e.rotationDeg ?? 0,
        },
      ];
    case "text":
      return [
        { id: "originX", label: "X", kind: "signed", value: e.origin.x },
        { id: "originY", label: "Y", kind: "signed", value: e.origin.y },
        { id: "heightMm", label: "Height", kind: "length", value: e.heightMm },
      ];
    case "polyline":
      return e.vertices.flatMap((v, i) => {
        const fields: EntityField[] = [
          { id: `v${i}x`, label: `V${i} X`, kind: "signed", value: v.x },
          { id: `v${i}y`, label: `V${i} Y`, kind: "signed", value: v.y },
        ];
        const isLast = i === e.vertices.length - 1;
        if (!(isLast && !e.closed)) {
          fields.push({
            id: `v${i}bulge`,
            label: `V${i} bulge`,
            kind: "raw",
            value: v.bulge ?? 0,
          });
        }
        return fields;
      });
    case "spline":
      return e.controlPoints.flatMap((p, i) => [
        { id: `p${i}x`, label: `P${i} X`, kind: "signed", value: p.x },
        { id: `p${i}y`, label: `P${i} Y`, kind: "signed", value: p.y },
      ]);
  }
}

/**
 * Apply one parsed inspector value. Returns null when the value is invalid
 * for this field (caller must leave the entity unchanged).
 */
export function applyEntityField(
  e: CadEntity,
  fieldId: string,
  value: number,
): CadEntity | null {
  if (!Number.isFinite(value)) return null;

  switch (e.type) {
    case "line": {
      if (fieldId === "length") {
        const next = setLineLength(e.start, e.end, value);
        return next ? { ...e, ...next } : null;
      }
      if (fieldId === "startX") return { ...e, start: { ...e.start, x: value } };
      if (fieldId === "startY") return { ...e, start: { ...e.start, y: value } };
      if (fieldId === "endX") return { ...e, end: { ...e.end, x: value } };
      if (fieldId === "endY") return { ...e, end: { ...e.end, y: value } };
      return null;
    }
    case "rect": {
      if (fieldId === "width") {
        const next = normalizeAabb(e.origin, value, e.height);
        return next ? { ...e, ...next } : null;
      }
      if (fieldId === "height") {
        const next = normalizeAabb(e.origin, e.width, value);
        return next ? { ...e, ...next } : null;
      }
      if (fieldId === "originX") return { ...e, origin: { ...e.origin, x: value } };
      if (fieldId === "originY") return { ...e, origin: { ...e.origin, y: value } };
      return null;
    }
    case "circle": {
      if (fieldId === "radius") {
        if (value <= 0) return null;
        return { ...e, radius: value };
      }
      if (fieldId === "diameter") {
        if (value <= 0) return null;
        return { ...e, radius: value / 2 };
      }
      if (fieldId === "centerX") return { ...e, center: { ...e.center, x: value } };
      if (fieldId === "centerY") return { ...e, center: { ...e.center, y: value } };
      return null;
    }
    case "ellipse": {
      if (fieldId === "radiusX") {
        if (value <= 0) return null;
        return { ...e, radiusX: value };
      }
      if (fieldId === "radiusY") {
        if (value <= 0) return null;
        return { ...e, radiusY: value };
      }
      if (fieldId === "centerX") return { ...e, center: { ...e.center, x: value } };
      if (fieldId === "centerY") return { ...e, center: { ...e.center, y: value } };
      return null;
    }
    case "pill": {
      if (fieldId === "length") return applyPillLength(e, value);
      if (fieldId === "slot") return applyPillSlot(e, value);
      if (fieldId === "originX") return { ...e, origin: { ...e.origin, x: value } };
      if (fieldId === "originY") return { ...e, origin: { ...e.origin, y: value } };
      return null;
    }
    case "arc": {
      if (fieldId === "radius") {
        if (value <= 0) return null;
        return { ...e, radius: value };
      }
      if (fieldId === "startAngle") return { ...e, startAngle: rad(value) };
      if (fieldId === "endAngle") return { ...e, endAngle: rad(value) };
      if (fieldId === "centerX") return { ...e, center: { ...e.center, x: value } };
      if (fieldId === "centerY") return { ...e, center: { ...e.center, y: value } };
      return null;
    }
    case "dimension": {
      if (fieldId === "length") {
        const next = setLineLength(e.from, e.to, value);
        return next ? { ...e, from: next.start, to: next.end } : null;
      }
      if (fieldId === "offset") return { ...e, offset: value };
      return null;
    }
    case "gdtFrame": {
      if (fieldId === "originX") return { ...e, origin: { ...e.origin, x: value } };
      if (fieldId === "originY") return { ...e, origin: { ...e.origin, y: value } };
      if (fieldId === "value") {
        if (value <= 0) return null;
        return { ...e, value };
      }
      if (fieldId === "heightMm") {
        if (value <= 0) return null;
        return { ...e, heightMm: value };
      }
      if (fieldId === "rotationDeg") return { ...e, rotationDeg: value };
      return null;
    }
    case "datumTag": {
      if (fieldId === "originX") return { ...e, origin: { ...e.origin, x: value } };
      if (fieldId === "originY") return { ...e, origin: { ...e.origin, y: value } };
      if (fieldId === "heightMm") {
        if (value <= 0) return null;
        return { ...e, heightMm: value };
      }
      if (fieldId === "rotationDeg") return { ...e, rotationDeg: value };
      return null;
    }
    case "text": {
      if (fieldId === "originX") return { ...e, origin: { ...e.origin, x: value } };
      if (fieldId === "originY") return { ...e, origin: { ...e.origin, y: value } };
      if (fieldId === "heightMm") {
        if (value <= 0) return null;
        return { ...e, heightMm: value };
      }
      return null;
    }
    case "polyline": {
      const m = /^v(\d+)(x|y|bulge)$/.exec(fieldId);
      if (!m) return null;
      const i = Number(m[1]);
      if (i < 0 || i >= e.vertices.length) return null;
      const part = m[2];
      const vertices = e.vertices.map((v, idx) => {
        if (idx !== i) return v;
        if (part === "x") return { ...v, x: value };
        if (part === "y") return { ...v, y: value };
        const bulge = Math.abs(value) < 1e-12 ? undefined : value;
        return { ...v, bulge };
      });
      return { ...e, vertices };
    }
    case "spline": {
      const m = /^p(\d+)(x|y)$/.exec(fieldId);
      if (!m) return null;
      const i = Number(m[1]);
      if (i < 0 || i >= e.controlPoints.length) return null;
      const axis = m[2];
      const controlPoints = e.controlPoints.map((p, idx) =>
        idx === i
          ? axis === "x"
            ? { ...p, x: value }
            : { ...p, y: value }
          : p,
      );
      return { ...e, controlPoints };
    }
  }
}

function handle(
  e: CadEntity,
  id: string,
  kind: EditHandleKind,
  role: string,
  at: Vec2,
  cursor: string,
): EditHandle {
  return { id, entityId: e.id, kind, role, at, cursor };
}

/**
 * Drag handles for a selected entity. Specific handles are listed before
 * the body handle so hit-testing prefers corners / endpoints.
 */
export function handlesForEntity(e: CadEntity): EditHandle[] {
  const id = e.id;
  switch (e.type) {
    case "line":
      return [
        handle(e, `${id}:start`, "point", "start", e.start, "grab"),
        handle(e, `${id}:end`, "point", "end", e.end, "grab"),
        handle(e, `${id}:body`, "body", "body", mid(e.start, e.end), "move"),
      ];
    case "rect": {
      const corners = aabbCorners(e.origin, e.width, e.height);
      const edges = aabbEdges(e.origin, e.width, e.height);
      return [
        ...corners.map((at, i) =>
          handle(e, `${id}:c${i}`, "corner", String(i), at, CORNER_CURSOR[i]!),
        ),
        ...edges.map((at, i) =>
          handle(e, `${id}:e${i}`, "edge", String(i), at, EDGE_CURSOR[i]!),
        ),
        handle(e, `${id}:body`, "body", "body", entityCentroid(e), "move"),
      ];
    }
    case "circle":
      return [
        handle(e, `${id}:radius`, "radius", "radius", {
          x: e.center.x + e.radius,
          y: e.center.y,
        }, "ew-resize"),
        handle(e, `${id}:center`, "point", "center", e.center, "move"),
      ];
    case "ellipse":
      return [
        handle(e, `${id}:rx`, "rx", "rx", {
          x: e.center.x + e.radiusX,
          y: e.center.y,
        }, "ew-resize"),
        handle(e, `${id}:ry`, "ry", "ry", {
          x: e.center.x,
          y: e.center.y + e.radiusY,
        }, "ns-resize"),
        handle(e, `${id}:center`, "point", "center", e.center, "move"),
      ];
    case "pill": {
      const corners = aabbCorners(e.origin, e.width, e.height);
      const edges = aabbEdges(e.origin, e.width, e.height);
      return [
        ...corners.map((at, i) =>
          handle(e, `${id}:c${i}`, "corner", String(i), at, CORNER_CURSOR[i]!),
        ),
        ...edges.map((at, i) =>
          handle(e, `${id}:e${i}`, "edge", String(i), at, EDGE_CURSOR[i]!),
        ),
        handle(e, `${id}:body`, "body", "body", entityCentroid(e), "move"),
      ];
    }
    case "arc": {
      const start = {
        x: e.center.x + Math.cos(e.startAngle) * e.radius,
        y: e.center.y + Math.sin(e.startAngle) * e.radius,
      };
      const end = {
        x: e.center.x + Math.cos(e.endAngle) * e.radius,
        y: e.center.y + Math.sin(e.endAngle) * e.radius,
      };
      let sweep = e.endAngle - e.startAngle;
      if (e.ccw) {
        while (sweep <= 0) sweep += Math.PI * 2;
      } else {
        while (sweep >= 0) sweep -= Math.PI * 2;
      }
      const midA = e.startAngle + sweep / 2;
      const rim = {
        x: e.center.x + Math.cos(midA) * e.radius,
        y: e.center.y + Math.sin(midA) * e.radius,
      };
      return [
        handle(e, `${id}:start`, "point", "start", start, "grab"),
        handle(e, `${id}:end`, "point", "end", end, "grab"),
        handle(e, `${id}:radius`, "radius", "radius", rim, "ew-resize"),
        handle(e, `${id}:center`, "point", "center", e.center, "move"),
      ];
    }
    case "polyline":
      return e.vertices.map((v, i) =>
        handle(e, `${id}:v${i}`, "point", `v${i}`, { x: v.x, y: v.y }, "grab"),
      );
    case "spline":
      return e.controlPoints.map((p, i) =>
        handle(e, `${id}:p${i}`, "point", `v${i}`, p, "grab"),
      );
    case "dimension":
      return [
        handle(e, `${id}:from`, "point", "from", e.from, "grab"),
        handle(e, `${id}:to`, "point", "to", e.to, "grab"),
      ];
    case "gdtFrame":
    case "datumTag":
    case "text":
      return [handle(e, `${id}:origin`, "point", "origin", e.origin, "move")];
  }
}

export function hitHandle(
  handles: readonly EditHandle[],
  world: Vec2,
  toleranceMm: number,
): EditHandle | null {
  let best: EditHandle | null = null;
  let bestD = toleranceMm;
  for (const h of handles) {
    const d = Math.hypot(h.at.x - world.x, h.at.y - world.y);
    if (d <= bestD) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

function applyAabbResize(
  e: Extract<CadEntity, { type: "rect" | "pill" }>,
  kind: "corner" | "edge",
  index: number,
  p: Vec2,
): CadEntity | null {
  const next =
    kind === "corner"
      ? resizeAabbCorner(e.origin, e.width, e.height, index, p)
      : resizeAabbEdge(e.origin, e.width, e.height, index, p);
  if (!next) return null;
  return { ...e, ...next };
}

/**
 * Apply a handle drag. `origin` is the entity at pointer-down; `world` is
 * the current snapped pointer. `grab` is the pointer-down world point
 * (used for body translates). Returns null if the result would be degenerate.
 */
export function applyHandleDrag(
  origin: CadEntity,
  handle: EditHandle,
  world: Vec2,
  grab: Vec2,
): CadEntity | null {
  if (handle.kind === "body") {
    return translateEntity(origin, world.x - grab.x, world.y - grab.y);
  }

  if (handle.kind === "corner" || handle.kind === "edge") {
    if (origin.type !== "rect" && origin.type !== "pill") return null;
    const index = Number(handle.role);
    if (!Number.isInteger(index)) return null;
    return applyAabbResize(origin, handle.kind, index, world);
  }

  if (handle.kind === "radius") {
    if (origin.type === "circle" || origin.type === "arc") {
      const r = Math.hypot(world.x - origin.center.x, world.y - origin.center.y);
      if (r < MIN_SIZE_MM) return null;
      return { ...origin, radius: r };
    }
    return null;
  }

  if (handle.kind === "rx") {
    if (origin.type !== "ellipse") return null;
    const rx = Math.abs(world.x - origin.center.x);
    if (rx < MIN_SIZE_MM) return null;
    return { ...origin, radiusX: rx };
  }

  if (handle.kind === "ry") {
    if (origin.type !== "ellipse") return null;
    const ry = Math.abs(world.y - origin.center.y);
    if (ry < MIN_SIZE_MM) return null;
    return { ...origin, radiusY: ry };
  }

  // point handles
  if (origin.type === "arc" && (handle.role === "start" || handle.role === "end")) {
    const ang = Math.atan2(world.y - origin.center.y, world.x - origin.center.x);
    if (handle.role === "start") return { ...origin, startAngle: ang };
    return { ...origin, endAngle: ang };
  }

  return setPoint(origin, handle.role, world);
}

/** Snap `from` point for ortho while dragging this handle, if any. */
export function handleOrthoFrom(
  origin: CadEntity,
  handle: EditHandle,
): Vec2 | undefined {
  if (origin.type === "line") {
    if (handle.role === "start") return origin.end;
    if (handle.role === "end") return origin.start;
  }
  if (handle.kind === "radius" && (origin.type === "circle" || origin.type === "arc")) {
    return origin.center;
  }
  if (handle.kind === "body") return undefined;
  return handle.at;
}

export function handleLiveLabel(
  entity: CadEntity,
  handle: EditHandle,
  unit: Unit,
): string {
  const len = (mm: number) =>
    unit === "cm"
      ? `${(mm / 10).toFixed(2)} cm`
      : unit === "m"
        ? `${(mm / 1000).toFixed(4)} m`
        : `${mm.toFixed(2)} mm`;
  const xy = (p: Vec2) => `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`;

  if (handle.kind === "body") {
    const c = entityCentroid(entity);
    return `move ${xy(c)}`;
  }
  if (entity.type === "line") {
    if (handle.role === "start") return `start ${xy(entity.start)}`;
    if (handle.role === "end") return `end ${xy(entity.end)}`;
    return `L ${len(hypotVec(entity.start, entity.end))}`;
  }
  if (entity.type === "rect" || entity.type === "pill") {
    return `${len(Math.abs(entity.width))} × ${len(Math.abs(entity.height))}`;
  }
  if (entity.type === "circle") {
    if (handle.kind === "radius") return `r ${len(entity.radius)}`;
    return `centre ${xy(entity.center)}`;
  }
  if (entity.type === "ellipse") {
    if (handle.kind === "rx") return `rx ${len(entity.radiusX)}`;
    if (handle.kind === "ry") return `ry ${len(entity.radiusY)}`;
    return `centre ${xy(entity.center)}`;
  }
  if (entity.type === "arc") {
    if (handle.kind === "radius") return `r ${len(entity.radius)}`;
    if (handle.role === "start") return `start ${deg(entity.startAngle).toFixed(1)}°`;
    if (handle.role === "end") return `end ${deg(entity.endAngle).toFixed(1)}°`;
    return `centre ${xy(entity.center)}`;
  }
  if (entity.type === "dimension") {
    return len(hypotVec(entity.from, entity.to));
  }
  return xy(handle.at);
}

/** True when two entities are equal enough to skip a no-op undo step. */
export function entityGeomEqual(a: CadEntity, b: CadEntity): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
