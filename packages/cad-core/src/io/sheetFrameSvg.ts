import {
  computeSheetFrame,
  ISO5457_GRID_LABEL_MM,
  normalizeSheetFrameStyle,
} from "../domain/sheetFrame";
import type { SheetSettings } from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";

/** ISO 5457 frame as SVG in sheet coords (Y flipped like entity SVG). */
export function sheetFrameToSvg(sheet: SheetSettings = DEFAULT_SHEET()): string {
  if (sheet.mode !== "document") return "";
  const style = normalizeSheetFrameStyle(sheet.sheetFrame);
  const geom = computeSheetFrame(
    sheet.size,
    sheet.orientation ?? "portrait",
    style,
    {
      grid: sheet.sheetFrameGrid !== false,
      trimMarks: sheet.sheetFrameTrimMarks === true,
    },
  );
  if (!geom) return "";

  const parts: string[] = [];
  for (const l of geom.lines) {
    parts.push(
      `<line x1="${l.x1}" y1="${-l.y1}" x2="${l.x2}" y2="${-l.y2}" stroke="#111" stroke-width="${l.widthMm}" data-kind="${l.kind}" />`,
    );
  }
  for (const lab of geom.labels) {
    parts.push(
      `<text x="${lab.x}" y="${-lab.y}" font-size="${ISO5457_GRID_LABEL_MM}" fill="#111" font-family="sans-serif" text-anchor="middle" dominant-baseline="middle">${escapeXml(lab.text)}</text>`,
    );
  }
  return `<g class="sheet-frame sheet-frame-iso5457" stroke-linecap="square" stroke-linejoin="miter">
    ${parts.join("\n    ")}
  </g>`;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
