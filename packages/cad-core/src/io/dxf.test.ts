import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "../domain/document";
import type { CadDocument, CadEntity } from "../domain/types";
import { documentToDxf } from "./dxf";
import { importDxf } from "./dxfImport";
import { openDocumentText } from "./openDocument";
import otherCadSample from "./fixtures/other-cad-sample.dxf?raw";

function ents(doc: CadDocument): CadEntity[] {
  return doc.entityOrder.map((id) => doc.entities[id]!).filter(Boolean);
}

function byType<T extends CadEntity["type"]>(doc: CadDocument, type: T) {
  return ents(doc).filter((e) => e.type === type) as Extract<
    CadEntity,
    { type: T }
  >[];
}

function sampleDoc(): CadDocument {
  let doc = createDefaultDocument("round-trip");
  const layerId = doc.layers[0]!.id;
  doc.layers[0]!.name = "OUTLINE";
  doc = addEntity(doc, {
    id: "e-line",
    type: "line",
    layerId,
    lineStyle: "dashed",
    start: { x: 0, y: 0 },
    end: { x: 40, y: 0 },
  });
  doc = addEntity(doc, {
    id: "e-circle",
    type: "circle",
    layerId,
    center: { x: 20, y: 20 },
    radius: 8,
  });
  doc = addEntity(doc, {
    id: "e-arc",
    type: "arc",
    layerId,
    center: { x: 50, y: 10 },
    radius: 6,
    startAngle: 0,
    endAngle: Math.PI / 2,
    ccw: true,
  });
  doc = addEntity(doc, {
    id: "e-poly",
    type: "polyline",
    layerId,
    closed: true,
    vertices: [
      { x: 0, y: 30 },
      { x: 10, y: 30 },
      { x: 10, y: 40, bulge: 0.2 },
      { x: 0, y: 40 },
    ],
  });
  doc = addEntity(doc, {
    id: "e-spline",
    type: "spline",
    layerId,
    controlPoints: [
      { x: 60, y: 0 },
      { x: 70, y: 12 },
      { x: 80, y: 0 },
    ],
  });
  doc = addEntity(doc, {
    id: "e-text",
    type: "text",
    layerId,
    origin: { x: 0, y: 50 },
    content: "Hello DXF",
    heightMm: 4,
    rotationDeg: 15,
  });
  doc = addEntity(doc, {
    id: "e-dim",
    type: "dimension",
    layerId,
    from: { x: 0, y: 0 },
    to: { x: 40, y: 0 },
    offset: 10,
    shownText: "40",
  });
  return doc;
}

describe("DXF export + import", () => {
  it("round-trips lines, circles, arcs, polylines, splines, text, and dimensions", () => {
    const src = sampleDoc();
    const dxf = documentToDxf(src);
    expect(dxf).toMatch(/SPLINE/);
    expect(dxf).toMatch(/TEXT/);
    expect(dxf).toContain("Hello DXF");
    const { document, skipped } = importDxf(dxf, { name: "round-trip.dxf" });
    expect(skipped).toEqual([]);
    expect(byType(document, "line")).toHaveLength(1);
    expect(byType(document, "circle")[0]?.radius).toBeCloseTo(8, 6);
    expect(byType(document, "arc")[0]?.radius).toBeCloseTo(6, 6);
    const poly = byType(document, "polyline")[0]!;
    expect(poly.closed).toBe(true);
    expect(poly.vertices).toHaveLength(4);
    expect(poly.vertices[2]?.bulge).toBeCloseTo(0.2, 6);
    const spline = byType(document, "spline")[0]!;
    expect(spline.controlPoints).toHaveLength(3);
    expect(spline.controlPoints[1]?.y).toBeCloseTo(12, 6);
    const text = byType(document, "text")[0]!;
    expect(text.content).toBe("Hello DXF");
    expect(text.heightMm).toBeCloseTo(4, 6);
    expect(text.rotationDeg).toBeCloseTo(15, 6);
    const dim = byType(document, "dimension")[0]!;
    expect(dim.from.x).toBeCloseTo(0, 6);
    expect(dim.to.x).toBeCloseTo(40, 6);
    expect(dim.shownText).toBe("40");
    expect(document.layers.some((l) => l.name === "OUTLINE")).toBe(true);
    expect(byType(document, "line")[0]?.lineStyle).toBe("dashed");
  });

  it("writes and round-trips dimension tolerances in group-1 text", () => {
    let doc = createDefaultDocument("tol-dxf");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "sym",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 25, y: 0 },
      offset: 10,
      shownText: "25",
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    doc = addEntity(doc, {
      id: "dev",
      type: "dimension",
      layerId,
      from: { x: 0, y: 5 },
      to: { x: 25, y: 5 },
      offset: 10,
      shownText: "25",
      tolerance: { kind: "deviation", upper: 0.2, lower: -0.1 },
    });
    doc = addEntity(doc, {
      id: "lim",
      type: "dimension",
      layerId,
      from: { x: 0, y: 10 },
      to: { x: 25, y: 10 },
      offset: 10,
      tolerance: { kind: "limits", upper: 25.2, lower: 24.9 },
    });
    doc = addEntity(doc, {
      id: "fit",
      type: "dimension",
      layerId,
      from: { x: 0, y: 15 },
      to: { x: 25, y: 15 },
      offset: 10,
      tolerance: { kind: "fit", designation: "H7/g6" },
    });
    const dxf = documentToDxf(doc);
    expect(dxf).toContain("25%%p0.1");
    expect(dxf).toContain("\\S+0.2^-0.1;");
    expect(dxf).toContain("\\S25.2^24.9;");
    expect(dxf).toContain("H7/g6");

    const { document, skipped } = importDxf(dxf, { name: "tol-dxf.dxf" });
    expect(skipped).toEqual([]);
    const dims = byType(document, "dimension");
    const byTol = (kind: string) => dims.find((d) => d.tolerance?.kind === kind);
    expect(byTol("symmetric")).toMatchObject({
      shownText: "25",
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    expect(byTol("deviation")).toMatchObject({
      shownText: "25",
      tolerance: { kind: "deviation", upper: 0.2, lower: -0.1 },
    });
    expect(byTol("limits")?.tolerance).toEqual({
      kind: "limits",
      upper: 25.2,
      lower: 24.9,
    });
    expect(byTol("fit")?.tolerance).toEqual({
      kind: "fit",
      designation: "H7/g6",
    });
  });

  it("maps a recognisable ± override on import and leaves other text alone", () => {
    const { document } = importDxf(
      [
        "0",
        "SECTION",
        "2",
        "ENTITIES",
        "0",
        "DIMENSION",
        "8",
        "0",
        "10",
        "0",
        "20",
        "10",
        "13",
        "0",
        "23",
        "0",
        "14",
        "40",
        "24",
        "0",
        "70",
        "1",
        "1",
        "40%%p0.05",
        "0",
        "ENDSEC",
        "0",
        "EOF",
      ].join("\n"),
    );
    const dim = byType(document, "dimension")[0]!;
    expect(dim.shownText).toBe("40");
    expect(dim.tolerance).toEqual({ kind: "symmetric", value: 0.05 });
  });

  it("imports a sample ASCII DXF from another program and reports skipped types", () => {
    const raw = otherCadSample;
    const { document, skipped, notes } = importDxf(raw, {
      name: "other-cad-sample.dxf",
    });
    expect(document.name).toBe("other-cad-sample");
    expect(byType(document, "line").length).toBeGreaterThanOrEqual(2);
    expect(byType(document, "circle").length).toBeGreaterThanOrEqual(2);
    expect(byType(document, "arc")).toHaveLength(1);
    expect(byType(document, "polyline").length).toBeGreaterThanOrEqual(2);
    expect(byType(document, "spline")).toHaveLength(1);
    const texts = byType(document, "text").map((t) => t.content);
    expect(texts.some((t) => t.includes("Sample from another CAD"))).toBe(true);
    expect(texts.some((t) => t.includes("Notes block"))).toBe(true);
    expect(byType(document, "dimension")).toHaveLength(1);
    const outline = document.layers.find((l) => l.name === "OUTLINE");
    expect(outline).toBeTruthy();
    expect(outline?.color.toLowerCase()).toBe("#ff0000");
    const dashed = byType(document, "line").find(
      (l) => Math.abs(l.start.x - 10) < 1e-6,
    );
    expect(dashed?.lineStyle).toBe("dashed");
    const types = skipped.map((s) => s.type).sort();
    expect(types).toContain("HATCH");
    expect(types).toContain("POINT");
    expect(notes.length).toBeGreaterThanOrEqual(0);
    const pin = byType(document, "circle").find(
      (c) => Math.abs(c.center.x - 160) < 1e-6,
    );
    expect(pin?.radius).toBeCloseTo(2.5, 6);
  });

  it("round-trips a feature control frame and datum tag via TOLERANCE", () => {
    let doc = createDefaultDocument("gdt-dxf");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "fcf",
      type: "gdtFrame",
      layerId,
      origin: { x: 15, y: 25 },
      characteristic: "perpendicularity",
      value: 0.05,
      diameter: true,
      materialCondition: "mmc",
      primary: { letter: "A" },
      secondary: { letter: "B" },
      rotationDeg: 0,
    });
    doc = addEntity(doc, {
      id: "dat",
      type: "datumTag",
      layerId,
      origin: { x: 40, y: 10 },
      letter: "A",
    });
    const dxf = documentToDxf(doc);
    expect(dxf).toMatch(/TOLERANCE/);
    expect(dxf).toContain("FCF|perpendicularity|");
    expect(dxf).toContain("DATUM|A|");
    expect(dxf).toContain("GDT-FALLBACK");
    const { document, skipped } = importDxf(dxf, { name: "gdt.dxf" });
    expect(skipped).toEqual([]);
    const fcf = byType(document, "gdtFrame")[0]!;
    expect(fcf.characteristic).toBe("perpendicularity");
    expect(fcf.value).toBeCloseTo(0.05);
    expect(fcf.diameter).toBe(true);
    expect(fcf.materialCondition).toBe("mmc");
    expect(fcf.primary?.letter).toBe("A");
    expect(fcf.secondary?.letter).toBe("B");
    expect(fcf.origin.x).toBeCloseTo(15, 6);
    const tag = byType(document, "datumTag")[0]!;
    expect(tag.letter).toBe("A");
    expect(tag.origin.x).toBeCloseTo(40, 6);
    expect(ents(document).map((e) => e.type).sort()).toEqual(["datumTag", "gdtFrame"]);
  });

  it("rejects binary DXF", () => {
    const raw = "AutoCAD Binary DXF\r\n\u001a\u0000";
    expect(() => importDxf(raw)).toThrow(/Binary DXF/i);
    expect(() => openDocumentText(raw, "x.dxf")).toThrow(/Binary DXF/i);
  });
});

describe("openDocumentText", () => {
  it("opens JSON by filename and DXF by content", () => {
    const jsonDoc = createDefaultDocument("json-open");
    const json = JSON.stringify(jsonDoc);
    const openedJson = openDocumentText(json, "part.json");
    expect(openedJson.format).toBe("json");
    expect(openedJson.document.name).toBe("json-open");

    const dxf = documentToDxf(sampleDoc());
    const openedDxf = openDocumentText(dxf, "part.dxf");
    expect(openedDxf.format).toBe("dxf");
    expect(byType(openedDxf.document, "spline").length).toBe(1);
  });
});
