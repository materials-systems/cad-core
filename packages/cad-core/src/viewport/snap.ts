import { samplePill } from "../domain/ellipsePill";
import type {
  ArcEntity,
  CadDocument,
  CadEntity,
  SnapGuide,
  SnapKind,
  SnapResult,
  Vec2,
} from "../domain/types";
import { visibleEntities } from "../domain/document";

const GRID_MM = 5;
const EPS = 1e-9;
const SEG_EPS = 1e-8;

/** Priority: lower number wins when distances are close. */
const KIND_PRIORITY: Record<SnapKind, number> = {
  endpoint: 0,
  intersection: 1,
  midpoint: 2,
  center: 3,
  quadrant: 4,
  perpendicular: 5,
  collinear: 6,
  alignment: 7,
  nearest: 8,
  grid: 9,
};

type Seg = { a: Vec2; b: Vec2; id: string };
type Circ = {
  center: Vec2;
  radius: number;
  id: string;
  startAngle?: number;
  endAngle?: number;
  ccw?: boolean;
};
type AlignRef = { ref: Vec2; id?: string };
type ColInf = { a: Vec2; b: Vec2; id: string };

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function mid(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function copy(p: Vec2): Vec2 {
  return { x: p.x, y: p.y };
}

function rectCorners(origin: Vec2, width: number, height: number): Vec2[] {
  const p0 = origin;
  const p1 = { x: origin.x + width, y: origin.y };
  const p2 = { x: origin.x + width, y: origin.y + height };
  const p3 = { x: origin.x, y: origin.y + height };
  return [p0, p1, p2, p3];
}

function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return { ...a };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

function closestOnInfiniteLine(p: Vec2, a: Vec2, b: Vec2): Vec2 | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < EPS) return null;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * Foot of perpendicular from `from` to infinite line through a→b,
 * clamped to the segment. Returns null if segment is degenerate.
 */
function perpendicularFoot(from: Vec2, a: Vec2, b: Vec2): Vec2 | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return null;
  const t = ((from.x - a.x) * dx + (from.y - a.y) * dy) / len2;
  if (t < -0.02 || t > 1.02) return null;
  const clamped = Math.max(0, Math.min(1, t));
  return { x: a.x + clamped * dx, y: a.y + clamped * dy };
}

function normAngle(a: number): number {
  let x = a;
  while (x <= -Math.PI) x += Math.PI * 2;
  while (x > Math.PI) x -= Math.PI * 2;
  return x;
}

function isAngleOnArc(
  ang: number,
  start: number,
  end: number,
  ccw: boolean,
): boolean {
  const a = normAngle(ang - start);
  let sweep = end - start;
  if (ccw) {
    while (sweep <= 0) sweep += Math.PI * 2;
    const t = a < 0 ? a + Math.PI * 2 : a;
    return t >= -1e-9 && t <= sweep + 1e-9;
  }
  while (sweep >= 0) sweep -= Math.PI * 2;
  const t = a > 0 ? a - Math.PI * 2 : a;
  return t <= 1e-9 && t >= sweep - 1e-9;
}

function pointOnCirc(c: Circ, p: Vec2): boolean {
  if (c.startAngle === undefined || c.endAngle === undefined) return true;
  const ang = Math.atan2(p.y - c.center.y, p.x - c.center.x);
  return isAngleOnArc(ang, c.startAngle, c.endAngle, c.ccw !== false);
}

function arcEndPoints(e: ArcEntity): { a: Vec2; b: Vec2 } {
  return {
    a: {
      x: e.center.x + Math.cos(e.startAngle) * e.radius,
      y: e.center.y + Math.sin(e.startAngle) * e.radius,
    },
    b: {
      x: e.center.x + Math.cos(e.endAngle) * e.radius,
      y: e.center.y + Math.sin(e.endAngle) * e.radius,
    },
  };
}

function arcMidpoint(e: ArcEntity): Vec2 {
  let sweep = e.endAngle - e.startAngle;
  if (e.ccw) {
    while (sweep <= 0) sweep += Math.PI * 2;
  } else {
    while (sweep >= 0) sweep -= Math.PI * 2;
  }
  const midAng = e.startAngle + sweep / 2;
  return {
    x: e.center.x + Math.cos(midAng) * e.radius,
    y: e.center.y + Math.sin(midAng) * e.radius,
  };
}

function bulgeToArc(
  a: Vec2,
  b: Vec2,
  bulge: number,
): Circ | null {
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-12) return null;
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
  const center = { x: mx + nx * h * side, y: my + ny * h * side };
  return {
    center,
    radius: Math.abs(radius),
    id: "",
    startAngle: Math.atan2(a.y - center.y, a.x - center.x),
    endAngle: Math.atan2(b.y - center.y, b.x - center.x),
    ccw: bulge >= 0,
  };
}

function segmentSegmentIntersection(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): Vec2 | null {
  const den =
    (a1.x - a2.x) * (b1.y - b2.y) - (a1.y - a2.y) * (b1.x - b2.x);
  if (Math.abs(den) < EPS) return null;
  const t =
    ((a1.x - b1.x) * (b1.y - b2.y) - (a1.y - b1.y) * (b1.x - b2.x)) / den;
  const u =
    -((a1.x - a2.x) * (a1.y - b1.y) - (a1.y - a2.y) * (a1.x - b1.x)) / den;
  if (t < -SEG_EPS || t > 1 + SEG_EPS || u < -SEG_EPS || u > 1 + SEG_EPS) {
    return null;
  }
  return { x: a1.x + t * (a2.x - a1.x), y: a1.y + t * (a2.y - a1.y) };
}

function lineLineIntersection(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): Vec2 | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const det = dax * dby - day * dbx;
  if (Math.abs(det) < EPS) return null;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / det;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

function intersectLineHorizontal(a: Vec2, b: Vec2, y: number): Vec2 | null {
  const dy = b.y - a.y;
  if (Math.abs(dy) < EPS) return null;
  const t = (y - a.y) / dy;
  return { x: a.x + t * (b.x - a.x), y };
}

function intersectLineVertical(a: Vec2, b: Vec2, x: number): Vec2 | null {
  const dx = b.x - a.x;
  if (Math.abs(dx) < EPS) return null;
  const t = (x - a.x) / dx;
  return { x, y: a.y + t * (b.y - a.y) };
}

function segmentCircleIntersections(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  r: number,
): Vec2[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const A = dx * dx + dy * dy;
  if (A < EPS) return [];
  const B = 2 * (fx * dx + fy * dy);
  const C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < -1e-12) return [];
  const s = Math.sqrt(Math.max(0, disc));
  const out: Vec2[] = [];
  for (const t of [(-B - s) / (2 * A), (-B + s) / (2 * A)]) {
    if (t >= -SEG_EPS && t <= 1 + SEG_EPS) {
      out.push({ x: a.x + t * dx, y: a.y + t * dy });
    }
  }
  return out;
}

function circleCircleIntersections(
  c1: Vec2,
  r1: number,
  c2: Vec2,
  r2: number,
): Vec2[] {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const d = Math.hypot(dx, dy);
  if (d < EPS) return [];
  if (d > r1 + r2 + 1e-8) return [];
  if (d < Math.abs(r1 - r2) - 1e-8) return [];
  const aa = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h2 = r1 * r1 - aa * aa;
  const px = c1.x + (aa * dx) / d;
  const py = c1.y + (aa * dy) / d;
  if (h2 < 1e-12) return [{ x: px, y: py }];
  const h = Math.sqrt(Math.max(0, h2));
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  return [
    { x: px + rx, y: py + ry },
    { x: px - rx, y: py - ry },
  ];
}

function nearestOnCircle(world: Vec2, center: Vec2, radius: number): Vec2 | null {
  const d = dist(world, center);
  if (d < EPS) return null;
  return {
    x: center.x + ((world.x - center.x) / d) * radius,
    y: center.y + ((world.y - center.y) / d) * radius,
  };
}

function quadrants(center: Vec2, rx: number, ry: number): Vec2[] {
  return [
    { x: center.x + rx, y: center.y },
    { x: center.x, y: center.y + ry },
    { x: center.x - rx, y: center.y },
    { x: center.x, y: center.y - ry },
  ];
}

function guideLen(guides: SnapGuide[] | undefined): number {
  if (!guides || guides.length === 0) return 0;
  let s = 0;
  for (const g of guides) s += dist(g.from, g.to);
  return s;
}

function colGuide(col: ColInf, to: Vec2): SnapGuide {
  const from = dist(to, col.a) <= dist(to, col.b) ? col.a : col.b;
  return {
    from: copy(from),
    to: copy(to),
    kind: "collinear",
    sourcePoint: copy(from),
  };
}

function hGuide(h: AlignRef, to: Vec2): SnapGuide {
  return {
    from: copy(h.ref),
    to: copy(to),
    kind: "horizontal",
    sourcePoint: copy(h.ref),
  };
}

function vGuide(v: AlignRef, to: Vec2): SnapGuide {
  return {
    from: copy(v.ref),
    to: copy(to),
    kind: "vertical",
    sourcePoint: copy(v.ref),
  };
}

function collectGeometry(
  doc: CadDocument,
  ignore: Set<string> | null,
): { segs: Seg[]; circs: Circ[]; entities: CadEntity[] } {
  const segs: Seg[] = [];
  const circs: Circ[] = [];
  const entities: CadEntity[] = [];
  for (const e of visibleEntities(doc)) {
    if (ignore?.has(e.id)) continue;
    entities.push(e);
    if (e.type === "line") {
      segs.push({ a: e.start, b: e.end, id: e.id });
    } else if (e.type === "rect") {
      const c = rectCorners(e.origin, e.width, e.height);
      segs.push(
        { a: c[0]!, b: c[1]!, id: e.id },
        { a: c[1]!, b: c[2]!, id: e.id },
        { a: c[2]!, b: c[3]!, id: e.id },
        { a: c[3]!, b: c[0]!, id: e.id },
      );
    } else if (e.type === "dimension") {
      segs.push({ a: e.from, b: e.to, id: e.id });
    } else if (e.type === "polyline") {
      const verts = e.vertices;
      const n = e.closed ? verts.length : verts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = verts[i]!;
        const b = verts[(i + 1) % verts.length]!;
        const arc = bulgeToArc(a, b, a.bulge ?? 0);
        if (arc) {
          circs.push({ ...arc, id: e.id });
        } else {
          segs.push({ a, b, id: e.id });
        }
      }
    } else if (e.type === "circle") {
      circs.push({ center: e.center, radius: e.radius, id: e.id });
    } else if (e.type === "arc") {
      circs.push({
        center: e.center,
        radius: e.radius,
        id: e.id,
        startAngle: e.startAngle,
        endAngle: e.endAngle,
        ccw: e.ccw,
      });
    }
  }
  return { segs, circs, entities };
}

function collectAlignRefs(entities: CadEntity[], from?: Vec2): AlignRef[] {
  const refs: AlignRef[] = [];
  const push = (p: Vec2, id: string) => {
    refs.push({ ref: copy(p), id });
  };
  for (const e of entities) {
    if (e.type === "line") {
      push(e.start, e.id);
      push(e.end, e.id);
      push(mid(e.start, e.end), e.id);
    } else if (e.type === "rect") {
      const c = rectCorners(e.origin, e.width, e.height);
      for (const p of c) push(p, e.id);
      push(mid(c[0]!, c[1]!), e.id);
      push(mid(c[1]!, c[2]!), e.id);
      push(mid(c[2]!, c[3]!), e.id);
      push(mid(c[3]!, c[0]!), e.id);
      push(
        { x: e.origin.x + e.width / 2, y: e.origin.y + e.height / 2 },
        e.id,
      );
    } else if (e.type === "circle" || e.type === "ellipse") {
      push(e.center, e.id);
    } else if (e.type === "arc") {
      push(e.center, e.id);
      const ends = arcEndPoints(e);
      push(ends.a, e.id);
      push(ends.b, e.id);
      push(arcMidpoint(e), e.id);
    } else if (e.type === "pill") {
      push(
        { x: e.origin.x + e.width / 2, y: e.origin.y + e.height / 2 },
        e.id,
      );
    } else if (e.type === "dimension") {
      push(e.from, e.id);
      push(e.to, e.id);
      push(mid(e.from, e.to), e.id);
    } else if (e.type === "gdtFrame" || e.type === "datumTag") {
      push(e.origin, e.id);
    } else if (e.type === "polyline") {
      for (const v of e.vertices) push(v, e.id);
      const verts = e.vertices;
      const n = e.closed ? verts.length : verts.length - 1;
      for (let i = 0; i < n; i++) {
        push(mid(verts[i]!, verts[(i + 1) % verts.length]!), e.id);
      }
    } else if (e.type === "spline") {
      const pts = e.controlPoints;
      if (pts[0]) push(pts[0], e.id);
      const last = pts[pts.length - 1];
      if (last && pts.length > 1) push(last, e.id);
    }
  }
  if (from) refs.push({ ref: copy(from) });
  return refs;
}

export function snapPoint(
  world: Vec2,
  doc: CadDocument,
  scale: number,
  opts: {
    grid: boolean;
    ortho: boolean;
    objectSnap?: boolean;
    from?: Vec2;
    /** Skip object snaps on these entities (the one being dragged). */
    ignoreIds?: readonly string[];
  },
): SnapResult {
  const objectSnap = opts.objectSnap !== false;
  const threshold = 10 / scale; // 10px in world mm
  let best: SnapResult | null = null;
  let bestScore = Infinity;

  const consider = (
    point: Vec2,
    kind: SnapKind,
    entityId?: string,
    guides?: SnapGuide[],
  ) => {
    const d = dist(world, point);
    if (d > threshold) return;
    const score =
      d + KIND_PRIORITY[kind] * (2 / scale) + guideLen(guides) * 1e-6;
    if (score < bestScore) {
      bestScore = score;
      const g =
        guides && guides.length > 0
          ? guides.filter((x) => dist(x.from, x.to) > 1e-9)
          : undefined;
      best = {
        point: copy(point),
        kind,
        entityId,
        ...(g && g.length > 0 ? { guides: g } : {}),
      };
    }
  };

  const ignore = opts.ignoreIds ? new Set(opts.ignoreIds) : null;

  if (objectSnap) {
    const { segs, circs, entities } = collectGeometry(doc, ignore);

    for (const e of entities) {
      if (e.type === "line") {
        consider(e.start, "endpoint", e.id);
        consider(e.end, "endpoint", e.id);
        consider(mid(e.start, e.end), "midpoint", e.id);
        consider(closestOnSegment(world, e.start, e.end), "nearest", e.id);
      } else if (e.type === "rect") {
        const c = rectCorners(e.origin, e.width, e.height);
        for (const p of c) consider(p, "endpoint", e.id);
        consider(mid(c[0]!, c[1]!), "midpoint", e.id);
        consider(mid(c[1]!, c[2]!), "midpoint", e.id);
        consider(mid(c[2]!, c[3]!), "midpoint", e.id);
        consider(mid(c[3]!, c[0]!), "midpoint", e.id);
        consider(
          { x: e.origin.x + e.width / 2, y: e.origin.y + e.height / 2 },
          "center",
          e.id,
        );
        for (let i = 0; i < 4; i++) {
          consider(
            closestOnSegment(world, c[i]!, c[(i + 1) % 4]!),
            "nearest",
            e.id,
          );
        }
      } else if (e.type === "circle") {
        consider(e.center, "center", e.id);
        for (const q of quadrants(e.center, e.radius, e.radius)) {
          consider(q, "quadrant", e.id);
        }
        const n = nearestOnCircle(world, e.center, e.radius);
        if (n) consider(n, "nearest", e.id);
      } else if (e.type === "ellipse") {
        consider(e.center, "center", e.id);
        for (const q of quadrants(e.center, e.radiusX, e.radiusY)) {
          consider(q, "quadrant", e.id);
        }
        const ang = Math.atan2(
          (world.y - e.center.y) / Math.max(Math.abs(e.radiusY), 1e-9),
          (world.x - e.center.x) / Math.max(Math.abs(e.radiusX), 1e-9),
        );
        consider(
          {
            x: e.center.x + Math.cos(ang) * e.radiusX,
            y: e.center.y + Math.sin(ang) * e.radiusY,
          },
          "nearest",
          e.id,
        );
      } else if (e.type === "pill") {
        consider(e.origin, "endpoint", e.id);
        consider(
          { x: e.origin.x + e.width / 2, y: e.origin.y + e.height / 2 },
          "center",
          e.id,
        );
        const ring = samplePill(e.origin, e.width, e.height, 12);
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!;
          const b = ring[(i + 1) % ring.length]!;
          consider(closestOnSegment(world, a, b), "nearest", e.id);
        }
      } else if (e.type === "dimension") {
        consider(e.from, "endpoint", e.id);
        consider(e.to, "endpoint", e.id);
      } else if (e.type === "gdtFrame" || e.type === "datumTag") {
        consider(e.origin, "endpoint", e.id);
      } else if (e.type === "polyline") {
        for (const v of e.vertices) consider(v, "endpoint", e.id);
        const verts = e.vertices;
        const n = e.closed ? verts.length : verts.length - 1;
        for (let i = 0; i < n; i++) {
          const a = verts[i]!;
          const b = verts[(i + 1) % verts.length]!;
          consider(mid(a, b), "midpoint", e.id);
          consider(closestOnSegment(world, a, b), "nearest", e.id);
        }
      } else if (e.type === "arc") {
        consider(e.center, "center", e.id);
        const ends = arcEndPoints(e);
        consider(ends.a, "endpoint", e.id);
        consider(ends.b, "endpoint", e.id);
        consider(arcMidpoint(e), "midpoint", e.id);
        for (const q of quadrants(e.center, e.radius, e.radius)) {
          if (pointOnCirc({ ...e, id: e.id }, q)) consider(q, "quadrant", e.id);
        }
        const n = nearestOnCircle(world, e.center, e.radius);
        if (n && pointOnCirc({ ...e, id: e.id }, n)) consider(n, "nearest", e.id);
      } else if (e.type === "spline") {
        const pts = e.controlPoints;
        if (pts[0]) consider(pts[0], "endpoint", e.id);
        const last = pts[pts.length - 1];
        if (last && pts.length > 1) consider(last, "endpoint", e.id);
      }
    }

    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const hit = segmentSegmentIntersection(
          segs[i]!.a,
          segs[i]!.b,
          segs[j]!.a,
          segs[j]!.b,
        );
        if (hit) consider(hit, "intersection", segs[i]!.id);
      }
    }
    for (const seg of segs) {
      for (const c of circs) {
        for (const hit of segmentCircleIntersections(
          seg.a,
          seg.b,
          c.center,
          c.radius,
        )) {
          if (pointOnCirc(c, hit)) consider(hit, "intersection", c.id);
        }
      }
    }
    for (let i = 0; i < circs.length; i++) {
      for (let j = i + 1; j < circs.length; j++) {
        const a = circs[i]!;
        const b = circs[j]!;
        for (const hit of circleCircleIntersections(
          a.center,
          a.radius,
          b.center,
          b.radius,
        )) {
          if (pointOnCirc(a, hit) && pointOnCirc(b, hit)) {
            consider(hit, "intersection", a.id);
          }
        }
      }
    }

    if (opts.from) {
      for (const seg of segs) {
        const foot = perpendicularFoot(opts.from, seg.a, seg.b);
        if (!foot) continue;
        consider(foot, "perpendicular", seg.id, [
          {
            from: copy(opts.from),
            to: copy(foot),
            kind: "perpendicular",
            sourcePoint: copy(opts.from),
          },
        ]);
      }
    }

    const cols: ColInf[] = [];
    for (const seg of segs) {
      const foot = closestOnInfiniteLine(world, seg.a, seg.b);
      if (foot && dist(world, foot) <= threshold) {
        cols.push({ a: seg.a, b: seg.b, id: seg.id });
      }
    }

    const hs: AlignRef[] = [];
    const vs: AlignRef[] = [];
    for (const r of collectAlignRefs(entities, opts.from)) {
      if (Math.abs(world.y - r.ref.y) <= threshold) hs.push(r);
      if (Math.abs(world.x - r.ref.x) <= threshold) vs.push(r);
    }

    let dualHit = false;
    const considerDual = (
      point: Vec2,
      kind: SnapKind,
      entityId: string | undefined,
      guides: SnapGuide[],
    ) => {
      if (dist(world, point) > threshold) return;
      dualHit = true;
      consider(point, kind, entityId, guides);
    };

    for (const h of hs) {
      for (const v of vs) {
        const pt = { x: v.ref.x, y: h.ref.y };
        considerDual(pt, "alignment", v.id ?? h.id, [
          hGuide(h, pt),
          vGuide(v, pt),
        ]);
      }
    }
    for (const col of cols) {
      for (const h of hs) {
        const pt = intersectLineHorizontal(col.a, col.b, h.ref.y);
        if (!pt) continue;
        considerDual(pt, "collinear", col.id, [
          colGuide(col, pt),
          hGuide(h, pt),
        ]);
      }
      for (const v of vs) {
        const pt = intersectLineVertical(col.a, col.b, v.ref.x);
        if (!pt) continue;
        considerDual(pt, "collinear", col.id, [
          colGuide(col, pt),
          vGuide(v, pt),
        ]);
      }
    }
    for (let i = 0; i < cols.length; i++) {
      for (let j = i + 1; j < cols.length; j++) {
        const a = cols[i]!;
        const b = cols[j]!;
        const pt = lineLineIntersection(a.a, a.b, b.a, b.b);
        if (!pt) continue;
        considerDual(pt, "collinear", a.id, [
          colGuide(a, pt),
          colGuide(b, pt),
        ]);
      }
    }

    if (!dualHit) {
      for (const col of cols) {
        const foot = closestOnInfiniteLine(world, col.a, col.b);
        if (!foot) continue;
        consider(foot, "collinear", col.id, [colGuide(col, foot)]);
      }
      for (const h of hs) {
        const pt = { x: world.x, y: h.ref.y };
        consider(pt, "alignment", h.id, [hGuide(h, pt)]);
      }
      for (const v of vs) {
        const pt = { x: v.ref.x, y: world.y };
        consider(pt, "alignment", v.id, [vGuide(v, pt)]);
      }
    }
  }

  if (best) return best;

  let point = { ...world };
  if (opts.ortho && opts.from) {
    const dx = Math.abs(world.x - opts.from.x);
    const dy = Math.abs(world.y - opts.from.y);
    if (dx > dy) point = { x: world.x, y: opts.from.y };
    else point = { x: opts.from.x, y: world.y };
  }

  if (opts.grid) {
    point = {
      x: Math.round(point.x / GRID_MM) * GRID_MM,
      y: Math.round(point.y / GRID_MM) * GRID_MM,
    };
    return { point, kind: "grid" };
  }

  return { point, kind: "grid" };
}

export const GRID_SIZE_MM = GRID_MM;

export function snapKindLabel(kind: SnapKind): string {
  switch (kind) {
    case "endpoint":
      return "END";
    case "midpoint":
      return "MID";
    case "center":
      return "CEN";
    case "quadrant":
      return "QUA";
    case "intersection":
      return "INT";
    case "collinear":
      return "COL";
    case "alignment":
      return "ALN";
    case "nearest":
      return "NEA";
    case "perpendicular":
      return "PER";
    case "grid":
      return "GRID";
  }
}
