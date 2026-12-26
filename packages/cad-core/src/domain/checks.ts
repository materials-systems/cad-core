import { entityBounds } from "./bounds";
import { dimensionMeasuredMm } from "./dimensionDraw";
import { toleranceIssues } from "./dimensionTolerance";
import {
  datumTagIssues,
  definedDatumLetters,
  gdtFrameIssues,
  undefinedDatumRefs,
} from "./gdt";
import { loopsFromEntities } from "./regions";
import { sheetExtentMm } from "./sheet";
import { computeSheetFrame, normalizeSheetFrameStyle } from "./sheetFrame";
import { sampleCatmullRom } from "./spline";
import {
  normalizeTitleBlock,
  normalizeTitleBlockStyle,
  titleBlockFieldsForStyle,
} from "./titleBlock";
import type { CadDocument, CadEntity, Vec2 } from "./types";
import { DEFAULT_SHEET } from "./types";

export type CheckSeverity = "info" | "warning" | "error";

export type CheckFinding = {
  id: string;
  severity: CheckSeverity;
  message: string;
  entityIds?: string[];
};

export type CheckReport = {
  /** Stable check id. */
  check: string;
  title: string;
  /** What this check examined. */
  lookedAt: string;
  findings: CheckFinding[];
  /** Set when the check could not run (missing sheet, unparseable text, …). */
  couldNotCheck?: string;
};

export type DrawingCheckResult = {
  reports: CheckReport[];
};

function isBlankTitleValue(v: string | undefined): boolean {
  const t = (v ?? "").trim();
  return t === "" || t === "—" || t === "-" || t === "–";
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function entityList(doc: CadDocument): CadEntity[] {
  return doc.entityOrder
    .map((id) => doc.entities[id])
    .filter((e): e is CadEntity => !!e);
}

export function checkEmptyTitleBlockFields(doc: CadDocument): CheckReport {
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const style = normalizeTitleBlockStyle(sheet.titleBlockStyle);
  const fields = titleBlockFieldsForStyle(style).filter((f) => f.required);
  const lookedAt = `${style} required fields: ${fields.map((f) => f.label).join(", ")}`;
  const tb = sheet.titleBlock
    ? normalizeTitleBlock(sheet.titleBlock)
    : undefined;
  if (!tb) {
    return {
      check: "empty-title-block-fields",
      title: "Empty title-block fields",
      lookedAt,
      findings: [],
      couldNotCheck: "Document has no title-block data",
    };
  }
  const findings: CheckFinding[] = [];
  for (const field of fields) {
    if (isBlankTitleValue(tb[field.key] as string | undefined)) {
      findings.push({
        id: `title-${field.key}`,
        severity: "warning",
        message: `Title-block field "${field.label}" is empty`,
      });
    }
  }
  const hiddenNote = sheet.showTitleBlock
    ? undefined
    : "Title block is hidden; fields were still checked";
  return {
    check: "empty-title-block-fields",
    title: "Empty title-block fields",
    lookedAt: hiddenNote ? `${lookedAt}. ${hiddenNote}` : lookedAt,
    findings,
  };
}

export function checkEntitiesOutsideSheet(doc: CadDocument): CheckReport {
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const ents = entityList(doc);
  if (sheet.mode !== "document") {
    return {
      check: "entities-outside-sheet",
      title: "Entities outside the sheet",
      lookedAt: `${ents.length} entities; sheet mode is "${sheet.mode}"`,
      findings: [],
      couldNotCheck:
        "Sheet is infinite, so there are no paper bounds to test against",
    };
  }
  const { width, height } = sheetExtentMm(
    sheet.size,
    sheet.orientation ?? "portrait",
  );
  const findings: CheckFinding[] = [];
  const pad = 1e-6;
  for (const e of ents) {
    const b = entityBounds(e);
    const outside =
      b.maxX < -pad ||
      b.maxY < -pad ||
      b.minX > width + pad ||
      b.minY > height + pad ||
      b.minX < -pad ||
      b.minY < -pad ||
      b.maxX > width + pad ||
      b.maxY > height + pad;
    if (outside) {
      findings.push({
        id: `outside-${e.id}`,
        severity: "warning",
        message: `${e.type} ${e.id} extends outside ${sheet.size} ${sheet.orientation ?? "portrait"} (${width}×${height} mm)`,
        entityIds: [e.id],
      });
    }
  }
  return {
    check: "entities-outside-sheet",
    title: "Entities outside the sheet",
    lookedAt: `${ents.length} entities against sheet origin (0,0) to (${width}, ${height}) mm`,
    findings,
  };
}

export function checkEntitiesOutsideFrame(doc: CadDocument): CheckReport {
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const ents = entityList(doc);
  const frameStyle = normalizeSheetFrameStyle(sheet.sheetFrame);
  const lookedAtBase = `${ents.length} entities; sheet frame is "${frameStyle}"`;
  if (sheet.mode !== "document") {
    return {
      check: "entities-outside-frame-drawing-area",
      title: "Entities outside the frame drawing area",
      lookedAt: `${lookedAtBase}; sheet mode is "${sheet.mode}"`,
      findings: [],
      couldNotCheck:
        "Sheet is infinite, so there is no frame drawing area to test against",
    };
  }
  if (frameStyle !== "iso5457") {
    return {
      check: "entities-outside-frame-drawing-area",
      title: "Entities outside the frame drawing area",
      lookedAt: lookedAtBase,
      findings: [],
      couldNotCheck:
        "Sheet frame is off (none), so there is no drawing-area frame to test against",
    };
  }
  const geom = computeSheetFrame(
    sheet.size,
    sheet.orientation ?? "portrait",
    "iso5457",
    {
      grid: sheet.sheetFrameGrid !== false,
      trimMarks: sheet.sheetFrameTrimMarks === true,
    },
  );
  if (!geom) {
    return {
      check: "entities-outside-frame-drawing-area",
      title: "Entities outside the frame drawing area",
      lookedAt: lookedAtBase,
      findings: [],
      couldNotCheck: "Could not compute ISO 5457 drawing area",
    };
  }
  const { x, y, w, h } = geom.drawingArea;
  const findings: CheckFinding[] = [];
  const pad = 1e-6;
  for (const e of ents) {
    const b = entityBounds(e);
    const outside =
      b.maxX < x - pad ||
      b.maxY < y - pad ||
      b.minX > x + w + pad ||
      b.minY > y + h + pad ||
      b.minX < x - pad ||
      b.minY < y - pad ||
      b.maxX > x + w + pad ||
      b.maxY > y + h + pad;
    if (outside) {
      findings.push({
        id: `outside-frame-${e.id}`,
        severity: "warning",
        message: `${e.type} ${e.id} extends outside the ISO 5457 drawing area (${w}×${h} mm at ${x},${y})`,
        entityIds: [e.id],
      });
    }
  }
  return {
    check: "entities-outside-frame-drawing-area",
    title: "Entities outside the frame drawing area",
    lookedAt: `${ents.length} entities against ISO 5457 drawing area origin (${x},${y}) to (${x + w}, ${y + h}) mm`,
    findings,
  };
}

function chainEndpoints(entities: CadEntity[]): { start: Vec2; end: Vec2 } | null {
  const pts: Vec2[] = [];
  for (const e of entities) {
    if (e.type === "line") {
      if (pts.length === 0) pts.push(e.start, e.end);
      else pts.push(e.end);
    } else if (e.type === "polyline" && e.vertices.length >= 2) {
      pts.push(e.vertices[0]!, e.vertices[e.vertices.length - 1]!);
    } else if (e.type === "spline" && e.controlPoints.length >= 2) {
      pts.push(e.controlPoints[0]!, e.controlPoints[e.controlPoints.length - 1]!);
    } else if (e.type === "arc") {
      pts.push(
        {
          x: e.center.x + Math.cos(e.startAngle) * e.radius,
          y: e.center.y + Math.sin(e.startAngle) * e.radius,
        },
        {
          x: e.center.x + Math.cos(e.endAngle) * e.radius,
          y: e.center.y + Math.sin(e.endAngle) * e.radius,
        },
      );
    }
  }
  if (pts.length < 2) return null;
  return { start: pts[0]!, end: pts[pts.length - 1]! };
}

function pathLength(entities: CadEntity[]): number {
  let len = 0;
  for (const e of entities) {
    if (e.type === "line") len += dist(e.start, e.end);
    else if (e.type === "polyline") {
      for (let i = 1; i < e.vertices.length; i++) {
        len += dist(e.vertices[i - 1]!, e.vertices[i]!);
      }
    } else if (e.type === "spline") {
      const s = sampleCatmullRom(e.controlPoints, 8, false);
      for (let i = 1; i < s.length; i++) len += dist(s[i - 1]!, s[i]!);
    } else if (e.type === "arc") {
      let sweep = e.endAngle - e.startAngle;
      if (e.ccw) {
        while (sweep <= 0) sweep += Math.PI * 2;
      } else {
        while (sweep >= 0) sweep -= Math.PI * 2;
      }
      len += Math.abs(sweep) * e.radius;
    }
  }
  return len;
}

export function checkOpenOutlines(doc: CadDocument): CheckReport {
  const ents = entityList(doc).filter(
    (e) =>
      e.type === "line" ||
      e.type === "arc" ||
      e.type === "polyline" ||
      e.type === "spline" ||
      e.type === "rect" ||
      e.type === "circle" ||
      e.type === "ellipse" ||
      e.type === "pill",
  );
  const findings: CheckFinding[] = [];
  const uncheckable: string[] = [];
  const { problems } = loopsFromEntities(ents, 0.05);

  for (const problem of problems) {
    if (problem.reason !== "open-chain") continue;
    const chain = problem.entityIds
      .map((id) => doc.entities[id])
      .filter((e): e is CadEntity => !!e);
    if (chain.length === 0) {
      uncheckable.push(`open chain ${problem.entityIds.join(",")}`);
      continue;
    }
    const ends = chainEndpoints(chain);
    const len = pathLength(chain);
    if (!ends || len < 1e-6) {
      uncheckable.push(`degenerate open chain ${problem.entityIds.join(",")}`);
      continue;
    }
    const gap = dist(ends.start, ends.end);
    const closeTol = Math.max(0.5, Math.min(2, len * 0.05));
    if (gap <= closeTol && len > closeTol * 4) {
      findings.push({
        id: `open-${problem.entityIds.join("-")}`,
        severity: "warning",
        message: `Open outline looks intended to be closed (gap ${gap.toFixed(2)} mm, length ${len.toFixed(2)} mm)`,
        entityIds: problem.entityIds,
      });
    }
  }

  for (const e of ents) {
    if (e.type === "polyline" && !e.closed && e.vertices.length >= 3) {
      const a = e.vertices[0]!;
      const b = e.vertices[e.vertices.length - 1]!;
      const gap = dist(a, b);
      let len = 0;
      for (let i = 1; i < e.vertices.length; i++) {
        len += dist(e.vertices[i - 1]!, e.vertices[i]!);
      }
      const closeTol = Math.max(0.5, Math.min(2, len * 0.05));
      if (gap <= closeTol && len > closeTol * 4) {
        const id = `open-poly-${e.id}`;
        if (!findings.some((f) => f.entityIds?.includes(e.id))) {
          findings.push({
            id,
            severity: "warning",
            message: `Open polyline looks intended to be closed (gap ${gap.toFixed(2)} mm)`,
            entityIds: [e.id],
          });
        }
      }
    }
  }

  return {
    check: "open-outlines",
    title: "Open outlines that look intended to be closed",
    lookedAt: `${ents.length} sketch entities; chained open paths and open polylines`,
    findings,
    couldNotCheck: uncheckable.length
      ? `Could not measure: ${uncheckable.join("; ")}`
      : undefined,
  };
}

function parseShownNumber(text: string): number | null {
  const cleaned = text.replace(/,/g, ".");
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function checkDimensionValues(doc: CadDocument): CheckReport {
  const dims = entityList(doc).filter((e) => e.type === "dimension");
  const findings: CheckFinding[] = [];
  const uncheckable: string[] = [];
  for (const e of dims) {
    if (e.type !== "dimension") continue;
    const measured = dimensionMeasuredMm(e.from, e.to);
    if (!Number.isFinite(measured)) {
      uncheckable.push(e.id);
      continue;
    }
    const raw = e.shownText?.trim();
    if (!raw || raw === "<>" || raw.includes("<>")) continue;
    const shown = parseShownNumber(raw);
    if (shown == null) {
      uncheckable.push(`${e.id} (text "${raw}" is not numeric)`);
      continue;
    }
    const tol = Math.max(0.05, measured * 0.005);
    if (Math.abs(shown - measured) > tol) {
      findings.push({
        id: `dim-mismatch-${e.id}`,
        severity: "error",
        message: `Dimension shown value ${shown} does not match measured ${measured.toFixed(2)} mm`,
        entityIds: [e.id],
      });
    }
  }
  return {
    check: "dimension-value",
    title: "Dimension shown value vs measured geometry",
    lookedAt: `${dims.length} dimension entities (measured length vs shownText)`,
    findings,
    couldNotCheck: uncheckable.length
      ? `Could not check: ${uncheckable.join("; ")}`
      : undefined,
  };
}

export function checkDimensionTolerances(doc: CadDocument): CheckReport {
  const dims = entityList(doc).filter((e) => e.type === "dimension");
  const findings: CheckFinding[] = [];
  for (const e of dims) {
    if (e.type !== "dimension") continue;
    const issues = toleranceIssues(e.tolerance);
    for (const issue of issues) {
      findings.push({
        id: `dim-tol-${issue.code}-${e.id}`,
        severity: "error",
        message: `Dimension ${e.id}: ${issue.message}`,
        entityIds: [e.id],
      });
    }
  }
  return {
    check: "tolerance-invalid",
    title: "Dimension tolerance invalid",
    lookedAt: `${dims.length} dimension entities (tolerance kind, numeric bounds, fit designation)`,
    findings,
  };
}

export function checkGdt(doc: CadDocument): CheckReport {
  const ents = entityList(doc);
  const frames = ents.filter((e) => e.type === "gdtFrame");
  const tags = ents.filter((e) => e.type === "datumTag");
  const findings: CheckFinding[] = [];
  for (const e of frames) {
    if (e.type !== "gdtFrame") continue;
    for (const issue of gdtFrameIssues(e)) {
      findings.push({
        id: `gdt-${issue.code}-${e.id}-${issue.field ?? "value"}`,
        severity: "error",
        message: `GD&T frame ${e.id}: ${issue.message}`,
        entityIds: [e.id],
      });
    }
  }
  for (const e of tags) {
    if (e.type !== "datumTag") continue;
    for (const issue of datumTagIssues(e)) {
      findings.push({
        id: `gdt-${issue.code}-${e.id}`,
        severity: "error",
        message: `Datum tag ${e.id}: ${issue.message}`,
        entityIds: [e.id],
      });
    }
  }
  const defined = definedDatumLetters(tags);
  if (defined.size > 0) {
    for (const e of frames) {
      if (e.type !== "gdtFrame") continue;
      for (const issue of undefinedDatumRefs(e, defined)) {
        findings.push({
          id: `gdt-${issue.code}-${e.id}-${issue.field ?? "datum"}`,
          severity: "warning",
          message: `GD&T frame ${e.id}: ${issue.message}`,
          entityIds: [e.id],
        });
      }
    }
  }
  return {
    check: "gdt-invalid",
    title: "GD&T feature control frames and datum tags",
    lookedAt: `${frames.length} feature-control frames and ${tags.length} datum tags (tolerance value, characteristic, datum letters${defined.size > 0 ? ", undefined datum refs" : ""})`,
    findings,
  };
}

function q(v: number): number {
  return Math.round(v * 20) / 20;
}

function geomKey(e: CadEntity): string | null {
  switch (e.type) {
    case "line": {
      const a = `${q(e.start.x)},${q(e.start.y)}`;
      const b = `${q(e.end.x)},${q(e.end.y)}`;
      return a < b ? `line:${a}:${b}` : `line:${b}:${a}`;
    }
    case "circle":
      return `circle:${q(e.center.x)},${q(e.center.y)}:${q(e.radius)}`;
    case "arc":
      return `arc:${q(e.center.x)},${q(e.center.y)}:${q(e.radius)}:${q(e.startAngle)}:${q(e.endAngle)}:${e.ccw ? 1 : 0}`;
    case "rect":
      return `rect:${q(e.origin.x)},${q(e.origin.y)}:${q(e.width)}:${q(e.height)}`;
    case "ellipse":
      return `ellipse:${q(e.center.x)},${q(e.center.y)}:${q(e.radiusX)}:${q(e.radiusY)}`;
    case "text":
      return `text:${q(e.origin.x)},${q(e.origin.y)}:${e.content}`;
    case "dimension": {
      const a = `${q(e.from.x)},${q(e.from.y)}`;
      const b = `${q(e.to.x)},${q(e.to.y)}`;
      return a < b ? `dim:${a}:${b}` : `dim:${b}:${a}`;
    }
    case "polyline": {
      const pts = e.vertices.map((v) => `${q(v.x)},${q(v.y)}`).join(";");
      return `poly:${e.closed ? 1 : 0}:${pts}`;
    }
    case "spline": {
      const pts = e.controlPoints.map((v) => `${q(v.x)},${q(v.y)}`).join(";");
      return `spline:${e.closed ? 1 : 0}:${pts}`;
    }
    case "pill":
      return `pill:${q(e.origin.x)},${q(e.origin.y)}:${q(e.width)}:${q(e.height)}`;
    case "gdtFrame":
      return `gdt:${q(e.origin.x)},${q(e.origin.y)}:${e.characteristic}:${e.value}`;
    case "datumTag":
      return `datum:${q(e.origin.x)},${q(e.origin.y)}:${e.letter}`;
    default:
      return null;
  }
}

function linesOverlap(a: CadEntity, b: CadEntity): boolean {
  if (a.type !== "line" || b.type !== "line") return false;
  const adx = a.end.x - a.start.x;
  const ady = a.end.y - a.start.y;
  const alen = Math.hypot(adx, ady);
  if (alen < 1e-6) return false;
  const ux = adx / alen;
  const uy = ady / alen;
  const nx = -uy;
  const ny = ux;
  const d0 = (b.start.x - a.start.x) * nx + (b.start.y - a.start.y) * ny;
  const d1 = (b.end.x - a.start.x) * nx + (b.end.y - a.start.y) * ny;
  if (Math.abs(d0) > 0.2 || Math.abs(d1) > 0.2) return false;
  const t = (p: Vec2) => (p.x - a.start.x) * ux + (p.y - a.start.y) * uy;
  const aMin = 0;
  const aMax = alen;
  const bMin = Math.min(t(b.start), t(b.end));
  const bMax = Math.max(t(b.start), t(b.end));
  const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
  return overlap > 0.5;
}

export function checkDuplicateEntities(doc: CadDocument): CheckReport {
  const ents = entityList(doc);
  const findings: CheckFinding[] = [];
  const uncheckable: string[] = [];
  const buckets = new Map<string, string[]>();
  for (const e of ents) {
    const key = geomKey(e);
    if (!key) {
      uncheckable.push(e.id);
      continue;
    }
    const list = buckets.get(key) ?? [];
    list.push(e.id);
    buckets.set(key, list);
  }
  for (const [key, ids] of buckets) {
    if (ids.length < 2) continue;
    findings.push({
      id: `dup-${ids.join("-")}`,
      severity: "warning",
      message: `Duplicate entities share geometry (${key.split(":")[0]})`,
      entityIds: ids,
    });
  }
  for (let i = 0; i < ents.length; i++) {
    const a = ents[i]!;
    if (a.type !== "line") continue;
    for (let j = i + 1; j < ents.length; j++) {
      const b = ents[j]!;
      if (b.type !== "line") continue;
      const ka = geomKey(a);
      const kb = geomKey(b);
      if (ka && ka === kb) continue;
      if (linesOverlap(a, b)) {
        findings.push({
          id: `overlap-${a.id}-${b.id}`,
          severity: "info",
          message: "Overlapping collinear lines",
          entityIds: [a.id, b.id],
        });
      }
    }
  }
  return {
    check: "duplicate-entities",
    title: "Duplicate or overlapping entities",
    lookedAt: `${ents.length} entities compared by quantized geometry and collinear line overlap`,
    findings,
    couldNotCheck: uncheckable.length
      ? `Could not hash: ${uncheckable.join(", ")}`
      : undefined,
  };
}

export function runDrawingChecks(doc: CadDocument): DrawingCheckResult {
  return {
    reports: [
      checkEmptyTitleBlockFields(doc),
      checkEntitiesOutsideSheet(doc),
      checkEntitiesOutsideFrame(doc),
      checkOpenOutlines(doc),
      checkDimensionValues(doc),
      checkDimensionTolerances(doc),
      checkGdt(doc),
      checkDuplicateEntities(doc),
    ],
  };
}

export function formatCheckReport(result: DrawingCheckResult): string {
  const lines: string[] = [];
  for (const r of result.reports) {
    lines.push(`## ${r.title}`);
    lines.push(`Looked at: ${r.lookedAt}`);
    if (r.couldNotCheck) lines.push(`Could not check: ${r.couldNotCheck}`);
    if (r.findings.length === 0) {
      lines.push("No findings.");
    } else {
      for (const f of r.findings) {
        lines.push(`- [${f.severity}] ${f.message}`);
      }
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}
