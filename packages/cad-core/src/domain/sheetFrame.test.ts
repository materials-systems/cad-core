import { describe, expect, it } from "vitest";
import {
  ISO5457_CENTERING_MARK_MM,
  ISO5457_FRAME_LINE_MM,
  ISO5457_GRID_FIELD_MM,
  ISO5457_GRID_LINE_MM,
  ISO5457_LEFT_MARGIN_MM,
  ISO5457_OTHER_MARGIN_MM,
  computeSheetFrame,
  iso5457DrawingArea,
  iso5457GridBoundaries,
  iso5457GridFieldCount,
  normalizeSheetFrameStyle,
} from "./sheetFrame";

function dist(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

function pointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eps = 1e-6,
): boolean {
  const d = dist(x1, y1, x2, y2);
  if (d < eps) return dist(px, py, x1, y1) < eps;
  const t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / (d * d);
  if (t < -eps || t > 1 + eps) return false;
  const qx = x1 + t * (x2 - x1);
  const qy = y1 + t * (y2 - y1);
  return dist(px, py, qx, qy) < 1e-6;
}

describe("ISO 5457 sheet frame", () => {
  it("treats missing / unknown styles as none (back-compat)", () => {
    expect(normalizeSheetFrameStyle(undefined)).toBe("none");
    expect(normalizeSheetFrameStyle("din6771")).toBe("none");
    expect(normalizeSheetFrameStyle("iso5457")).toBe("iso5457");
  });

  it("returns null when the frame option is off", () => {
    expect(computeSheetFrame("A4", "portrait", "none")).toBeNull();
  });

  it("A4 portrait: 20 mm left / 10 mm other margins and 180×277 mm drawing area", () => {
    // https://isogram.design/guides/iso-5457-sheet-borders/
    const area = iso5457DrawingArea("A4", "portrait");
    expect(area).toEqual({ x: 20, y: 10, w: 180, h: 277 });
    const geom = computeSheetFrame("A4", "portrait", "iso5457");
    expect(geom).not.toBeNull();
    expect(geom!.sheet).toEqual({ width: 210, height: 297 });
    expect(geom!.drawingArea).toEqual(area);
    expect(geom!.margins).toEqual({
      left: ISO5457_LEFT_MARGIN_MM,
      right: ISO5457_OTHER_MARGIN_MM,
      top: ISO5457_OTHER_MARGIN_MM,
      bottom: ISO5457_OTHER_MARGIN_MM,
    });
    const frame = geom!.lines.filter((l) => l.kind === "frame");
    expect(frame).toHaveLength(4);
    expect(frame.every((l) => l.widthMm === ISO5457_FRAME_LINE_MM)).toBe(true);
  });

  it("A0 portrait: 811×1169 mm drawing area", () => {
    const area = iso5457DrawingArea("A0", "portrait");
    expect(area).toEqual({ x: 20, y: 10, w: 811, h: 1169 });
    const geom = computeSheetFrame("A0", "portrait", "iso5457")!;
    expect(geom.sheet).toEqual({ width: 841, height: 1189 });
  });

  it("A3 landscape: 390×277 mm drawing area", () => {
    // https://isogram.design/guides/iso-5457-sheet-borders/
    const area = iso5457DrawingArea("A3", "landscape");
    expect(area).toEqual({ x: 20, y: 10, w: 390, h: 277 });
    const geom = computeSheetFrame("A3", "landscape", "iso5457")!;
    expect(geom.sheet).toEqual({ width: 420, height: 297 });
    expect(geom.drawingArea).toEqual(area);
  });

  it("A4 portrait grid: 4 number fields and 6 letter fields from the 50 mm rule", () => {
    // https://cadsetterout.com/drawing-standards/grid-reference-frame/
    expect(iso5457GridFieldCount(210)).toBe(4);
    expect(iso5457GridFieldCount(297)).toBe(6);
    expect(iso5457GridBoundaries(210, 4)).toEqual([0, 55, 105, 155, 210]);
    expect(iso5457GridBoundaries(297, 6)).toEqual([
      0, 48.5, 98.5, 148.5, 198.5, 248.5, 297,
    ]);

    const geom = computeSheetFrame("A4", "portrait", "iso5457")!;
    expect(geom.numberBands.map((b) => b.id)).toEqual(["1", "2", "3", "4"]);
    expect(geom.letterBands.map((b) => b.id)).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
    ]);
    expect(geom.letterBands[0]!.end).toBe(297);
    expect(geom.letterBands[5]!.start).toBe(0);
    expect(geom.labels.some((l) => l.text === "I" || l.text === "O")).toBe(
      false,
    );
    expect(
      geom.lines.filter((l) => l.kind === "grid").every((l) => l.widthMm === ISO5457_GRID_LINE_MM),
    ).toBe(true);
    expect(ISO5457_GRID_FIELD_MM).toBe(50);
  });

  it("A3 landscape grid: 8 number fields and 6 letter fields", () => {
    const geom = computeSheetFrame("A3", "landscape", "iso5457")!;
    expect(geom.numberBands).toHaveLength(8);
    expect(geom.letterBands).toHaveLength(6);
    expect(geom.numberBands.map((b) => b.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    expect(iso5457GridBoundaries(420, 8)).toEqual([
      0, 60, 110, 160, 210, 260, 310, 360, 420,
    ]);
  });

  it("places four 10 mm centring marks through the frame-edge midpoints", () => {
    const geom = computeSheetFrame("A4", "portrait", "iso5457")!;
    const marks = geom.lines.filter((l) => l.kind === "centering");
    expect(marks).toHaveLength(4);
    expect(marks.every((m) => m.widthMm === ISO5457_FRAME_LINE_MM)).toBe(true);
    expect(
      marks.every(
        (m) =>
          Math.abs(dist(m.x1, m.y1, m.x2, m.y2) - ISO5457_CENTERING_MARK_MM) <
          1e-9,
      ),
    ).toBe(true);
    const midpoints = [
      { x: 105, y: 10 },
      { x: 105, y: 287 },
      { x: 20, y: 148.5 },
      { x: 200, y: 148.5 },
    ];
    for (const p of midpoints) {
      const hit = marks.some((m) =>
        pointOnSegment(p.x, p.y, m.x1, m.y1, m.x2, m.y2),
      );
      expect(hit, `midpoint ${p.x},${p.y}`).toBe(true);
    }
  });

  it("A4 labels sit only on the top and right; A3 labels sit on all four sides", () => {
    const a4 = computeSheetFrame("A4", "portrait", "iso5457")!;
    expect(a4.labels.some((l) => l.text === "1" && l.y > 280)).toBe(true);
    expect(a4.labels.some((l) => l.text === "A" && l.x > 200)).toBe(true);
    expect(a4.labels.some((l) => l.y < 20 && /^\d+$/.test(l.text))).toBe(false);
    expect(a4.labels.some((l) => l.x < 25 && /^[A-Z]$/.test(l.text))).toBe(
      false,
    );

    const a3 = computeSheetFrame("A3", "landscape", "iso5457")!;
    expect(a3.labels.some((l) => l.text === "1" && l.y > 280)).toBe(true);
    expect(a3.labels.some((l) => l.text === "1" && l.y < 20)).toBe(true);
    expect(a3.labels.some((l) => l.text === "A" && l.x > 400)).toBe(true);
    expect(a3.labels.some((l) => l.text === "A" && l.x < 25)).toBe(true);
  });

  it("omits grid lines and labels when grid is false, and draws trim marks when asked", () => {
    const noGrid = computeSheetFrame("A4", "portrait", "iso5457", {
      grid: false,
    })!;
    expect(noGrid.lines.some((l) => l.kind === "grid")).toBe(false);
    expect(noGrid.labels).toEqual([]);
    expect(noGrid.lines.some((l) => l.kind === "trim")).toBe(false);

    const withTrim = computeSheetFrame("A4", "portrait", "iso5457", {
      grid: false,
      trimMarks: true,
    })!;
    const trim = withTrim.lines.filter((l) => l.kind === "trim");
    expect(trim).toHaveLength(8);
  });
});
