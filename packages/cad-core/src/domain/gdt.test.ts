import { describe, expect, it } from "vitest";
import { addEntity, createDefaultDocument } from "./document";
import {
  DATUM_LETTER_RE,
  GDT_CHARACTERISTICS,
  GDT_HEIGHT_MM,
  datumTagIssues,
  datumTagLayout,
  defaultDatumTag,
  definedDatumLetters,
  formatGdtDxfText,
  formatGdtNumber,
  gdtFrameIssues,
  gdtFrameLayout,
  isGdtCharacteristic,
  parseGdtDxfText,
  undefinedDatumRefs,
} from "./gdt";
import { migrateDocument } from "./migrate";
import type { CadDocument, GdtFrameEntity } from "./types";

function frame(over: Partial<GdtFrameEntity> = {}): GdtFrameEntity {
  return {
    id: "f1",
    layerId: "L",
    type: "gdtFrame",
    origin: { x: 10, y: 20 },
    characteristic: "position",
    value: 0.1,
    ...over,
  };
}

describe("GD&T model", () => {
  it("lists every ISO 1101 / ASME Y14.5 characteristic used in this slice", () => {
    expect(GDT_CHARACTERISTICS).toEqual([
      "straightness",
      "flatness",
      "circularity",
      "cylindricity",
      "profileOfLine",
      "profileOfSurface",
      "angularity",
      "parallelism",
      "perpendicularity",
      "position",
      "concentricity",
      "symmetry",
      "circularRunout",
      "totalRunout",
    ]);
    for (const c of GDT_CHARACTERISTICS) {
      expect(isGdtCharacteristic(c)).toBe(true);
    }
    expect(isGdtCharacteristic("roundness")).toBe(false);
  });

  it("accepts 1–2 letter datum tags", () => {
    expect(DATUM_LETTER_RE.test("A")).toBe(true);
    expect(DATUM_LETTER_RE.test("AA")).toBe(true);
    expect(DATUM_LETTER_RE.test("")).toBe(false);
    expect(DATUM_LETTER_RE.test("1")).toBe(false);
    expect(DATUM_LETTER_RE.test("ABC")).toBe(false);
  });

  it("flags non-positive and non-finite tolerance values", () => {
    expect(gdtFrameIssues(frame({ value: 0 })).some((i) => i.code === "non-positive-value")).toBe(
      true,
    );
    expect(gdtFrameIssues(frame({ value: -0.2 })).some((i) => i.code === "non-positive-value")).toBe(
      true,
    );
    expect(gdtFrameIssues(frame({ value: Number.NaN })).some((i) => i.code === "not-finite")).toBe(
      true,
    );
    expect(gdtFrameIssues(frame({ value: 0.05 }))).toEqual([]);
  });

  it("flags unknown characteristics, bad letters, and datum order", () => {
    expect(
      gdtFrameIssues(frame({ characteristic: "nope" as GdtFrameEntity["characteristic"] })).some(
        (i) => i.code === "unknown-characteristic",
      ),
    ).toBe(true);
    expect(
      gdtFrameIssues(frame({ primary: { letter: "!!" } })).some(
        (i) => i.code === "invalid-datum-letter",
      ),
    ).toBe(true);
    expect(
      gdtFrameIssues(frame({ secondary: { letter: "B" } })).some((i) => i.code === "datum-order"),
    ).toBe(true);
    expect(datumTagIssues({ letter: "a1" }).some((i) => i.code === "invalid-datum-letter")).toBe(
      true,
    );
    expect(datumTagIssues({ letter: "A" })).toEqual([]);
  });

  it("only reports undefined datum refs when the drawing has datum tags", () => {
    const f = frame({ primary: { letter: "A" }, secondary: { letter: "B" } });
    expect(undefinedDatumRefs(f, new Set())).toEqual([]);
    const issues = undefinedDatumRefs(f, new Set(["A"]));
    expect(issues.some((i) => i.field === "secondary" && i.code === "undefined-datum")).toBe(
      true,
    );
    expect(issues.some((i) => i.field === "primary")).toBe(false);
    expect(definedDatumLetters([{ type: "datumTag", letter: "a" }]).has("A")).toBe(true);
  });
});

describe("GD&T layout", () => {
  it("builds compartmentalized frame geometry with a square first cell", () => {
    const layout = gdtFrameLayout(
      frame({
        diameter: true,
        materialCondition: "mmc",
        primary: { letter: "A" },
        secondary: { letter: "B" },
        heightMm: 8,
      }),
    );
    expect(layout.segs.length).toBeGreaterThan(4);
    expect(layout.symbols).toHaveLength(1);
    expect(layout.glyphs.some((g) => g.text === "Ø")).toBe(true);
    expect(layout.glyphs.some((g) => g.text === "0.1")).toBe(true);
    expect(layout.glyphs.some((g) => g.text === "A")).toBe(true);
    expect(layout.glyphs.some((g) => g.text === "B")).toBe(true);
    const spanX = layout.bounds.maxX - layout.bounds.minX;
    const spanY = layout.bounds.maxY - layout.bounds.minY;
    expect(spanX).toBeGreaterThan(8);
    expect(spanY).toBeCloseTo(8, 5);
  });

  it("draws a datum triangle plus letter box", () => {
    const layout = datumTagLayout(defaultDatumTag({ x: 0, y: 0 }, "L", "d1", "C"));
    expect(layout.polys.some((p) => p.filled && p.points.length === 3)).toBe(true);
    expect(layout.glyphs[0]?.text).toBe("C");
    expect(layout.bounds.maxX).toBeGreaterThan(GDT_HEIGHT_MM);
  });
});

describe("GD&T DXF payload", () => {
  it("round-trips a feature control frame through the group-1 string", () => {
    const e = frame({
      characteristic: "perpendicularity",
      value: 0.05,
      diameter: true,
      materialCondition: "lmc",
      primary: { letter: "A", materialCondition: "mmc" },
      secondary: { letter: "B" },
      tertiary: { letter: "C" },
      heightMm: 7,
    });
    const text = formatGdtDxfText(e);
    expect(text.startsWith("FCF|")).toBe(true);
    const parsed = parseGdtDxfText(text);
    expect(parsed?.kind).toBe("gdtFrame");
    expect(parsed?.characteristic).toBe("perpendicularity");
    expect(parsed?.value).toBeCloseTo(0.05);
    expect(parsed?.diameter).toBe(true);
    expect(parsed?.materialCondition).toBe("lmc");
    expect(parsed?.primary).toEqual({ letter: "A", materialCondition: "mmc" });
    expect(parsed?.secondary).toEqual({ letter: "B" });
    expect(parsed?.tertiary).toEqual({ letter: "C" });
  });

  it("round-trips a datum tag payload", () => {
    const parsed = parseGdtDxfText(formatGdtDxfText(defaultDatumTag({ x: 1, y: 2 }, "L", "d", "AA")));
    expect(parsed?.kind).toBe("datumTag");
    expect(parsed?.letter).toBe("AA");
  });

  it("reads a simplified AutoCAD {\\Fgdt;} string", () => {
    const parsed = parseGdtDxfText("{\\Fgdt;j}%%v{\\Fgdt;n}0.1{\\Fgdt;m}%%vA%%vB");
    expect(parsed?.kind).toBe("gdtFrame");
    expect(parsed?.characteristic).toBe("position");
    expect(parsed?.diameter).toBe(true);
    expect(parsed?.materialCondition).toBe("mmc");
    expect(parsed?.primary?.letter).toBe("A");
    expect(parsed?.secondary?.letter).toBe("B");
  });
});

describe("back-compat", () => {
  it("leaves a document without GD&T entities unchanged after migrate", () => {
    const raw = createDefaultDocument("legacy");
    const layerId = raw.layers[0]!.id;
    const withLine: CadDocument = addEntity(raw, {
      id: "ln",
      type: "line",
      layerId,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
    });
    const migrated = migrateDocument(withLine);
    expect(migrated.entities["ln"]).toEqual(withLine.entities["ln"]);
    expect(Object.values(migrated.entities).some((e) => e.type === "gdtFrame")).toBe(
      false,
    );
  });

  it("formats trailing zeros off tolerance values", () => {
    expect(formatGdtNumber(0.1)).toBe("0.1");
    expect(formatGdtNumber(1)).toBe("1");
  });
});
