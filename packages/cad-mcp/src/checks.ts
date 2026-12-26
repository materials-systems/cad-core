import {
  runDrawingChecks,
  type CadDocument,
  type CadEntity,
  type CheckFinding,
  type CheckReport,
} from "@materialssystems/cad-core/headless";

export type Aabb = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type OutlineEntry = { id: string; type: CadEntity["type"] };

export type CheckSlice = {
  check: string;
  lookedAt: string;
  findings: CheckFinding[];
  couldNotCheck?: string;
};

export type OutlineCheck = {
  lookedAt: string;
  closed: OutlineEntry[];
  open: OutlineEntry[];
  nearlyClosed: CheckFinding[];
  couldNotCheck?: string;
};

export type BoundingBoxCheck = {
  lookedAt: string;
  box: Aabb | null;
  couldNotCheck?: string;
};

export type ThreeDCheck = {
  ran: false;
  couldNotCheck: string;
};

/**
 * Machine-readable report attached to every drawing operation.
 * 2D only; reuses cad-core `runDrawingChecks` (PR #4) and states
 * `couldNotCheck` whenever a named check did not run.
 */
export type OperationCheckReport = {
  outlines: OutlineCheck;
  boundingBox: BoundingBoxCheck;
  outOfSheet: CheckSlice;
  overlaps: CheckSlice;
  dimensionMismatch: CheckSlice;
  reports: CheckReport[];
  threeD: ThreeDCheck;
};

const THREE_D: ThreeDCheck = {
  ran: false,
  couldNotCheck: "3D checks are out of scope for this package",
};

function entityList(doc: CadDocument): CadEntity[] {
  return doc.entityOrder
    .map((id) => doc.entities[id])
    .filter((e): e is CadEntity => !!e);
}

function sliceFromReport(report: CheckReport | undefined, fallbackCheck: string): CheckSlice {
  if (!report) {
    return {
      check: fallbackCheck,
      lookedAt: "",
      findings: [],
      couldNotCheck: `Check "${fallbackCheck}" did not run`,
    };
  }
  return {
    check: report.check,
    lookedAt: report.lookedAt,
    findings: report.findings,
    ...(report.couldNotCheck ? { couldNotCheck: report.couldNotCheck } : {}),
  };
}

export function classifyOutline(entity: CadEntity): "closed" | "open" | "not-outline" {
  switch (entity.type) {
    case "circle":
    case "rect":
    case "ellipse":
    case "pill":
      return "closed";
    case "polyline":
    case "spline":
      return entity.closed ? "closed" : "open";
    case "line":
    case "arc":
      return "open";
    default:
      return "not-outline";
  }
}

function unionAabb(a: Aabb, b: Aabb): Aabb {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function aabbFromPoints(points: Array<{ x: number; y: number }>): Aabb | null {
  if (points.length === 0) return null;
  let minX = points[0]!.x;
  let minY = points[0]!.y;
  let maxX = minX;
  let maxY = minY;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/** Conservative 2D AABB from entity fields (cad-mcp does not import editor bounds). */
export function entityAabb(entity: CadEntity): Aabb | null {
  switch (entity.type) {
    case "line":
      return aabbFromPoints([entity.start, entity.end]);
    case "circle":
      return {
        minX: entity.center.x - entity.radius,
        minY: entity.center.y - entity.radius,
        maxX: entity.center.x + entity.radius,
        maxY: entity.center.y + entity.radius,
      };
    case "rect": {
      const x0 = entity.origin.x;
      const y0 = entity.origin.y;
      const x1 = x0 + entity.width;
      const y1 = y0 + entity.height;
      return {
        minX: Math.min(x0, x1),
        minY: Math.min(y0, y1),
        maxX: Math.max(x0, x1),
        maxY: Math.max(y0, y1),
      };
    }
    case "arc":
      return {
        minX: entity.center.x - entity.radius,
        minY: entity.center.y - entity.radius,
        maxX: entity.center.x + entity.radius,
        maxY: entity.center.y + entity.radius,
      };
    case "polyline":
      return aabbFromPoints(entity.vertices);
    case "spline":
      return aabbFromPoints(entity.controlPoints);
    case "text": {
      const w = entity.content.length * entity.heightMm * 0.6;
      return {
        minX: entity.origin.x,
        minY: entity.origin.y,
        maxX: entity.origin.x + w,
        maxY: entity.origin.y + entity.heightMm,
      };
    }
    case "dimension": {
      const off = Math.abs(entity.offset);
      return {
        minX: Math.min(entity.from.x, entity.to.x),
        minY: Math.min(entity.from.y, entity.to.y) - off,
        maxX: Math.max(entity.from.x, entity.to.x),
        maxY: Math.max(entity.from.y, entity.to.y) + off,
      };
    }
    case "gdtFrame":
    case "datumTag": {
      const h = entity.heightMm ?? 7;
      return {
        minX: entity.origin.x,
        minY: entity.origin.y - h,
        maxX: entity.origin.x + h * 4,
        maxY: entity.origin.y + h,
      };
    }
    case "ellipse":
      return {
        minX: entity.center.x - entity.radiusX,
        minY: entity.center.y - entity.radiusY,
        maxX: entity.center.x + entity.radiusX,
        maxY: entity.center.y + entity.radiusY,
      };
    case "pill": {
      const x0 = entity.origin.x;
      const y0 = entity.origin.y;
      const x1 = x0 + entity.width;
      const y1 = y0 + entity.height;
      return {
        minX: Math.min(x0, x1),
        minY: Math.min(y0, y1),
        maxX: Math.max(x0, x1),
        maxY: Math.max(y0, y1),
      };
    }
    default:
      return null;
  }
}

function buildOutlines(doc: CadDocument, openReport: CheckReport | undefined): OutlineCheck {
  const ents = entityList(doc);
  const closed: OutlineEntry[] = [];
  const open: OutlineEntry[] = [];
  for (const e of ents) {
    const kind = classifyOutline(e);
    if (kind === "closed") closed.push({ id: e.id, type: e.type });
    else if (kind === "open") open.push({ id: e.id, type: e.type });
  }
  const sketchCount = closed.length + open.length;
  const lookedAt = `${sketchCount} 2D outline entities (${closed.length} closed, ${open.length} open); text/dimension are not outlines`;
  if (sketchCount === 0) {
    return {
      lookedAt,
      closed,
      open,
      nearlyClosed: openReport?.findings ?? [],
      couldNotCheck: "No 2D outline entities",
    };
  }
  return {
    lookedAt,
    closed,
    open,
    nearlyClosed: openReport?.findings ?? [],
    ...(openReport?.couldNotCheck ? { couldNotCheck: openReport.couldNotCheck } : {}),
  };
}

function buildBoundingBox(doc: CadDocument): BoundingBoxCheck {
  const ents = entityList(doc);
  const lookedAt = `${ents.length} entities (2D AABB in mm)`;
  if (ents.length === 0) {
    return {
      lookedAt,
      box: null,
      couldNotCheck: "No entities to bound",
    };
  }
  let box: Aabb | null = null;
  const skipped: string[] = [];
  for (const e of ents) {
    const b = entityAabb(e);
    if (!b) {
      skipped.push(`${e.type} ${e.id}`);
      continue;
    }
    box = box ? unionAabb(box, b) : b;
  }
  if (!box) {
    return {
      lookedAt,
      box: null,
      couldNotCheck: `Could not compute 2D bounds for: ${skipped.join(", ")}`,
    };
  }
  return {
    lookedAt,
    box,
    ...(skipped.length
      ? { couldNotCheck: `Skipped (no 2D bounds): ${skipped.join(", ")}` }
      : {}),
  };
}

export function buildOperationCheckReport(doc: CadDocument): OperationCheckReport {
  const result = runDrawingChecks(doc);
  const byCheck = new Map(result.reports.map((r) => [r.check, r]));
  return {
    outlines: buildOutlines(doc, byCheck.get("open-outlines")),
    boundingBox: buildBoundingBox(doc),
    outOfSheet: sliceFromReport(byCheck.get("entities-outside-sheet"), "entities-outside-sheet"),
    overlaps: sliceFromReport(byCheck.get("duplicate-entities"), "duplicate-entities"),
    dimensionMismatch: sliceFromReport(byCheck.get("dimension-value"), "dimension-value"),
    reports: result.reports,
    threeD: THREE_D,
  };
}

export const OPERATION_CHECK_KEYS = [
  "outlines",
  "boundingBox",
  "outOfSheet",
  "overlaps",
  "dimensionMismatch",
  "reports",
  "threeD",
] as const;
