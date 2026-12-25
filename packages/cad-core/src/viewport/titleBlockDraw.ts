import {
  DIN6771_H_MM,
  DIN6771_W_MM,
  iso7200FieldLayout,
  normalizeTitleBlock,
  normalizeTitleBlockStyle,
} from "../domain/titleBlock";
import { titleBlockRect } from "../domain/sheet";
import type { SheetSettings } from "../domain/types";
import type { Vec2 } from "../domain/types";

type Vp = { center: Vec2; scale: number };

export function drawTitleBlock(
  ctx: CanvasRenderingContext2D,
  sheet: SheetSettings,
  worldToScreen: (
    p: Vec2,
    vp: Vp,
    w: number,
    h: number,
  ) => Vec2,
  vp: Vp,
  canvasW: number,
  canvasH: number,
) {
  const style = normalizeTitleBlockStyle(sheet.titleBlockStyle);
  if (style === "iso7200") {
    drawTitleBlockIso7200(ctx, sheet, worldToScreen, vp, canvasW, canvasH);
    return;
  }
  drawTitleBlockDin6771(ctx, sheet, worldToScreen, vp, canvasW, canvasH);
}

/**
 * Draw DIN 6771-1 Schriftfeld (180×27 mm) in the sheet bottom-right.
 * Local layout coords: origin = top-left of block, +Y down (mm).
 */
export function drawTitleBlockDin6771(
  ctx: CanvasRenderingContext2D,
  sheet: SheetSettings,
  worldToScreen: (
    p: Vec2,
    vp: Vp,
    w: number,
    h: number,
  ) => Vec2,
  vp: Vp,
  canvasW: number,
  canvasH: number,
) {
  const tb = titleBlockRect(sheet.size, sheet.orientation ?? "portrait");
  // Sheet Y increases up; screen Y increases down.
  const bl = worldToScreen({ x: tb.x, y: tb.y }, vp, canvasW, canvasH);
  const tr = worldToScreen(
    { x: tb.x + tb.w, y: tb.y + tb.h },
    vp,
    canvasW,
    canvasH,
  );
  const ox = Math.min(bl.x, tr.x);
  const oy = Math.min(bl.y, tr.y);
  const pxPerMmX = Math.abs(tr.x - bl.x) / DIN6771_W_MM;
  const pxPerMmY = Math.abs(tr.y - bl.y) / DIN6771_H_MM;

  const f = normalizeTitleBlock(sheet.titleBlock);
  /** DIN title-block stroke: 0.25 mm (screen px from sheet scale). */
  const strokeMm = 0.25;
  const strokePx = Math.max(0.5, strokeMm * pxPerMmX);
  const thick = strokePx;
  const thin = strokePx;

  const X = (mm: number) => ox + mm * pxPerMmX;
  const Y = (mm: number) => oy + mm * pxPerMmY;
  const W = (mm: number) => mm * pxPerMmX;
  const H = (mm: number) => mm * pxPerMmY;

  const strokeRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    width: number,
  ) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = "#111";
    ctx.strokeRect(X(x), Y(y), W(w), H(h));
  };

  const hLine = (x0: number, x1: number, y: number, width: number) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = "#111";
    ctx.beginPath();
    ctx.moveTo(X(x0), Y(y));
    ctx.lineTo(X(x1), Y(y));
    ctx.stroke();
  };

  const vLine = (x: number, y0: number, y1: number, width: number) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = "#111";
    ctx.beginPath();
    ctx.moveTo(X(x), Y(y0));
    ctx.lineTo(X(x), Y(y1));
    ctx.stroke();
  };

  const labelPx = Math.max(6, Math.min(10, 1.6 * pxPerMmY));
  const valuePx = Math.max(7, Math.min(13, 2.4 * pxPerMmY));
  const pad = 0.6;

  const fillLabel = (text: string, x: number, y: number, maxW?: number) => {
    ctx.fillStyle = "#333";
    ctx.font = `${labelPx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const t = maxW ? truncate(ctx, text, W(maxW) - W(pad) * 2) : text;
    ctx.fillText(t, X(x + pad), Y(y + 0.35));
  };

  const fillValue = (
    text: string,
    x: number,
    y: number,
    maxW: number,
    opts?: { align?: CanvasTextAlign; baseline?: CanvasTextBaseline },
  ) => {
    if (!text) return;
    ctx.fillStyle = "#111";
    ctx.font = `500 ${valuePx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = opts?.align ?? "left";
    ctx.textBaseline = opts?.baseline ?? "alphabetic";
    const t = truncate(ctx, text, W(maxW) - W(pad) * 2);
    const tx =
      opts?.align === "right"
        ? X(x + maxW - pad)
        : opts?.align === "center"
          ? X(x + maxW / 2)
          : X(x + pad);
    ctx.fillText(t, tx, Y(y));
  };

  // White fill
  ctx.fillStyle = "#fff";
  ctx.fillRect(X(0), Y(0), W(DIN6771_W_MM), H(DIN6771_H_MM));

  // --- Geometry (DIN 6771-1) ---
  // Outer thick frame
  strokeRect(0, 0, DIN6771_W_MM, DIN6771_H_MM, thick);

  // Top band 6 mm
  hLine(0, 180, 6, thick);
  // Top splits: Zul.Abw 70 | Oberfl 70 | Maßstab 40
  vLine(70, 0, 6, thin);
  vLine(140, 0, 6, thin);

  // Middle / bottom horizontal at y=18 (after 12 mm middle)
  hLine(0, 180, 18, thin);

  // Vertical: signatures 40 | Benennung 60 | right 80
  vLine(40, 6, 27, thin);
  vLine(100, 6, 27, thick);

  // Signature rows at y=10 and y=14
  hLine(0, 40, 10, thin);
  hLine(0, 40, 14, thin);

  // Right: Ersatz row at y=14; Blatt is y=18..27
  hLine(100, 180, 14, thin);
  vLine(140, 14, 18, thin);

  // --- Labels + values ---
  fillLabel("(Zul. Abw.)", 0, 0, 70);
  fillValue(f.zulAbw, 0, 5.2, 70);

  fillLabel("(Oberfl.)", 70, 0, 70);
  fillValue(f.surface, 70, 5.2, 70);

  fillLabel("Maßstab", 140, 0, 40);
  fillValue(f.scale, 140, 5.2, 40, { align: "center" });

  // Bearb. / Gepr. / Norm — label left, date+name
  const sig = (
    y0: number,
    lab: string,
    name: string,
    date: string,
  ) => {
    fillLabel(lab, 0, y0, 40);
    const line = [date, name].filter(Boolean).join("  ");
    fillValue(line, 0, y0 + 3.5, 40);
  };
  sig(6, "Bearb.", f.bearb, f.bearbDate);
  sig(10, "Gepr.", f.gepr, f.geprDate);
  sig(14, "Norm", f.norm, f.normDate);

  fillLabel("Benennung", 40, 6, 60);
  fillValue(f.title, 40, 14, 60);
  if (f.revision) {
    fillValue(`Rev. ${f.revision}`, 40, 17.2, 60);
  }

  fillLabel("Zeichnungsnummer", 100, 6, 80);
  fillValue(f.drawingNo, 100, 12.5, 80);

  fillLabel("(Ersatz für:)", 100, 14, 40);
  fillValue(f.replaces, 100, 17.5, 40);

  fillLabel("(Ersetzt durch:)", 140, 14, 40);
  fillValue(f.replacedBy, 140, 17.5, 40);

  fillLabel("(Schutzvermerk nach DIN 34 beachten)", 0, 18, 100);
  fillValue(f.company, 0, 25.5, 100);

  fillLabel("Blatt", 100, 18, 80);
  fillValue(f.sheet, 100, 25.5, 80, { align: "center" });
}

export function drawTitleBlockIso7200(
  ctx: CanvasRenderingContext2D,
  sheet: SheetSettings,
  worldToScreen: (
    p: Vec2,
    vp: Vp,
    w: number,
    h: number,
  ) => Vec2,
  vp: Vp,
  canvasW: number,
  canvasH: number,
) {
  const layout = iso7200FieldLayout();
  const tb = titleBlockRect(
    sheet.size,
    sheet.orientation ?? "portrait",
    "iso7200",
  );
  const bl = worldToScreen({ x: tb.x, y: tb.y }, vp, canvasW, canvasH);
  const tr = worldToScreen(
    { x: tb.x + tb.w, y: tb.y + tb.h },
    vp,
    canvasW,
    canvasH,
  );
  const ox = Math.min(bl.x, tr.x);
  const oy = Math.min(bl.y, tr.y);
  const pxPerMmX = Math.abs(tr.x - bl.x) / layout.width;
  const pxPerMmY = Math.abs(tr.y - bl.y) / layout.height;
  const f = normalizeTitleBlock(sheet.titleBlock);
  const strokePx = Math.max(0.5, 0.25 * pxPerMmX);
  const X = (mm: number) => ox + mm * pxPerMmX;
  const Y = (mm: number) => oy + mm * pxPerMmY;
  const W = (mm: number) => mm * pxPerMmX;
  const H = (mm: number) => mm * pxPerMmY;
  const labelPx = Math.max(6, Math.min(10, 1.6 * pxPerMmY));
  const valuePx = Math.max(7, Math.min(13, 2.4 * pxPerMmY));
  const pad = 0.6;

  ctx.fillStyle = "#fff";
  ctx.fillRect(X(0), Y(0), W(layout.width), H(layout.height));
  ctx.lineWidth = strokePx;
  ctx.strokeStyle = "#111";
  ctx.strokeRect(X(0), Y(0), W(layout.width), H(layout.height));

  for (const cell of layout.cells) {
    ctx.strokeRect(X(cell.x), Y(cell.y), W(cell.w), H(cell.h));
    ctx.fillStyle = "#333";
    ctx.font = `${labelPx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(
      truncate(ctx, cell.label, W(cell.w) - W(pad) * 2),
      X(cell.x + pad),
      Y(cell.y + 0.35),
    );
    const raw = f[cell.key];
    const text = typeof raw === "string" ? raw : "";
    if (!text) continue;
    ctx.fillStyle = "#111";
    ctx.font = `500 ${valuePx}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(
      truncate(ctx, text, W(cell.w) - W(pad) * 2),
      X(cell.x + pad),
      Y(cell.y + cell.h - 1.2),
    );
  }
}

function truncate(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxPx: number,
): string {
  if (maxPx <= 0) return "";
  if (ctx.measureText(text).width <= maxPx) return text;
  let t = text;
  while (t.length > 0 && ctx.measureText(`${t}…`).width > maxPx) {
    t = t.slice(0, -1);
  }
  return t.length ? `${t}…` : "";
}
