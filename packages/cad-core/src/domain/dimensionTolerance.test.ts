import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "./document";
import {
  dimensionLabelPieces,
  FIT_DESIGNATION_RE,
  formatDimensionDxfText,
  formatSignedDeviation,
  formatTolerancePlain,
  isValidTolerance,
  normalizeDimensionTolerance,
  parseToleranceFromDimensionText,
  readDimensionTolerance,
  toleranceIssues,
} from "./dimensionTolerance";
import type { DimensionEntity, DimensionTolerance } from "./types";
import { documentToJson, parseDocumentJson } from "../io/json";

describe("dimension tolerance model", () => {
  it("treats omitted and none as absent so legacy documents stay unchanged", () => {
    expect(normalizeDimensionTolerance(undefined)).toBeUndefined();
    expect(normalizeDimensionTolerance({ kind: "none" })).toBeUndefined();
    expect(normalizeDimensionTolerance(null)).toBeUndefined();
  });

  it("reads each variant", () => {
    expect(readDimensionTolerance({ kind: "symmetric", value: 0.1 })).toEqual({
      kind: "symmetric",
      value: 0.1,
    });
    expect(
      readDimensionTolerance({ kind: "deviation", upper: 0.2, lower: -0.1 }),
    ).toEqual({ kind: "deviation", upper: 0.2, lower: -0.1 });
    expect(
      readDimensionTolerance({ kind: "limits", upper: 25.2, lower: 24.9 }),
    ).toEqual({ kind: "limits", upper: 25.2, lower: 24.9 });
    expect(
      readDimensionTolerance({
        kind: "fit",
        designation: "H7/g6",
        upper: 0.021,
        lower: -0.013,
      }),
    ).toEqual({
      kind: "fit",
      designation: "H7/g6",
      upper: 0.021,
      lower: -0.013,
    });
  });

  it("rejects non-finite numbers, inverted bounds, and bad fit labels", () => {
    expect(
      isValidTolerance({ kind: "symmetric", value: Number.NaN }),
    ).toBe(false);
    expect(
      isValidTolerance({ kind: "symmetric", value: Number.POSITIVE_INFINITY }),
    ).toBe(false);
    expect(isValidTolerance({ kind: "symmetric", value: -0.1 })).toBe(false);
    expect(isValidTolerance({ kind: "symmetric", value: 0.1 })).toBe(true);

    expect(
      isValidTolerance({ kind: "deviation", upper: 0.1, lower: 0.2 }),
    ).toBe(false);
    expect(
      toleranceIssues({ kind: "deviation", upper: 0.1, lower: 0.2 })[0]?.code,
    ).toBe("upper-below-lower");
    expect(
      isValidTolerance({ kind: "deviation", upper: 0.2, lower: -0.1 }),
    ).toBe(true);
    expect(
      isValidTolerance({ kind: "deviation", upper: -0.04, lower: -0.065 }),
    ).toBe(true);

    expect(
      isValidTolerance({ kind: "limits", upper: 24.9, lower: 25.2 }),
    ).toBe(false);
    expect(
      isValidTolerance({ kind: "limits", upper: 25.2, lower: 24.9 }),
    ).toBe(true);

    expect(isValidTolerance({ kind: "fit", designation: "H7" })).toBe(true);
    expect(isValidTolerance({ kind: "fit", designation: "g6" })).toBe(true);
    expect(isValidTolerance({ kind: "fit", designation: "H7/g6" })).toBe(true);
    expect(isValidTolerance({ kind: "fit", designation: "H" })).toBe(false);
    expect(isValidTolerance({ kind: "fit", designation: "hello" })).toBe(false);
    expect(
      isValidTolerance({
        kind: "fit",
        designation: "H7",
        upper: 0.01,
        lower: 0.02,
      }),
    ).toBe(false);
  });

  it("matches the documented fit designation pattern", () => {
    expect(FIT_DESIGNATION_RE.test("H7")).toBe(true);
    expect(FIT_DESIGNATION_RE.test("js6")).toBe(true);
    expect(FIT_DESIGNATION_RE.test("H7/g6")).toBe(true);
    expect(FIT_DESIGNATION_RE.test("H7/g")).toBe(false);
    expect(FIT_DESIGNATION_RE.test("7H")).toBe(false);
  });
});

describe("dimension tolerance text formatting", () => {
  it("formats each variant", () => {
    expect(
      formatTolerancePlain({ kind: "symmetric", value: 0.1 }, { nominal: "25" }),
    ).toBe("25 ±0.1");
    expect(
      formatTolerancePlain(
        { kind: "deviation", upper: 0.2, lower: -0.1 },
        { nominal: "25" },
      ),
    ).toBe("25 +0.2/−0.1");
    expect(
      formatTolerancePlain({ kind: "limits", upper: 25.2, lower: 24.9 }),
    ).toBe("25.2 / 24.9");
    expect(
      formatTolerancePlain({ kind: "fit", designation: "H7" }, { nominal: "25" }),
    ).toBe("25 H7");
    expect(
      formatTolerancePlain(
        { kind: "fit", designation: "H7/g6", upper: 0.021, lower: -0.013 },
        { nominal: "25" },
      ),
    ).toBe("25 H7/g6 [+0.021/−0.013]");
  });

  it("uses stacked pieces for deviations, limits, and fit numbers", () => {
    expect(dimensionLabelPieces("25.00 mm", undefined)).toEqual({
      line: "25.00 mm",
    });
    expect(dimensionLabelPieces("25", { kind: "symmetric", value: 0.1 })).toEqual(
      { line: "25 ±0.1" },
    );
    expect(
      dimensionLabelPieces("25", { kind: "deviation", upper: 0.2, lower: -0.1 }),
    ).toMatchObject({
      line: "25 +0.2/−0.1",
      stack: { prefix: "25 ", upper: "+0.2", lower: "−0.1", suffix: "" },
    });
    expect(
      dimensionLabelPieces("25", { kind: "limits", upper: 25.2, lower: 24.9 }),
    ).toMatchObject({
      stack: { prefix: "", upper: "25.2", lower: "24.9", suffix: "" },
    });
    expect(
      dimensionLabelPieces("25", {
        kind: "fit",
        designation: "H7",
        upper: 0.021,
        lower: 0,
      }),
    ).toMatchObject({
      stack: {
        prefix: "25 H7 [",
        upper: "+0.021",
        lower: "0",
        suffix: "]",
      },
    });
  });

  it("formats DXF group-1 text with %%p and \\S stacking", () => {
    expect(formatDimensionDxfText("40", undefined)).toBe("40");
    expect(formatDimensionDxfText(undefined, undefined)).toBe("");
    expect(
      formatDimensionDxfText(undefined, { kind: "symmetric", value: 0.1 }),
    ).toBe("<>%%p0.1");
    expect(
      formatDimensionDxfText("25", { kind: "symmetric", value: 0.1 }),
    ).toBe("25%%p0.1");
    expect(
      formatDimensionDxfText("25", {
        kind: "deviation",
        upper: 0.2,
        lower: -0.1,
      }),
    ).toBe("25\\S+0.2^-0.1;");
    expect(
      formatDimensionDxfText(undefined, {
        kind: "limits",
        upper: 25.2,
        lower: 24.9,
      }),
    ).toBe("\\S25.2^24.9;");
    expect(
      formatDimensionDxfText(undefined, { kind: "fit", designation: "H7" }),
    ).toBe("<> H7");
    expect(
      formatDimensionDxfText("25", {
        kind: "fit",
        designation: "g6",
        upper: -0.004,
        lower: -0.012,
      }),
    ).toBe("25 g6 [-0.004/-0.012]");
  });

  it("uses ASCII hyphen for DXF signed figures", () => {
    expect(formatSignedDeviation(-0.1, true)).toBe("-0.1");
    expect(formatSignedDeviation(-0.1, false)).toBe("−0.1");
  });
});

describe("parseToleranceFromDimensionText", () => {
  it("maps ± / %%p to symmetric", () => {
    expect(parseToleranceFromDimensionText("25%%p0.1")).toEqual({
      shownText: "25",
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    expect(parseToleranceFromDimensionText("<>%%p0.1")).toEqual({
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    expect(parseToleranceFromDimensionText("25 ±0.1")).toEqual({
      shownText: "25",
      tolerance: { kind: "symmetric", value: 0.1 },
    });
  });

  it("maps stacked \\S to deviation or limits", () => {
    expect(parseToleranceFromDimensionText("25\\S+0.2^-0.1;")).toEqual({
      shownText: "25",
      tolerance: { kind: "deviation", upper: 0.2, lower: -0.1 },
    });
    expect(parseToleranceFromDimensionText("\\S25.2^24.9;")).toEqual({
      tolerance: { kind: "limits", upper: 25.2, lower: 24.9 },
    });
  });

  it("maps a hole/shaft class, with optional bracket deviations", () => {
    expect(parseToleranceFromDimensionText("25 H7")).toEqual({
      shownText: "25",
      tolerance: { kind: "fit", designation: "H7" },
    });
    expect(parseToleranceFromDimensionText("H7/g6")).toEqual({
      tolerance: { kind: "fit", designation: "H7/g6" },
    });
    expect(
      parseToleranceFromDimensionText("25 H7 [+0.021/-0.000]"),
    ).toEqual({
      shownText: "25",
      tolerance: { kind: "fit", designation: "H7", upper: 0.021, lower: -0 },
    });
  });

  it("leaves unrecognised overrides as shownText", () => {
    expect(parseToleranceFromDimensionText("40")).toEqual({ shownText: "40" });
    expect(parseToleranceFromDimensionText("see note A")).toEqual({
      shownText: "see note A",
    });
    expect(parseToleranceFromDimensionText("<>")).toEqual({});
    expect(parseToleranceFromDimensionText("")).toEqual({});
  });
});

describe("ToleranceTableProvider extension point", () => {
  it("is a type-only hook — no built-in ISO 286 table", async () => {
    const mod = await import("./dimensionTolerance");
    expect("ToleranceTableProvider" in mod).toBe(false);
    expect(mod).not.toHaveProperty("iso286");
    expect(mod).not.toHaveProperty("fundamentalDeviation");
  });
});

describe("document JSON round-trip", () => {
  it("loads a legacy dimension with no tolerance field unchanged", () => {
    const doc = createDefaultDocument("legacy-dim");
    const layerId = doc.layers[0]!.id;
    const withDim = addEntity(doc, {
      id: "d1",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 40, y: 0 },
      offset: 10,
      shownText: "40",
    });
    const parsed = parseDocumentJson(documentToJson(withDim));
    const e = parsed.entities.d1 as DimensionEntity;
    expect(e.shownText).toBe("40");
    expect(e.tolerance).toBeUndefined();
    expect(parsed.version).toBe(withDim.version);
  });

  it("round-trips a structured tolerance without a schema version bump", () => {
    const doc = createDefaultDocument("tol-json");
    const layerId = doc.layers[0]!.id;
    const withDim = addEntity(doc, {
      id: "d1",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 25, y: 0 },
      offset: 10,
      tolerance: { kind: "deviation", upper: 0.2, lower: -0.1 },
    });
    const parsed = parseDocumentJson(documentToJson(withDim));
    expect((parsed.entities.d1 as DimensionEntity).tolerance).toEqual({
      kind: "deviation",
      upper: 0.2,
      lower: -0.1,
    });
  });
});

const _keepKind: DimensionTolerance = { kind: "none" };
void _keepKind;
