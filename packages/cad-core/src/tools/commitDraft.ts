import { nextDimensionOffset } from "../domain/dimensionDraw";
import { defaultDatumTag, defaultGdtFrame, isDatumLetter, normalizeDatumLetter } from "../domain/gdt";
import { newId } from "../domain/ids";
import type { CadEntity, ToolId, Vec2 } from "../domain/types";

/** Build entity from two world points for draw tools. */
export function entityFromTwoPoints(
  kind: ToolId,
  a: Vec2,
  b: Vec2,
  layerId: string,
  existing: CadEntity[] = [],
  opts?: { textContent?: string },
): CadEntity | null {
  switch (kind) {
    case "line":
      return {
        id: newId("ent"),
        type: "line",
        layerId,
        start: a,
        end: b,
      };
    case "rect":
      return {
        id: newId("ent"),
        type: "rect",
        layerId,
        origin: {
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
        },
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
      };
    case "circle":
      return {
        id: newId("ent"),
        type: "circle",
        layerId,
        center: a,
        radius: Math.hypot(b.x - a.x, b.y - a.y),
      };
    case "dimension":
      return {
        id: newId("ent"),
        type: "dimension",
        layerId,
        from: a,
        to: b,
        offset: nextDimensionOffset(existing, a, b),
      };
    case "text": {
      const content = opts?.textContent?.trim();
      if (!content) return null;
      return {
        id: newId("ent"),
        type: "text",
        layerId,
        origin: a,
        content,
        heightMm: 5,
      };
    }
    case "gdtFrame":
      return defaultGdtFrame(a, layerId, newId("ent"));
    case "datumTag": {
      const raw = opts?.textContent?.trim() ?? "A";
      const letter = isDatumLetter(raw) ? normalizeDatumLetter(raw) : "A";
      return defaultDatumTag(a, layerId, newId("ent"), letter);
    }
    default:
      return null;
  }
}

/**
 * Parse AutoCAD-ish numeric entry:
 * - `100` → length along current cursor direction (or angle 0 if no cursor)
 * - `100<45` → length 100 mm at 45° from +X (CCW)
 * - `<45` alone is invalid without length
 */
export function parseLengthAngle(
  raw: string,
): { length: number; angleDeg: number | null } | null {
  const s = raw.trim().replace(/\s+/g, "");
  if (!s) return null;

  const angled = /^(-?\d+(?:\.\d+)?)(?:<(-?\d+(?:\.\d+)?))?$/i.exec(s);
  if (!angled) return null;
  const length = Number(angled[1]);
  if (!Number.isFinite(length) || length === 0) return null;
  const angleDeg =
    angled[2] !== undefined ? Number(angled[2]) : null;
  if (angleDeg !== null && !Number.isFinite(angleDeg)) return null;
  return { length: Math.abs(length), angleDeg };
}

export function pointFromLengthAngle(
  origin: Vec2,
  length: number,
  angleDeg: number | null,
  toward: Vec2 | null,
): Vec2 {
  let angleRad: number;
  if (angleDeg !== null) {
    angleRad = (angleDeg * Math.PI) / 180;
  } else if (toward) {
    angleRad = Math.atan2(toward.y - origin.y, toward.x - origin.x);
  } else {
    angleRad = 0;
  }
  return {
    x: origin.x + Math.cos(angleRad) * length,
    y: origin.y + Math.sin(angleRad) * length,
  };
}

export function draftPrompt(
  tool: ToolId,
  pointCount: number,
): string {
  if (pointCount === 0) {
    switch (tool) {
      case "line":
        return "LINE: specify first point";
      case "rect":
        return "RECT: specify first corner";
      case "circle":
        return "CIRCLE / ELLIPSE / PILL: specify first point";
      case "arc":
        return "ARC: specify start point";
      case "polyline":
        return "PLINE: specify start point";
      case "spline":
        return "SPLINE: first control point (fit = Enter · 3-pt = three clicks)";
      case "text":
        return "TEXT: type content, then click insertion point";
      case "dimension":
        return "DIM: specify first point";
      case "gdtFrame":
        return "GD&T: click insertion point (edit characteristic in inspector)";
      case "datumTag":
        return "DATUM: type letter (optional), then click the triangle tip";
      case "move":
        return "MOVE: select entities (stays active), then base point";
      case "copy":
        return "COPY: select entities (stays active), then base point";
      case "rotate":
        return "ROTATE: select entities (stays active), then base point";
      case "mirror":
        return "MIRROR: select entities (stays active), then axis points";
      case "offset":
        return "OFFSET: select entities (stays active), then distance / side";
      case "trim":
        return "TRIM: drag dashed stroke across curves (rects/circles/splines explode to segments)";
      case "extend":
        return "EXTEND: drag line end — dashed preview; release to commit (click snaps to boundary)";
      case "group":
        return "GROUP: select 2+ entities, then Group";
      case "ungroup":
        return "UNGROUP: select a group, then Ungroup";
      case "array":
        return "ARRAY: select entities, enter cols rows, then two spacing points";
      case "union":
        return "UNION: select 2+ closed profiles, then run Union";
      case "difference":
        return "DIFFERENCE: select subject + clips, then run Difference";
      case "intersect":
        return "INTERSECT: select 2+ closed profiles, then run Intersect";
      case "xor":
        return "XOR: select 2+ closed profiles, then run XOR";
      case "coincident":
        return "COINCIDENT: pick first point";
      case "distance":
        return "DISTANCE: pick first point";
      case "horizontal":
        return "HORIZONTAL: pick a line";
      case "vertical":
        return "VERTICAL: pick a line";
      case "parallel":
        return "PARALLEL: pick first line";
      case "equal":
        return "EQUAL: pick first line";
      case "angle":
        return "ANGLE: pick first line";
      case "tangent":
        return "TANGENT: pick line or circle";
      default:
        return "Ready";
    }
  }
  switch (tool) {
    case "line":
      return "LINE: length [or length<angle] / second point";
    case "rect":
      return "RECT: opposite corner (or width as length)";
    case "circle":
      return "CIRCLE / ELLIPSE / PILL: second point (or radius number)";
    case "arc":
      return pointCount === 1
        ? "ARC: specify end point"
        : "ARC: specify point on arc";
    case "polyline":
      return "PLINE: next point (Enter / double-click finish · click near start to close)";
    case "spline":
      return pointCount < 2
        ? "SPLINE: next control point"
        : "SPLINE: next point (Enter finish · 3-pt commits at 3)";
    case "text":
      return "TEXT: placed";
    case "dimension":
      return "DIM: length [or length<angle] / second point";
    case "gdtFrame":
      return "GD&T: placed";
    case "datumTag":
      return "DATUM: placed";
    case "move":
      return "MOVE: second point / displacement";
    case "copy":
      return "COPY: second point / displacement";
    case "rotate":
      return "ROTATE: angle reference point";
    case "mirror":
      return "MIRROR: second point of mirror axis";
    case "array":
      return "ARRAY: second point for column spacing (or length<angle>)";
    case "coincident":
      return "COINCIDENT: pick second point";
    case "distance":
      return "DISTANCE: pick second point (uses current spacing)";
    case "parallel":
      return "PARALLEL: pick second line";
    case "equal":
      return "EQUAL: pick second line";
    case "angle":
      return "ANGLE: pick second line (uses current angle)";
    case "tangent":
      return "TANGENT: pick the other entity (line or circle)";
    default:
      return "Ready";
  }
}
