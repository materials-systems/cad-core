import { samplePolylineVertices } from "../domain/bulge";
import {
  arrowHead,
  dimensionLabelAngle,
  dimensionLabelForEntity,
  dimensionLayout,
} from "../domain/dimensionDraw";
import {
  DIM_TEXT_HEIGHT_MM,
  DIM_TOLERANCE_TEXT_SCALE,
  type DimLabelPieces,
} from "../domain/dimensionTolerance";
import { gdtLayout, pathCmdsToD, type GdtLayout } from "../domain/gdt";
import { visibleEntities } from "../domain/document";
import { samplePill } from "../domain/ellipsePill";
import { sheetExtentMm, titleBlockRect } from "../domain/sheet";
import { sampleCatmullRom } from "../domain/spline";
import { normalizeTitleBlockStyle } from "../domain/titleBlock";
import type { CadDocument, Vec2 } from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";
import { triggerDownload } from "./json";
import { sheetFrameToSvg } from "./sheetFrameSvg";
import { titleBlockToSvg } from "./titleBlockSvg";

function svgArrowPath(tip: Vec2, dirX: number, dirY: number): string {
  const [a, b, c] = arrowHead(tip, dirX, dirY);
  return `M${a.x} ${-a.y} L${b.x} ${-b.y} L${c.x} ${-c.y} Z`;
}

function layerColor(doc: CadDocument, layerId: string): string {
  return doc.layers.find((l) => l.id === layerId)?.color ?? "#111";
}

export function documentToSvg(doc: CadDocument): string {
  const ents = visibleEntities(doc);
  let minX = 0;
  let minY = 0;
  let maxX = 100;
  let maxY = 100;
  const pad = 10;
  const parts: string[] = [];

  function expand(x: number, y: number) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  for (const e of ents) {
    const stroke = e.stroke ?? layerColor(doc, e.layerId);
    const sw = e.strokeWidthMm ?? 0.25;
    const dash =
      e.lineStyle === "dashed"
        ? ` stroke-dasharray="2 1.2"`
        : e.lineStyle === "center"
          ? ` stroke-dasharray="4 1.2 0.6 1.2"`
          : "";
    if (e.type === "line") {
      expand(e.start.x, e.start.y);
      expand(e.end.x, e.end.y);
      parts.push(
        `<line x1="${e.start.x}" y1="${-e.start.y}" x2="${e.end.x}" y2="${-e.end.y}" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (e.type === "rect") {
      expand(e.origin.x, e.origin.y);
      expand(e.origin.x + e.width, e.origin.y + e.height);
      parts.push(
        `<rect x="${Math.min(e.origin.x, e.origin.x + e.width)}" y="${-Math.max(e.origin.y, e.origin.y + e.height)}" width="${Math.abs(e.width)}" height="${Math.abs(e.height)}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (e.type === "circle") {
      expand(e.center.x - e.radius, e.center.y - e.radius);
      expand(e.center.x + e.radius, e.center.y + e.radius);
      parts.push(
        `<circle cx="${e.center.x}" cy="${-e.center.y}" r="${e.radius}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (e.type === "ellipse") {
      expand(e.center.x - e.radiusX, e.center.y - e.radiusY);
      expand(e.center.x + e.radiusX, e.center.y + e.radiusY);
      parts.push(
        `<ellipse cx="${e.center.x}" cy="${-e.center.y}" rx="${Math.abs(e.radiusX)}" ry="${Math.abs(e.radiusY)}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    } else if (e.type === "pill") {
      const pts = samplePill(e.origin, e.width, e.height, 16);
      for (const v of pts) expand(v.x, v.y);
      if (pts.length >= 2) {
        const d = pts
          .map((v, i) => `${i === 0 ? "M" : "L"}${v.x} ${-v.y}`)
          .join(" ");
        parts.push(
          `<path d="${d} Z" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
        );
      }
    } else if (e.type === "dimension") {
      const layout = dimensionLayout(e.from, e.to, e.offset, e.shownText);
      for (const p of [
        layout.extA0,
        layout.extA1,
        layout.extB0,
        layout.extB1,
        layout.dimA,
        layout.dimB,
      ]) {
        expand(p.x, p.y);
      }
      // SVG y is flipped (−y); rotate text in that space and keep upright.
      const angDeg =
        (dimensionLabelAngle(layout.ux, -layout.uy) * 180) / Math.PI;
      parts.push(
        `<line x1="${layout.extA0.x}" y1="${-layout.extA0.y}" x2="${layout.extA1.x}" y2="${-layout.extA1.y}" stroke="${stroke}" stroke-width="${sw}" />`,
        `<line x1="${layout.extB0.x}" y1="${-layout.extB0.y}" x2="${layout.extB1.x}" y2="${-layout.extB1.y}" stroke="${stroke}" stroke-width="${sw}" />`,
        `<line x1="${layout.dimA.x}" y1="${-layout.dimA.y}" x2="${layout.dimB.x}" y2="${-layout.dimB.y}" stroke="${stroke}" stroke-width="${sw}" />`,
        `<path d="${svgArrowPath(layout.dimA, -layout.ux, -layout.uy)}" fill="${stroke}" stroke="none" />`,
        `<path d="${svgArrowPath(layout.dimB, layout.ux, layout.uy)}" fill="${stroke}" stroke="none" />`,
        dimensionLabelToSvg(
          layout.mid,
          angDeg,
          stroke,
          dimensionLabelForEntity(e),
        ),
      );
    } else if (e.type === "polyline" && e.vertices.length >= 2) {
      const samples = samplePolylineVertices(e.vertices, e.closed, 48);
      for (const v of samples) expand(v.x, v.y);
      if (samples.length >= 2) {
        const d = samples
          .map((v, i) => `${i === 0 ? "M" : "L"}${v.x} ${-v.y}`)
          .join(" ");
        parts.push(
          `<path d="${d}${e.closed ? " Z" : ""}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
        );
      }
    } else if (e.type === "arc") {
      expand(e.center.x - e.radius, e.center.y - e.radius);
      expand(e.center.x + e.radius, e.center.y + e.radius);
      const x0 = e.center.x + Math.cos(e.startAngle) * e.radius;
      const y0 = e.center.y + Math.sin(e.startAngle) * e.radius;
      const x1 = e.center.x + Math.cos(e.endAngle) * e.radius;
      const y1 = e.center.y + Math.sin(e.endAngle) * e.radius;
      let sweep = e.endAngle - e.startAngle;
      if (e.ccw) {
        while (sweep <= 0) sweep += Math.PI * 2;
      } else {
        while (sweep >= 0) sweep -= Math.PI * 2;
      }
      const large = Math.abs(sweep) > Math.PI ? 1 : 0;
      const sweepFlag = e.ccw ? 0 : 1; // SVG y is flipped via -y
      parts.push(
        `<path d="M ${x0} ${-y0} A ${e.radius} ${e.radius} 0 ${large} ${sweepFlag} ${x1} ${-y1}" fill="none" stroke="${stroke}" stroke-width="${sw}" />`,
      );
    } else if (e.type === "text") {
      expand(e.origin.x, e.origin.y);
      expand(e.origin.x + e.content.length * e.heightMm * 0.6, e.origin.y + e.heightMm);
      parts.push(
        `<text x="${e.origin.x}" y="${-e.origin.y}" font-size="${e.heightMm}" fill="${stroke}">${escapeXml(e.content)}</text>`,
      );
    } else if (e.type === "gdtFrame" || e.type === "datumTag") {
      const layout = gdtLayout(e);
      expand(layout.bounds.minX, layout.bounds.minY);
      expand(layout.bounds.maxX, layout.bounds.maxY);
      parts.push(gdtLayoutToSvg(layout, stroke, sw));
    } else if (e.type === "spline" && e.controlPoints.length >= 2) {
      const samples = sampleCatmullRom(e.controlPoints, 16, !!e.closed);
      for (const v of samples) expand(v.x, v.y);
      const d = samples
        .map((v, i) => `${i === 0 ? "M" : "L"}${v.x} ${-v.y}`)
        .join(" ");
      parts.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash} />`,
      );
    }
  }

  const sheet = doc.sheet ?? DEFAULT_SHEET();
  if (sheet.mode === "document" && sheet.showTitleBlock) {
    const tb = titleBlockRect(
      sheet.size,
      sheet.orientation ?? "portrait",
      normalizeTitleBlockStyle(sheet.titleBlockStyle),
    );
    expand(tb.x, tb.y);
    expand(tb.x + tb.w, tb.y + tb.h);
  }
  const frameSvg = sheetFrameToSvg(sheet);
  if (frameSvg && sheet.mode === "document") {
    expand(0, 0);
    const { width, height } = sheetExtentMm(
      sheet.size,
      sheet.orientation ?? "portrait",
    );
    expand(width, height);
  }
  const titleBlock = titleBlockToSvg(sheet);
  const extras = [frameSvg, titleBlock].filter(Boolean).join("\n    ");

  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-(maxY + pad)} ${w} ${h}" width="${w}mm" height="${h}mm">
  <g stroke-linecap="round" stroke-linejoin="round">
    ${parts.join("\n    ")}
    ${extras}
  </g>
</svg>
`;
}

function approxTextWidthMm(text: string, heightMm: number): number {
  return text.length * heightMm * 0.55;
}

function svgNum(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return String(r);
}

/** ISO 129-1: nominal on the main baseline; deviations/limits as smaller stacked figures. */
export function dimensionLabelToSvg(
  mid: Vec2,
  angDeg: number,
  stroke: string,
  pieces: DimLabelPieces,
): string {
  const x = mid.x;
  const y = -mid.y;
  const h = DIM_TEXT_HEIGHT_MM;
  if (!pieces.stack) {
    return `<text x="${x}" y="${y}" font-size="${h}" fill="${stroke}" text-anchor="middle" dominant-baseline="text-after-edge" transform="rotate(${angDeg} ${x} ${y})">${pieces.line}</text>`;
  }
  const th = h * DIM_TOLERANCE_TEXT_SCALE;
  const { prefix, upper, lower, suffix } = pieces.stack;
  const prefixW = approxTextWidthMm(prefix, h);
  const stackW = Math.max(
    approxTextWidthMm(upper, th),
    approxTextWidthMm(lower, th),
  );
  const suffixW = approxTextWidthMm(suffix, h);
  const gap = 0.35;
  const total =
    prefixW + gap + stackW + (suffix.length > 0 ? gap + suffixW : 0);
  const left = -total / 2;
  const stackX = left + prefixW + gap;
  const suffixX = stackX + stackW + (suffix.length > 0 ? gap : 0);
  const dy = th * 0.55;
  const texts: string[] = [];
  if (prefix) {
    texts.push(
      `<text x="${svgNum(left)}" y="0" font-size="${svgNum(h)}" fill="${stroke}" text-anchor="start" dominant-baseline="text-after-edge">${escapeXml(prefix)}</text>`,
    );
  }
  texts.push(
    `<text x="${svgNum(stackX)}" y="${svgNum(-dy)}" font-size="${svgNum(th)}" fill="${stroke}" text-anchor="start" dominant-baseline="text-after-edge">${escapeXml(upper)}</text>`,
    `<text x="${svgNum(stackX)}" y="${svgNum(dy)}" font-size="${svgNum(th)}" fill="${stroke}" text-anchor="start" dominant-baseline="text-after-edge">${escapeXml(lower)}</text>`,
  );
  if (suffix) {
    texts.push(
      `<text x="${svgNum(suffixX)}" y="0" font-size="${svgNum(h)}" fill="${stroke}" text-anchor="start" dominant-baseline="text-after-edge">${escapeXml(suffix)}</text>`,
    );
  }
  return `<g transform="translate(${svgNum(x)} ${svgNum(y)}) rotate(${svgNum(angDeg)})">${texts.join("")}</g>`;
}

function gdtLayoutToSvg(layout: GdtLayout, stroke: string, sw: number): string {
  const bits: string[] = [];
  for (const s of layout.segs) {
    bits.push(
      `<line x1="${s.a.x}" y1="${-s.a.y}" x2="${s.b.x}" y2="${-s.b.y}" stroke="${stroke}" stroke-width="${sw}" fill="none" />`,
    );
  }
  for (const poly of layout.polys) {
    if (poly.points.length < 2) continue;
    const d = poly.points
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${-p.y}`)
      .join(" ");
    bits.push(
      `<path d="${d}${poly.closed ? " Z" : ""}" ${poly.filled ? `fill="${stroke}"` : `fill="none"`} stroke="${stroke}" stroke-width="${sw}" />`,
    );
  }
  for (const sym of layout.symbols) {
    const d = pathCmdsToD(sym.cmds, true);
    if (d) {
      bits.push(
        `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" />`,
      );
    }
  }
  for (const g of layout.glyphs) {
    bits.push(
      `<text x="${g.at.x}" y="${-g.at.y}" font-size="${g.height}" fill="${stroke}" text-anchor="middle" dominant-baseline="middle" transform="rotate(${-(g.rotationDeg)} ${g.at.x} ${-g.at.y})">${escapeXml(g.text)}</text>`,
    );
  }
  return bits.join("\n    ");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function downloadSvg(doc: CadDocument): void {
  const blob = new Blob([documentToSvg(doc)], { type: "image/svg+xml" });
  triggerDownload(
    blob,
    `${doc.name.replace(/[^\w.-]+/g, "_") || "drawing"}.svg`,
  );
}
