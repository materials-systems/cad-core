import {
  computeSheetFrame,
  ISO5457_GRID_LABEL_MM,
  normalizeSheetFrameStyle,
} from "../domain/sheetFrame";
import type { SheetSettings, Vec2 } from "../domain/types";

type Vp = { center: Vec2; scale: number };

export function drawSheetFrame(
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
  const geom = computeSheetFrame(
    sheet.size,
    sheet.orientation ?? "portrait",
    normalizeSheetFrameStyle(sheet.sheetFrame),
    {
      grid: sheet.sheetFrameGrid !== false,
      trimMarks: sheet.sheetFrameTrimMarks === true,
    },
  );
  if (!geom) return;

  const mm = (p: Vec2) => worldToScreen(p, vp, canvasW, canvasH);
  const origin = mm({ x: 0, y: 0 });
  const unit = mm({ x: 1, y: 0 });
  const pxPerMm = Math.abs(unit.x - origin.x);

  ctx.save();
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = "#111";
  ctx.fillStyle = "#111";
  for (const l of geom.lines) {
    const a = mm({ x: l.x1, y: l.y1 });
    const b = mm({ x: l.x2, y: l.y2 });
    ctx.lineWidth = Math.max(0.75, l.widthMm * pxPerMm);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  const labelPx = Math.max(7, ISO5457_GRID_LABEL_MM * pxPerMm);
  ctx.font = `${labelPx}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const lab of geom.labels) {
    const p = mm({ x: lab.x, y: lab.y });
    ctx.fillText(lab.text, p.x, p.y);
  }
  ctx.restore();
}
