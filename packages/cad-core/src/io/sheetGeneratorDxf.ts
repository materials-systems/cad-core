/**
 * ASCII DXF (AC1015) export for generated drawing sheets.
 * Layers match SHEET_LAYER_NAMES (border, title block, visible/hidden/center, dimensions, GD&T).
 */

import {
  SHEET_LAYER_NAMES,
  type DrawingSheet,
  type SheetPrimitive,
  type SheetStrokeLayer,
} from "../domain/sheetGenerator";

const LAYER_ORDER: SheetStrokeLayer[] = [
  "border",
  "title-block",
  "visible",
  "hidden",
  "center",
  "dimension",
  "gdt",
];

function n(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

function push(lines: string[], ...vals: string[]): void {
  lines.push(...vals);
}

function linetypeOf(p: SheetPrimitive): string {
  const style = "lineStyle" in p ? p.lineStyle : "solid";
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

function writeLayerTable(lines: string[]): void {
  push(lines, "0", "TABLE", "2", "LAYER", "70", String(LAYER_ORDER.length));
  for (const layer of LAYER_ORDER) {
    const lt =
      layer === "hidden" ? "DASHED" : layer === "center" ? "CENTER" : "CONTINUOUS";
    push(
      lines,
      "0",
      "LAYER",
      "2",
      SHEET_LAYER_NAMES[layer],
      "70",
      "0",
      "62",
      "7",
      "6",
      lt,
    );
  }
  push(lines, "0", "ENDTAB");
}

function writePrimitive(
  lines: string[],
  p: SheetPrimitive,
): void {
  const layer = SHEET_LAYER_NAMES[p.layer];
  const lt = linetypeOf(p);
  if (p.kind === "line") {
    push(
      lines,
      "0",
      "LINE",
      "8",
      layer,
      "6",
      lt,
      "10",
      n(p.x1),
      "20",
      n(p.y1),
      "30",
      "0",
      "11",
      n(p.x2),
      "21",
      n(p.y2),
      "31",
      "0",
    );
  } else if (p.kind === "circle") {
    push(
      lines,
      "0",
      "CIRCLE",
      "8",
      layer,
      "6",
      lt,
      "10",
      n(p.cx),
      "20",
      n(p.cy),
      "30",
      "0",
      "40",
      n(p.r),
    );
  } else if (p.kind === "polyline" && p.points.length >= 2) {
    push(
      lines,
      "0",
      "LWPOLYLINE",
      "8",
      layer,
      "6",
      lt,
      "90",
      String(p.points.length),
      "70",
      p.closed ? "1" : "0",
    );
    for (const q of p.points) {
      push(lines, "10", n(q.x), "20", n(q.y));
    }
  } else if (p.kind === "text") {
    push(
      lines,
      "0",
      "TEXT",
      "8",
      layer,
      "6",
      "CONTINUOUS",
      "10",
      n(p.x),
      "20",
      n(p.y),
      "30",
      "0",
      "40",
      n(p.heightMm),
      "1",
      p.text,
      "50",
      n(p.rotationDeg ?? 0),
    );
  }
}

export function drawingSheetToDxf(sheet: DrawingSheet): string {
  const lines: string[] = [];
  push(lines, "0", "SECTION", "2", "HEADER");
  push(lines, "9", "$ACADVER", "1", "AC1015");
  push(lines, "9", "$INSUNITS", "70", "4");
  push(lines, "0", "ENDSEC");
  push(lines, "0", "SECTION", "2", "TABLES");
  writeLinetypeTable(lines);
  writeLayerTable(lines);
  push(lines, "0", "ENDSEC");
  push(lines, "0", "SECTION", "2", "ENTITIES");
  for (const p of sheet.primitives) writePrimitive(lines, p);
  push(lines, "0", "ENDSEC", "0", "EOF");
  return lines.join("\n");
}
