import { samplePolylineVertices } from "./bulge";
import { visibleEntities } from "./document";
import { ellipseBounds, pillBounds } from "./ellipsePill";
import { gdtLayout } from "./gdt";
import { sheetExtentMm } from "./sheet";
import { sampleCatmullRom } from "./spline";
import type { CadDocument, CadEntity, Vec2 } from "./types";
import { DEFAULT_SHEET } from "./types";

export type Aabb = { minX: number; minY: number; maxX: number; maxY: number };

export function entityBounds(e: CadEntity): Aabb {
  switch (e.type) {
    case "line":
      return {
        minX: Math.min(e.start.x, e.end.x),
        minY: Math.min(e.start.y, e.end.y),
        maxX: Math.max(e.start.x, e.end.x),
        maxY: Math.max(e.start.y, e.end.y),
      };
    case "rect": {
      const x0 = e.origin.x;
      const y0 = e.origin.y;
      const x1 = e.origin.x + e.width;
      const y1 = e.origin.y + e.height;
      return {
        minX: Math.min(x0, x1),
        minY: Math.min(y0, y1),
        maxX: Math.max(x0, x1),
        maxY: Math.max(y0, y1),
      };
    }
    case "circle":
      return {
        minX: e.center.x - e.radius,
        minY: e.center.y - e.radius,
        maxX: e.center.x + e.radius,
        maxY: e.center.y + e.radius,
      };
    case "ellipse":
      return ellipseBounds(e);
    case "pill":
      return pillBounds(e);
    case "dimension":
      return {
        minX: Math.min(e.from.x, e.to.x),
        minY: Math.min(e.from.y, e.to.y) - Math.abs(e.offset),
        maxX: Math.max(e.from.x, e.to.x),
        maxY: Math.max(e.from.y, e.to.y) + Math.abs(e.offset),
      };
    case "gdtFrame":
    case "datumTag": {
      const b = gdtLayout(e).bounds;
      return {
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY,
      };
    }
    case "polyline": {
      const samples = samplePolylineVertices(e.vertices, e.closed, 32);
      const xs = samples.map((v) => v.x);
      const ys = samples.map((v) => v.y);
      if (xs.length === 0) {
        return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      return {
        minX: Math.min(...xs),
        minY: Math.min(...ys),
        maxX: Math.max(...xs),
        maxY: Math.max(...ys),
      };
    }
    case "arc":
      return {
        minX: e.center.x - e.radius,
        minY: e.center.y - e.radius,
        maxX: e.center.x + e.radius,
        maxY: e.center.y + e.radius,
      };
    case "text": {
      const w = e.content.length * e.heightMm * 0.6;
      return {
        minX: e.origin.x,
        minY: e.origin.y,
        maxX: e.origin.x + w,
        maxY: e.origin.y + e.heightMm,
      };
    }
    case "spline": {
      const samples = sampleCatmullRom(e.controlPoints, 12, !!e.closed);
      const xs = samples.map((v) => v.x);
      const ys = samples.map((v) => v.y);
      if (xs.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      return {
        minX: Math.min(...xs),
        minY: Math.min(...ys),
        maxX: Math.max(...xs),
        maxY: Math.max(...ys),
      };
    }
  }
}

export function aabbFromPoints(a: Vec2, b: Vec2): Aabb {
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  };
}

export function aabbIntersects(a: Aabb, b: Aabb): boolean {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}

export function unionAabb(a: Aabb, b: Aabb): Aabb {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

/** World AABB of visible entities, plus the sheet when in document mode. */
export function documentDrawingBounds(doc: CadDocument): Aabb | null {
  const ents = visibleEntities(doc);
  let box: Aabb | null = null;
  for (const e of ents) {
    const b = entityBounds(e);
    box = box ? unionAabb(box, b) : b;
  }
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  if (sheet.mode === "document") {
    const { width, height } = sheetExtentMm(
      sheet.size,
      sheet.orientation ?? "portrait",
    );
    const sheetBox: Aabb = { minX: 0, minY: 0, maxX: width, maxY: height };
    box = box ? unionAabb(box, sheetBox) : sheetBox;
  }
  return box;
}
