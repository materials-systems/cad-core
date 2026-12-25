import { titleBlockRect } from "../domain/sheet";
import {
  DIN6771_H_MM,
  DIN6771_W_MM,
  iso7200FieldLayout,
  normalizeTitleBlock,
  normalizeTitleBlockStyle,
} from "../domain/titleBlock";
import type { SheetSettings } from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";

/**
 * Title block as SVG in sheet coords (Y flipped like entity SVG).
 * DIN 6771-1 path is the historical renderer and must stay byte-identical
 * for existing documents.
 */
export function titleBlockToSvg(sheet: SheetSettings = DEFAULT_SHEET()): string {
  if (sheet.mode !== "document" || !sheet.showTitleBlock) return "";
  const style = normalizeTitleBlockStyle(sheet.titleBlockStyle);
  if (style === "iso7200") return iso7200ToSvg(sheet);
  return din6771ToSvg(sheet);
}

function din6771ToSvg(sheet: SheetSettings): string {
  const tb = titleBlockRect(sheet.size, sheet.orientation ?? "portrait");
  const f = normalizeTitleBlock(sheet.titleBlock);
  const thick = 0.25;
  const thin = 0.25;
  const labelFs = 1.6;
  const valueFs = 2.4;
  const pad = 0.6;

  const escape = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const label = (text: string, x: number, y: number) =>
    `<text x="${x + pad}" y="${y + 1.45}" font-size="${labelFs}" fill="#333" font-family="sans-serif">${escape(text)}</text>`;

  const value = (
    text: string,
    x: number,
    y: number,
    maxW: number,
    align: "start" | "middle" | "end" = "start",
  ) => {
    if (!text) return "";
    const tx =
      align === "end"
        ? x + maxW - pad
        : align === "middle"
          ? x + maxW / 2
          : x + pad;
    return `<text x="${tx}" y="${y}" font-size="${valueFs}" fill="#111" font-family="sans-serif" font-weight="500" text-anchor="${align}">${escape(text)}</text>`;
  };

  const line = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    w: number,
  ) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#111" stroke-width="${w}" />`;

  const sig = (y0: number, lab: string, name: string, date: string) => {
    const lineText = [date, name].filter(Boolean).join("  ");
    return `${label(lab, 0, y0)}${value(lineText, 0, y0 + 3.5, 40)}`;
  };

  // Translate so local (0,0) top-left sits at sheet top-left of block in flipped SVG.
  const tx = tb.x;
  const ty = -(tb.y + tb.h);

  const parts = [
    `<rect x="0" y="0" width="${DIN6771_W_MM}" height="${DIN6771_H_MM}" fill="#ffffff" stroke="#111" stroke-width="${thick}" />`,
    line(0, 6, 180, 6, thick),
    line(70, 0, 70, 6, thin),
    line(140, 0, 140, 6, thin),
    line(0, 18, 180, 18, thin),
    line(40, 6, 40, 27, thin),
    line(100, 6, 100, 27, thick),
    line(0, 10, 40, 10, thin),
    line(0, 14, 40, 14, thin),
    line(100, 14, 180, 14, thin),
    line(140, 14, 140, 18, thin),
    label("(Zul. Abw.)", 0, 0),
    value(f.zulAbw, 0, 5.2, 70),
    label("(Oberfl.)", 70, 0),
    value(f.surface, 70, 5.2, 70),
    label("Maßstab", 140, 0),
    value(f.scale, 140, 5.2, 40, "middle"),
    sig(6, "Bearb.", f.bearb, f.bearbDate),
    sig(10, "Gepr.", f.gepr, f.geprDate),
    sig(14, "Norm", f.norm, f.normDate),
    label("Benennung", 40, 6),
    value(f.title, 40, 14, 60),
    f.revision ? value(`Rev. ${f.revision}`, 40, 17.2, 60) : "",
    label("Zeichnungsnummer", 100, 6),
    value(f.drawingNo, 100, 12.5, 80),
    label("(Ersatz für:)", 100, 14),
    value(f.replaces, 100, 17.5, 40),
    label("(Ersetzt durch:)", 140, 14),
    value(f.replacedBy, 140, 17.5, 40),
    label("(Schutzvermerk nach DIN 34 beachten)", 0, 18),
    value(f.company, 0, 25.5, 100),
    label("Blatt", 100, 18),
    value(f.sheet, 100, 25.5, 80, "middle"),
  ].filter(Boolean);

  return `<g class="title-block" transform="translate(${tx} ${ty})" stroke-linecap="square" stroke-linejoin="miter">
    ${parts.join("\n    ")}
  </g>`;
}

function iso7200ToSvg(sheet: SheetSettings): string {
  const tb = titleBlockRect(
    sheet.size,
    sheet.orientation ?? "portrait",
    "iso7200",
  );
  const f = normalizeTitleBlock(sheet.titleBlock);
  const layout = iso7200FieldLayout();
  const thick = 0.25;
  const labelFs = 1.6;
  const valueFs = 2.4;
  const pad = 0.6;
  const escape = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const parts: string[] = [
    `<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="#ffffff" stroke="#111" stroke-width="${thick}" />`,
  ];
  for (const cell of layout.cells) {
    parts.push(
      `<rect x="${cell.x}" y="${cell.y}" width="${cell.w}" height="${cell.h}" fill="none" stroke="#111" stroke-width="${thick}" />`,
    );
    parts.push(
      `<text x="${cell.x + pad}" y="${cell.y + 1.45}" font-size="${labelFs}" fill="#333" font-family="sans-serif">${escape(cell.label)}</text>`,
    );
    const raw = f[cell.key];
    const text = typeof raw === "string" ? raw : "";
    if (text) {
      parts.push(
        `<text x="${cell.x + pad}" y="${cell.y + cell.h - 1.2}" font-size="${valueFs}" fill="#111" font-family="sans-serif" font-weight="500">${escape(text)}</text>`,
      );
    }
  }

  const tx = tb.x;
  const ty = -(tb.y + tb.h);
  return `<g class="title-block title-block-iso7200" transform="translate(${tx} ${ty})" stroke-linecap="square" stroke-linejoin="miter">
    ${parts.join("\n    ")}
  </g>`;
}
