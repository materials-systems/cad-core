/**
 * SVG export for generated drawing sheets.
 * Sheet coords are origin bottom-left, +Y up; SVG flips Y like documentToSvg.
 */

import {
  SHEET_LAYER_NAMES,
  SHEET_LAYER_STROKE_MM,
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

export function svgNum(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dashAttr(p: SheetPrimitive): string {
  const style = "lineStyle" in p ? p.lineStyle : "solid";
  if (style === "dashed") return ` stroke-dasharray="2 1.2"`;
  if (style === "center") return ` stroke-dasharray="8 1.5 1.5 1.5"`;
  return "";
}

function strokeWidth(p: SheetPrimitive): number {
  return p.kind === "text"
    ? 0
    : (p.strokeWidthMm ?? SHEET_LAYER_STROKE_MM[p.layer]);
}

function primitiveToSvg(p: SheetPrimitive): string {
  if (p.kind === "line") {
    return `<line x1="${svgNum(p.x1)}" y1="${svgNum(-p.y1)}" x2="${svgNum(p.x2)}" y2="${svgNum(-p.y2)}" stroke="#111" stroke-width="${svgNum(strokeWidth(p))}" fill="none"${dashAttr(p)} />`;
  }
  if (p.kind === "circle") {
    return `<circle cx="${svgNum(p.cx)}" cy="${svgNum(-p.cy)}" r="${svgNum(p.r)}" fill="none" stroke="#111" stroke-width="${svgNum(strokeWidth(p))}"${dashAttr(p)} />`;
  }
  if (p.kind === "polyline") {
    if (p.points.length < 2) return "";
    const d = p.points
      .map((q, i) => `${i === 0 ? "M" : "L"}${svgNum(q.x)} ${svgNum(-q.y)}`)
      .join(" ");
    const close = p.closed ? " Z" : "";
    const fill = p.filled ? "#111" : "none";
    return `<path d="${d}${close}" fill="${fill}" stroke="#111" stroke-width="${svgNum(strokeWidth(p))}"${dashAttr(p)} />`;
  }
  const anchor = p.anchor ?? "start";
  const baseline =
    p.baseline === "middle"
      ? "central"
      : p.baseline === "hanging"
        ? "hanging"
        : "alphabetic";
  const fill = p.fill ?? "#111";
  const weight = p.weight === "bold" ? ` font-weight="600"` : "";
  const rot =
    p.rotationDeg && Math.abs(p.rotationDeg) > 1e-6
      ? ` transform="rotate(${svgNum(-p.rotationDeg)} ${svgNum(p.x)} ${svgNum(-p.y)})"`
      : "";
  return `<text x="${svgNum(p.x)}" y="${svgNum(-p.y)}" font-size="${svgNum(p.heightMm)}" fill="${fill}" font-family="sans-serif" text-anchor="${anchor}" dominant-baseline="${baseline}"${weight}${rot}>${escapeXml(p.text)}</text>`;
}

export function drawingSheetToSvg(sheet: DrawingSheet): string {
  const grouped = new Map<SheetStrokeLayer, SheetPrimitive[]>();
  for (const layer of LAYER_ORDER) grouped.set(layer, []);
  for (const p of sheet.primitives) {
    const list = grouped.get(p.layer) ?? [];
    list.push(p);
    grouped.set(p.layer, list);
  }

  const groups: string[] = [];
  for (const layer of LAYER_ORDER) {
    const list = grouped.get(layer) ?? [];
    if (list.length === 0) continue;
    const inner = list.map(primitiveToSvg).filter(Boolean).join("\n    ");
    groups.push(
      `<g class="sheet-layer sheet-layer-${layer}" data-layer="${SHEET_LAYER_NAMES[layer]}" stroke-linecap="square" stroke-linejoin="miter">\n    ${inner}\n  </g>`,
    );
  }

  const w = sheet.width;
  const h = sheet.height;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${svgNum(-h)} ${svgNum(w)} ${svgNum(h)}" width="${svgNum(w)}mm" height="${svgNum(h)}mm" data-format="${sheet.format}" data-scale="${sheet.scale.label}" data-projection="${sheet.projection}">
  ${groups.join("\n  ")}
</svg>
`;
}
