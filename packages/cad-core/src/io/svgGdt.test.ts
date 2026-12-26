import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "../domain/document";
import { documentToSvg } from "./svg";

describe("SVG GD&T frames", () => {
  it("draws compartment lines and a characteristic path for a feature control frame", () => {
    let doc = createDefaultDocument("gdt-svg");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "fcf",
      type: "gdtFrame",
      layerId,
      origin: { x: 10, y: 20 },
      characteristic: "position",
      value: 0.1,
      diameter: true,
      materialCondition: "mmc",
      primary: { letter: "A" },
    });
    const svg = documentToSvg(doc);
    expect(svg).toContain("<line");
    expect(svg).toContain("<path");
    expect(svg).toContain(">Ø</text>");
    expect(svg).toContain(">0.1</text>");
    expect(svg).toContain(">A</text>");
    expect(svg).toContain(">M</text>");
  });

  it("draws a filled triangle and letter for a datum tag", () => {
    let doc = createDefaultDocument("datum-svg");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "dA",
      type: "datumTag",
      layerId,
      origin: { x: 0, y: 0 },
      letter: "B",
    });
    const svg = documentToSvg(doc);
    expect(svg).toMatch(/<path d="M[\d.]+ [-\d.]+ L[\d.]+ [-\d.]+ L[\d.]+ [-\d.]+ Z"/);
    expect(svg).toContain(">B</text>");
  });
});
