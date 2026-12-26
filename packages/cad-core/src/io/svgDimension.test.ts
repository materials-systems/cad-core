import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "../domain/document";
import type { CadDocument, DimensionEntity } from "../domain/types";
import { documentToSvg } from "./svg";

function dimDoc(tolerance: DimensionEntity["tolerance"]): CadDocument {
  let doc = createDefaultDocument("tol-svg");
  const layerId = doc.layers[0]!.id;
  doc = addEntity(doc, {
    id: "d1",
    type: "dimension",
    layerId,
    from: { x: 0, y: 0 },
    to: { x: 25, y: 0 },
    offset: 10,
    shownText: "25",
    ...(tolerance ? { tolerance } : {}),
  });
  return doc;
}

describe("SVG dimension tolerance figures", () => {
  it("draws only the nominal when no tolerance is set (legacy output)", () => {
    const svg = documentToSvg(dimDoc(undefined));
    expect(svg).toContain(">25</text>");
    expect(svg).not.toContain("±");
    expect(svg).not.toContain("<g transform=");
  });

  it("places ± on the same baseline for a symmetric tolerance", () => {
    const svg = documentToSvg(dimDoc({ kind: "symmetric", value: 0.1 }));
    expect(svg).toContain("25 ±0.1");
    expect(svg).toContain('font-size="3"');
  });

  it("stacks smaller deviation figures next to the nominal", () => {
    const svg = documentToSvg(
      dimDoc({ kind: "deviation", upper: 0.2, lower: -0.1 }),
    );
    expect(svg).toContain("+0.2");
    expect(svg).toContain("−0.1");
    expect(svg).toMatch(/font-size="2\.1"/);
    expect(svg).toContain("25 ");
  });

  it("stacks limit sizes without a separate nominal", () => {
    const svg = documentToSvg(
      dimDoc({ kind: "limits", upper: 25.2, lower: 24.9 }),
    );
    expect(svg).toContain(">25.2</text>");
    expect(svg).toContain(">24.9</text>");
  });

  it("shows a fit class and optional bracket deviations", () => {
    const svg = documentToSvg(dimDoc({ kind: "fit", designation: "H7" }));
    expect(svg).toContain("25 H7");
    const withNums = documentToSvg(
      dimDoc({ kind: "fit", designation: "H7", upper: 0.021, lower: 0 }),
    );
    expect(withNums).toContain("H7");
    expect(withNums).toContain("+0.021");
    expect(withNums).toContain("]");
  });
});
