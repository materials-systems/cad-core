import { describe, expect, it } from "vitest";
import {
  ISO7200_FIELDS,
  ISO7200_H_MM,
  ISO7200_W_MM,
  iso7200FieldLayout,
  normalizeTitleBlock,
  normalizeTitleBlockStyle,
  requiredTitleBlockFields,
  titleBlockFieldsForStyle,
} from "./titleBlock";

function cellsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const xOver = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const yOver = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return xOver > 1e-6 && yOver > 1e-6;
}

describe("title-block styles", () => {
  it("defaults unknown styles to din6771", () => {
    expect(normalizeTitleBlockStyle(undefined)).toBe("din6771");
    expect(normalizeTitleBlockStyle("din6771")).toBe("din6771");
    expect(normalizeTitleBlockStyle("iso7200")).toBe("iso7200");
  });

  it("keeps DIN 6771 required fields and lists ISO 7200 identifying/descriptive/admin fields", () => {
    const din = titleBlockFieldsForStyle("din6771");
    expect(din.some((f) => f.key === "drawingNo" && f.required)).toBe(true);
    expect(din.some((f) => f.key === "zulAbw")).toBe(true);
    expect(din.some((f) => f.key === "legalOwner")).toBe(false);

    const iso = titleBlockFieldsForStyle("iso7200");
    const groups = new Set(iso.map((f) => f.group));
    expect(groups.has("identifying")).toBe(true);
    expect(groups.has("descriptive")).toBe(true);
    expect(groups.has("administrative")).toBe(true);
    const required = requiredTitleBlockFields("iso7200").map((f) => f.key);
    expect(required).toEqual(
      expect.arrayContaining([
        "legalOwner",
        "identificationNumber",
        "dateOfIssue",
        "sheetNumber",
        "title",
        "documentType",
        "approvalPerson",
        "creator",
      ]),
    );
    expect(required).not.toContain("zulAbw");
    expect(ISO7200_FIELDS).toHaveLength(iso.length);
  });

  it("ISO 7200 layout is 180 mm wide with non-overlapping cells for every field", () => {
    const layout = iso7200FieldLayout();
    expect(layout.width).toBe(ISO7200_W_MM);
    expect(layout.width).toBe(180);
    expect(layout.height).toBe(ISO7200_H_MM);
    const keys = layout.cells.map((c) => c.key);
    for (const need of [
      "legalOwner",
      "identificationNumber",
      "revisionIndex",
      "dateOfIssue",
      "sheetNumber",
      "title",
      "supplementaryTitle",
      "responsibleDepartment",
      "technicalReference",
      "documentType",
      "approvalPerson",
      "creator",
      "classification",
      "documentStatus",
      "pageCount",
      "language",
    ] as const) {
      expect(keys).toContain(need);
    }
    for (const cell of layout.cells) {
      expect(cell.x).toBeGreaterThanOrEqual(0);
      expect(cell.y).toBeGreaterThanOrEqual(0);
      expect(cell.x + cell.w).toBeLessThanOrEqual(layout.width + 1e-9);
      expect(cell.y + cell.h).toBeLessThanOrEqual(layout.height + 1e-9);
    }
    for (let i = 0; i < layout.cells.length; i++) {
      for (let j = i + 1; j < layout.cells.length; j++) {
        expect(
          cellsOverlap(layout.cells[i]!, layout.cells[j]!),
          `${layout.cells[i]!.key} overlaps ${layout.cells[j]!.key}`,
        ).toBe(false);
      }
    }
  });

  it("fills ISO 7200 aliases from DIN fields without changing DIN values", () => {
    const n = normalizeTitleBlock({
      title: "Bracket",
      drawingNo: "DRW-100",
      company: "Example GmbH",
      revision: "B",
      date: "2020-01-02",
      bearb: "A. Drafter",
      gepr: "B. Checker",
      sheet: "1 / 2",
    });
    expect(n.drawingNo).toBe("DRW-100");
    expect(n.company).toBe("Example GmbH");
    expect(n.revision).toBe("B");
    expect(n.bearb).toBe("A. Drafter");
    expect(n.gepr).toBe("B. Checker");
    expect(n.identificationNumber).toBe("DRW-100");
    expect(n.legalOwner).toBe("Example GmbH");
    expect(n.revisionIndex).toBe("B");
    expect(n.dateOfIssue).toBe("2020-01-02");
    expect(n.creator).toBe("A. Drafter");
    expect(n.approvalPerson).toBe("B. Checker");
    expect(n.sheetNumber).toBe("1 / 2");
  });
});
