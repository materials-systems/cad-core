import { describe, expect, it } from "vitest";
import {
  generateDrawingSheet,
  type SheetTitleMeta,
  type SheetViewInput,
  type SheetViewStroke,
} from "../domain/sheetGenerator";
import { drawingSheetToDxf } from "./sheetGeneratorDxf";
import { drawingSheetToSvg } from "./sheetGeneratorSvg";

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
  layer: SheetViewStroke["layer"] = "visible",
): SheetViewStroke[] {
  return [
    { layer, x1: x, y1: y, x2: x + w, y2: y },
    { layer, x1: x + w, y1: y, x2: x + w, y2: y + h },
    { layer, x1: x + w, y1: y + h, x2: x, y2: y + h },
    { layer, x1: x, y1: y + h, x2: x, y2: y },
  ];
}

function sampleViews(): SheetViewInput[] {
  return [
    {
      kind: "front",
      strokes: [
        ...rectStrokes(0, 0, 40, 10, "visible"),
        { layer: "hidden", x1: 0, y1: 5, x2: 40, y2: 5 },
        { layer: "center", x1: 20, y1: -2, x2: 20, y2: 12 },
      ],
      dimensions: [
        {
          from: { x: 0, y: 0 },
          to: { x: 40, y: 0 },
          offset: 8,
          tolerance: { kind: "symmetric", value: 0.1 },
        },
      ],
      gdt: [
        {
          id: "g1",
          type: "gdtFrame",
          layerId: "gdt",
          origin: { x: 42, y: 2 },
          characteristic: "flatness",
          value: 0.05,
        },
      ],
    },
    { kind: "top", strokes: rectStrokes(0, 0, 40, 20) },
    { kind: "right", strokes: rectStrokes(0, 0, 20, 10) },
  ];
}

describe("generated sheet SVG", () => {
  it("is deterministic and sized to the sheet in millimetres", () => {
    const input = {
      format: "A4" as const,
      orientation: "landscape" as const,
      title: META,
      views: sampleViews(),
      zones: true,
    };
    const a = drawingSheetToSvg(generateDrawingSheet(input));
    const b = drawingSheetToSvg(generateDrawingSheet(input));
    expect(a).toBe(b);
    expect(a).toContain('width="297mm"');
    expect(a).toContain('height="210mm"');
    expect(a).toContain('data-format="A4"');
    expect(a).toContain('data-projection="third"');
    expect(a).toContain("data-scale=");
  });

  it("separates layers for border, title block, edges, and dimensions", () => {
    const svg = drawingSheetToSvg(
      generateDrawingSheet({
        format: "A4",
        orientation: "landscape",
        title: META,
        views: sampleViews(),
      }),
    );
    expect(svg).toContain('data-layer="SHEET-BORDER"');
    expect(svg).toContain('data-layer="TITLE-BLOCK"');
    expect(svg).toContain('data-layer="VISIBLE"');
    expect(svg).toContain('data-layer="HIDDEN"');
    expect(svg).toContain('data-layer="CENTER"');
    expect(svg).toContain('data-layer="DIMENSION"');
    expect(svg).toContain('data-layer="GDT"');
    expect(svg).toContain("Bracket");
    expect(svg).toContain("DRW-100");
    expect(svg).toContain("Al 6061");
    expect(svg.indexOf('data-layer="SHEET-BORDER"')).toBeLessThan(
      svg.indexOf('data-layer="VISIBLE"'),
    );
  });

  it("snapshot: A4 landscape third-angle sheet with a 40×20×10 box", () => {
    const svg = drawingSheetToSvg(
      generateDrawingSheet({
        format: "A4",
        orientation: "landscape",
        title: META,
        views: sampleViews(),
        zones: false,
      }),
    );
    expect(svg).toMatchSnapshot();
  });

  it("ANSI D portrait has matching SVG page size", () => {
    const svg = drawingSheetToSvg(
      generateDrawingSheet({
        format: "ANSI_D",
        orientation: "portrait",
        title: META,
        views: sampleViews(),
        zones: false,
      }),
    );
    expect(svg).toContain('width="558.8mm"');
    expect(svg).toContain('height="863.6mm"');
  });
});

describe("generated sheet DXF", () => {
  it("writes dedicated layers and linetypes", () => {
    const dxf = drawingSheetToDxf(
      generateDrawingSheet({
        format: "A3",
        orientation: "landscape",
        title: META,
        views: sampleViews(),
      }),
    );
    expect(dxf).toContain("SHEET-BORDER");
    expect(dxf).toContain("TITLE-BLOCK");
    expect(dxf).toContain("VISIBLE");
    expect(dxf).toContain("HIDDEN");
    expect(dxf).toContain("CENTER");
    expect(dxf).toContain("DIMENSION");
    expect(dxf).toContain("DASHED");
    expect(dxf.startsWith("0\nSECTION")).toBe(true);
    expect(dxf.endsWith("EOF")).toBe(true);
  });
});
