import { describe, expect, it } from "vitest";
import { createDefaultDocument, addEntity } from "./document";
import {
  drawingSheetHasOverlaps,
  generateDrawingSheet,
  generateDrawingSheetFromDocument,
  generatorTitleBlockCells,
  titleBlockCellsOverlap,
  titleBlockRectOnSheet,
  type SheetTitleMeta,
  type SheetViewInput,
  type SheetViewStroke,
} from "./sheetGenerator";
import {
  ISO_SCALES,
  layoutSheetViews,
  placedViewsInsideArea,
  placedViewsOverlap,
} from "./sheetLayout";
import { innerDrawingArea, rectContains, rectsOverlap } from "./sheetFormats";
import { migrateDocument } from "./migrate";

const META: SheetTitleMeta = {
  title: "Bracket",
  drawingNumber: "DRW-100",
  revision: "A",
  scale: "auto",
  units: "mm",
  projection: "third",
  material: "Al 6061",
  author: "Ada",
  date: "2020-01-02",
  company: "Example GmbH",
};

function rectStrokes(
  x: number,
  y: number,
  w: number,
  h: number,
): SheetViewStroke[] {
  return [
    { layer: "visible", x1: x, y1: y, x2: x + w, y2: y },
    { layer: "visible", x1: x + w, y1: y, x2: x + w, y2: y + h },
    { layer: "visible", x1: x + w, y1: y + h, x2: x, y2: y + h },
    { layer: "visible", x1: x, y1: y + h, x2: x, y2: y },
  ];
}

function boxViews(lx: number, ly: number, lz: number): SheetViewInput[] {
  return [
    { kind: "front", strokes: rectStrokes(0, 0, lx, lz) },
    { kind: "top", strokes: rectStrokes(0, 0, lx, ly) },
    { kind: "right", strokes: rectStrokes(0, 0, ly, lz) },
    { kind: "isometric", strokes: rectStrokes(0, 0, lx + ly, lz + ly * 0.5) },
  ];
}

describe("generator title block", () => {
  it("cells do not overlap and sit in the 180×35 mm block", () => {
    const cells = generatorTitleBlockCells();
    expect(titleBlockCellsOverlap(cells)).toBe(false);
    expect(cells.some((c) => c.key === "title")).toBe(true);
    expect(cells.some((c) => c.key === "drawingNumber")).toBe(true);
    expect(cells.some((c) => c.key === "projection")).toBe(true);
    for (const c of cells) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(180 + 1e-6);
      expect(c.y + c.h).toBeLessThanOrEqual(35 + 1e-6);
    }
  });

  it("places the title block in the bottom-right of the inner frame", () => {
    const inner = innerDrawingArea("A4", "portrait");
    const tb = titleBlockRectOnSheet("A4", "portrait");
    expect(tb.x + tb.w).toBeCloseTo(inner.x + inner.w);
    expect(tb.y).toBeCloseTo(inner.y);
    expect(tb.w).toBe(180);
    expect(tb.h).toBe(35);
  });
});

describe("automatic scale and multi-view placement", () => {
  it("picks 1:1 for a small 40×20×10 box on A4 landscape", () => {
    const sheet = generateDrawingSheet({
      format: "A4",
      orientation: "landscape",
      title: META,
      views: boxViews(40, 20, 10),
    });
    expect(sheet.scale.label).toBe("1:1");
    expect(sheet.layout?.fits).toBe(true);
    expect(placedViewsOverlap(sheet.layout!.views)).toBe(false);
    expect(placedViewsInsideArea(sheet.layout!.views, sheet.layout!.viewArea)).toBe(
      true,
    );
    expect(drawingSheetHasOverlaps(sheet)).toBe(false);
  });

  it("selects a reduction scale for a large part on A4", () => {
    const sheet = generateDrawingSheet({
      format: "A4",
      orientation: "portrait",
      title: META,
      views: boxViews(400, 300, 80),
    });
    expect(sheet.scale.ratio).toBeLessThan(1);
    expect(ISO_SCALES.some((s) => s.label === sheet.scale.label)).toBe(true);
    expect(sheet.layout?.fits).toBe(true);
    expect(placedViewsOverlap(sheet.layout!.views)).toBe(false);
  });

  it("third angle puts top above front and right to the right", () => {
    const sheet = generateDrawingSheet({
      format: "A3",
      orientation: "landscape",
      projection: "third",
      title: { ...META, projection: "third" },
      views: boxViews(60, 40, 20),
    });
    const front = sheet.layout!.views.find((v) => v.kind === "front")!;
    const top = sheet.layout!.views.find((v) => v.kind === "top")!;
    const right = sheet.layout!.views.find((v) => v.kind === "right")!;
    expect(top.sheetRect.y).toBeGreaterThan(front.sheetRect.y + front.sheetRect.h - 1e-6);
    expect(right.sheetRect.x).toBeGreaterThan(
      front.sheetRect.x + front.sheetRect.w - 1e-6,
    );
  });

  it("first angle puts top below front and right to the left", () => {
    const sheet = generateDrawingSheet({
      format: "A3",
      orientation: "landscape",
      projection: "first",
      title: { ...META, projection: "first" },
      views: boxViews(60, 40, 20),
    });
    const front = sheet.layout!.views.find((v) => v.kind === "front")!;
    const top = sheet.layout!.views.find((v) => v.kind === "top")!;
    const right = sheet.layout!.views.find((v) => v.kind === "right")!;
    expect(top.sheetRect.y + top.sheetRect.h).toBeLessThan(
      front.sheetRect.y + 1e-6,
    );
    expect(right.sheetRect.x + right.sheetRect.w).toBeLessThan(
      front.sheetRect.x + 1e-6,
    );
  });

  it("aligns front and top on the shared X origin", () => {
    const layout = layoutSheetViews({
      format: "A3",
      orientation: "landscape",
      projection: "third",
      views: [
        { kind: "front", bounds: { minX: 0, minY: 0, maxX: 60, maxY: 20 } },
        { kind: "top", bounds: { minX: 0, minY: 0, maxX: 60, maxY: 40 } },
      ],
      titleBlockHeightMm: 35,
    });
    const front = layout.views.find((v) => v.kind === "front")!;
    const top = layout.views.find((v) => v.kind === "top")!;
    expect(front.originX).toBeCloseTo(top.originX);
  });

  it("views stay out of the title-block rectangle", () => {
    const sheet = generateDrawingSheet({
      format: "ANSI_B",
      orientation: "landscape",
      title: META,
      views: boxViews(80, 50, 25),
    });
    const tb = sheet.titleBlock.rect;
    for (const v of sheet.layout!.views) {
      expect(rectsOverlap(v.occupiedRect, tb)).toBe(false);
      expect(rectContains(sheet.inner, v.sheetRect)).toBe(true);
    }
  });
});

describe("generateDrawingSheetFromDocument", () => {
  it("packs sketch entities as a front view and keeps document metadata", () => {
    let doc = createDefaultDocument("plate");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "e1",
      type: "line",
      layerId,
      start: { x: 0, y: 0 },
      end: { x: 30, y: 0 },
    });
    doc = addEntity(doc, {
      id: "e2",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 30, y: 0 },
      offset: 10,
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    doc = {
      ...doc,
      sheet: {
        ...doc.sheet!,
        mode: "document",
        size: "A4",
        titleBlock: {
          ...doc.sheet!.titleBlock,
          title: "Plate",
          drawingNo: "P-1",
        },
      },
    };
    const sheet = generateDrawingSheetFromDocument(doc);
    expect(sheet.titleBlock.cells.length).toBeGreaterThan(0);
    expect(sheet.primitives.some((p) => p.layer === "visible")).toBe(true);
    expect(sheet.primitives.some((p) => p.layer === "dimension")).toBe(true);
    expect(sheet.primitives.some((p) => p.kind === "text" && p.text.includes("Plate"))).toBe(
      true,
    );
  });
});

describe("migrate projection / A0", () => {
  it("defaults missing projection to third and accepts A0", () => {
    const raw = createDefaultDocument("old");
    const { projection: _p, ...rest } = raw.sheet!;
    const migrated = migrateDocument({
      ...raw,
      sheet: { ...rest, size: "A0" },
    });
    expect(migrated.sheet?.projection).toBe("third");
    expect(migrated.sheet?.size).toBe("A0");
  });
});
