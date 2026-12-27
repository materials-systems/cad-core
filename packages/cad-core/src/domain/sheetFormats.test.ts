import { describe, expect, it } from "vitest";
import { SHEET_SIZE_MM } from "./types";
import {
  ANSI_FORMATS,
  ISO_A_FORMATS,
  formatSpec,
  innerDrawingArea,
  normalizeProjectionAngle,
  normalizeSheetSize,
  outerBorderRect,
  zoneFieldCounts,
  zoneLetterIds,
  zoneNumberIds,
} from "./sheetFormats";

describe("sheet formats", () => {
  it("ISO A-series portrait millimetre sizes", () => {
    expect(SHEET_SIZE_MM.A4).toEqual({ width: 210, height: 297 });
    expect(SHEET_SIZE_MM.A3).toEqual({ width: 297, height: 420 });
    expect(SHEET_SIZE_MM.A2).toEqual({ width: 420, height: 594 });
    expect(SHEET_SIZE_MM.A1).toEqual({ width: 594, height: 841 });
    expect(SHEET_SIZE_MM.A0).toEqual({ width: 841, height: 1189 });
    expect(ISO_A_FORMATS).toEqual(["A4", "A3", "A2", "A1", "A0"]);
  });

  it("ANSI Y14.1 sizes in millimetres (25.4 mm/in)", () => {
    expect(SHEET_SIZE_MM.ANSI_A).toEqual({ width: 215.9, height: 279.4 });
    expect(SHEET_SIZE_MM.ANSI_B).toEqual({ width: 279.4, height: 431.8 });
    expect(SHEET_SIZE_MM.ANSI_C).toEqual({ width: 431.8, height: 558.8 });
    expect(SHEET_SIZE_MM.ANSI_D).toEqual({ width: 558.8, height: 863.6 });
    expect(SHEET_SIZE_MM.ANSI_A).toEqual(SHEET_SIZE_MM.Letter);
    expect(ANSI_FORMATS).toEqual(["ANSI_A", "ANSI_B", "ANSI_C", "ANSI_D"]);
  });

  it("swaps width/height for landscape via formatSpec + inner area", () => {
    const a3p = innerDrawingArea("A3", "portrait");
    const a3l = innerDrawingArea("A3", "landscape");
    expect(a3p).toEqual({ x: 20, y: 10, w: 267, h: 400 });
    expect(a3l).toEqual({ x: 20, y: 10, w: 390, h: 277 });
  });

  it("A0 portrait drawing area uses ISO 5457 20/10 mm margins", () => {
    const area = innerDrawingArea("A0", "portrait");
    expect(area).toEqual({ x: 20, y: 10, w: 811, h: 1169 });
  });

  it("ANSI inner margins are 12.7 mm (0.5 in) on every edge", () => {
    const spec = formatSpec("ANSI_B");
    expect(spec.family).toBe("ansi");
    expect(spec.innerMargins).toEqual({
      left: 12.7,
      right: 12.7,
      top: 12.7,
      bottom: 12.7,
    });
    const area = innerDrawingArea("ANSI_B", "landscape");
    expect(area.x).toBeCloseTo(12.7);
    expect(area.y).toBeCloseTo(12.7);
  });

  it("outer border is 5 mm inset from the sheet edge", () => {
    const outer = outerBorderRect("A4", "portrait");
    expect(outer).toEqual({ x: 5, y: 5, w: 200, h: 287 });
  });

  it("zone markers are A–H / 1–8 (capped)", () => {
    const a0 = zoneFieldCounts(841, 1189);
    expect(a0.numbers).toBeLessThanOrEqual(8);
    expect(a0.letters).toBeLessThanOrEqual(8);
    expect(zoneLetterIds(8)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
    expect(zoneNumberIds(8)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(zoneLetterIds(8)).not.toContain("I");
    expect(zoneLetterIds(8)).not.toContain("O");
  });

  it("normalizes aliases and unknown sizes", () => {
    expect(normalizeSheetSize("A")).toBe("ANSI_A");
    expect(normalizeSheetSize("ANSI_D")).toBe("ANSI_D");
    expect(normalizeSheetSize("A0")).toBe("A0");
    expect(normalizeSheetSize("nope")).toBe("A4");
    expect(normalizeProjectionAngle("first")).toBe("first");
    expect(normalizeProjectionAngle(undefined)).toBe("third");
  });
});
