import { formatDimensionDxfText } from "../domain/dimensionTolerance";
import {
  GDT_FALLBACK_LAYER,
  formatGdtDxfText,
  gdtLayout,
} from "../domain/gdt";
import { visibleEntities } from "../domain/document";
import { samplePill } from "../domain/ellipsePill";
import { computeSheetFrame, normalizeSheetFrameStyle } from "../domain/sheetFrame";
import type { CadDocument, CadLayer, LineStyle } from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";
import { triggerDownload } from "./json";

export {
  formatDxfSkipReport,
  importDxf,
  type DxfImportResult,
  type DxfSkipCount,
} from "./dxfImport";

/** ASCII DXF (AC1015) for lines, circles, arcs, polylines, splines, text, dims. */
export function documentToDxf(doc: CadDocument): string {
  const lines: string[] = [];
  push(lines, "0", "SECTION", "2", "HEADER");
  push(lines, "9", "$ACADVER", "1", "AC1015");
  push(lines, "9", "$INSUNITS", "70", "4");
  push(lines, "0", "ENDSEC");

  push(lines, "0", "SECTION", "2", "TABLES");
  writeLinetypeTable(lines);
  writeLayerTable(lines, doc.layers);
  push(lines, "0", "ENDSEC");

  push(lines, "0", "SECTION", "2", "ENTITIES");

  for (const e of visibleEntities(doc)) {
    const layer = doc.layers.find((l) => l.id === e.layerId)?.name ?? "0";
    const lt = dxfLineType(e.lineStyle);
    if (e.type === "line") {
      push(
        lines,
        "0",
        "LINE",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.start.x),
        "20",
        n(e.start.y),
        "30",
        "0",
        "11",
        n(e.end.x),
        "21",
        n(e.end.y),
        "31",
        "0",
      );
    } else if (e.type === "circle") {
      push(
        lines,
        "0",
        "CIRCLE",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.center.x),
        "20",
        n(e.center.y),
        "30",
        "0",
        "40",
        n(e.radius),
      );
    } else if (e.type === "ellipse") {
      push(
        lines,
        "0",
        "ELLIPSE",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.center.x),
        "20",
        n(e.center.y),
        "30",
        "0",
        "11",
        n(e.radiusX),
        "21",
        "0",
        "31",
        "0",
        "40",
        n(Math.abs(e.radiusY) / Math.max(Math.abs(e.radiusX), 1e-9)),
        "41",
        "0",
        "42",
        n(Math.PI * 2),
      );
    } else if (e.type === "pill") {
      const pts = samplePill(e.origin, e.width, e.height, 16);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        push(
          lines,
          "0",
          "LINE",
          "8",
          layer,
          "6",
          lt,
          "10",
          n(a.x),
          "20",
          n(a.y),
          "30",
          "0",
          "11",
          n(b.x),
          "21",
          n(b.y),
          "31",
          "0",
        );
      }
    } else if (e.type === "rect") {
      const pts = [
        e.origin,
        { x: e.origin.x + e.width, y: e.origin.y },
        { x: e.origin.x + e.width, y: e.origin.y + e.height },
        { x: e.origin.x, y: e.origin.y + e.height },
      ];
      for (let i = 0; i < 4; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % 4]!;
        push(
          lines,
          "0",
          "LINE",
          "8",
          layer,
          "6",
          lt,
          "10",
          n(a.x),
          "20",
          n(a.y),
          "30",
          "0",
          "11",
          n(b.x),
          "21",
          n(b.y),
          "31",
          "0",
        );
      }
    } else if (e.type === "dimension") {
      const dx = e.to.x - e.from.x;
      const dy = e.to.y - e.from.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const dimX = e.from.x + nx * e.offset;
      const dimY = e.from.y + ny * e.offset;
      const shown = formatDimensionDxfText(e.shownText, e.tolerance);
      push(
        lines,
        "0",
        "DIMENSION",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(dimX),
        "20",
        n(dimY),
        "30",
        "0",
        "13",
        n(e.from.x),
        "23",
        n(e.from.y),
        "33",
        "0",
        "14",
        n(e.to.x),
        "24",
        n(e.to.y),
        "34",
        "0",
        "70",
        "1",
        "1",
        shown,
        "42",
        n(len),
      );
    } else if (e.type === "polyline" && e.vertices.length >= 2) {
      const verts = e.vertices;
      push(
        lines,
        "0",
        "LWPOLYLINE",
        "8",
        layer,
        "6",
        lt,
        "90",
        String(verts.length),
        "70",
        e.closed ? "1" : "0",
      );
      for (const v of verts) {
        push(lines, "10", n(v.x), "20", n(v.y));
        if (v.bulge && Math.abs(v.bulge) > 1e-12) {
          push(lines, "42", n(v.bulge));
        }
      }
    } else if (e.type === "arc") {
      const normDeg = (rad: number) => {
        let d = (rad * 180) / Math.PI;
        d %= 360;
        if (d < 0) d += 360;
        return d;
      };
      let startDeg = normDeg(e.startAngle);
      let endDeg = normDeg(e.endAngle);
      if (!e.ccw) {
        const t = startDeg;
        startDeg = endDeg;
        endDeg = t;
      }
      push(
        lines,
        "0",
        "ARC",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.center.x),
        "20",
        n(e.center.y),
        "30",
        "0",
        "40",
        n(e.radius),
        "50",
        n(startDeg),
        "51",
        n(endDeg),
      );
    } else if (e.type === "text") {
      push(
        lines,
        "0",
        "TEXT",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.origin.x),
        "20",
        n(e.origin.y),
        "30",
        "0",
        "40",
        n(e.heightMm),
        "1",
        e.content,
        "50",
        n(e.rotationDeg ?? 0),
      );
    } else if (e.type === "gdtFrame" || e.type === "datumTag") {
      const ang = ((e.rotationDeg ?? 0) * Math.PI) / 180;
      push(
        lines,
        "0",
        "TOLERANCE",
        "8",
        layer,
        "6",
        lt,
        "10",
        n(e.origin.x),
        "20",
        n(e.origin.y),
        "30",
        "0",
        "11",
        n(Math.cos(ang)),
        "21",
        n(Math.sin(ang)),
        "31",
        "0",
        "1",
        formatGdtDxfText(e),
      );
      const layout = gdtLayout(e);
      for (const s of layout.segs) {
        push(
          lines,
          "0",
          "LINE",
          "8",
          GDT_FALLBACK_LAYER,
          "6",
          "CONTINUOUS",
          "10",
          n(s.a.x),
          "20",
          n(s.a.y),
          "30",
          "0",
          "11",
          n(s.b.x),
          "21",
          n(s.b.y),
          "31",
          "0",
        );
      }
      for (const poly of layout.polys) {
        const pts = poly.points;
        const nPts = poly.closed ? pts.length : Math.max(0, pts.length - 1);
        for (let i = 0; i < nPts; i++) {
          const a = pts[i]!;
          const b = pts[(i + 1) % pts.length]!;
          push(
            lines,
            "0",
            "LINE",
            "8",
            GDT_FALLBACK_LAYER,
            "6",
            "CONTINUOUS",
            "10",
            n(a.x),
            "20",
            n(a.y),
            "30",
            "0",
            "11",
            n(b.x),
            "21",
            n(b.y),
            "31",
            "0",
          );
        }
      }
      for (const g of layout.glyphs) {
        push(
          lines,
          "0",
          "TEXT",
          "8",
          GDT_FALLBACK_LAYER,
          "6",
          "CONTINUOUS",
          "10",
          n(g.at.x),
          "20",
          n(g.at.y),
          "30",
          "0",
          "40",
          n(g.height),
          "1",
          g.text,
          "50",
          n(g.rotationDeg),
        );
      }
    } else if (e.type === "spline" && e.controlPoints.length >= 2) {
      const pts = e.controlPoints;
      const closed = e.closed ? 1 : 0;
      push(
        lines,
        "0",
        "SPLINE",
        "8",
        layer,
        "6",
        lt,
        "70",
        String(8 | closed),
        "71",
        "3",
        "74",
        String(pts.length),
        "73",
        String(pts.length),
      );
      for (const p of pts) {
        push(lines, "10", n(p.x), "20", n(p.y), "30", "0");
      }
      for (const p of pts) {
        push(lines, "11", n(p.x), "21", n(p.y), "31", "0");
      }
    }
  }

  const sheet = doc.sheet ?? DEFAULT_SHEET();
  if (sheet.mode === "document") {
    const geom = computeSheetFrame(
      sheet.size,
      sheet.orientation ?? "portrait",
      normalizeSheetFrameStyle(sheet.sheetFrame),
      {
        grid: sheet.sheetFrameGrid !== false,
        trimMarks: sheet.sheetFrameTrimMarks === true,
      },
    );
    if (geom) {
      for (const l of geom.lines) {
        push(
          lines,
          "0",
          "LINE",
          "8",
          "SHEET-FRAME",
          "6",
          "CONTINUOUS",
          "10",
          n(l.x1),
          "20",
          n(l.y1),
          "30",
          "0",
          "11",
          n(l.x2),
          "21",
          n(l.y2),
          "31",
          "0",
        );
      }
    }
  }

  push(lines, "0", "ENDSEC", "0", "EOF");
  return lines.join("\n");
}

export function downloadDxf(doc: CadDocument): void {
  const blob = new Blob([documentToDxf(doc)], { type: "application/dxf" });
  triggerDownload(
    blob,
    `${doc.name.replace(/[^\w.-]+/g, "_") || "drawing"}.dxf`,
  );
}

function dxfLineType(style: LineStyle | undefined): string {
  if (style === "dashed") return "DASHED";
  if (style === "center") return "CENTER";
  return "CONTINUOUS";
}

function writeLinetypeTable(lines: string[]): void {
  push(lines, "0", "TABLE", "2", "LTYPE", "70", "3");
  writeLinetype(lines, "CONTINUOUS", "Solid line", []);
  writeLinetype(lines, "DASHED", "Dashed", [6, -3]);
  writeLinetype(lines, "CENTER", "Center", [12, -3, 3, -3]);
  push(lines, "0", "ENDTAB");
}

function writeLinetype(
  lines: string[],
  name: string,
  desc: string,
  pattern: number[],
): void {
  const total = pattern.reduce((a, b) => a + Math.abs(b), 0);
  push(
    lines,
    "0",
    "LTYPE",
    "2",
    name,
    "70",
    "0",
    "3",
    desc,
    "72",
    "65",
    "73",
    String(pattern.length),
    "40",
    n(total),
  );
  for (const dash of pattern) push(lines, "49", n(dash));
}

function writeLayerTable(lines: string[], layers: CadLayer[]): void {
  const list = layers.length ? layers : [];
  push(lines, "0", "TABLE", "2", "LAYER", "70", String(Math.max(list.length, 1)));
  if (list.length === 0) {
    push(lines, "0", "LAYER", "2", "0", "70", "0", "62", "7", "6", "CONTINUOUS");
  }
  for (const layer of list) {
    push(
      lines,
      "0",
      "LAYER",
      "2",
      layer.name || "0",
      "70",
      layer.visible ? "0" : "1",
      "62",
      layer.visible ? "7" : "-7",
      "6",
      "CONTINUOUS",
    );
  }
  push(lines, "0", "ENDTAB");
}

function push(lines: string[], ...vals: string[]): void {
  lines.push(...vals);
}

function n(v: number): string {
  return String(v);
}
