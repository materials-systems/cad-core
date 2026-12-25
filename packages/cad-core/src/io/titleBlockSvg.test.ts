import { describe, expect, it } from "vitest";
import { createDefaultDocument } from "../domain/document";
import { migrateDocument } from "../domain/migrate";
import type { CadDocument, SheetSettings, TitleBlock } from "../domain/types";
import expectedDin6771 from "./fixtures/din6771-title-block.svg?raw";
import { documentToSvg } from "./svg";
import { titleBlockToSvg } from "./titleBlockSvg";

const DIN_FIELDS: TitleBlock = {
  zulAbw: "ISO 2768-m",
  surface: "N8",
  scale: "1:1",
  bearb: "A. Drafter",
  bearbDate: "2020-01-02",
  gepr: "B. Checker",
  geprDate: "2020-01-03",
  norm: "C. Std",
  normDate: "2020-01-04",
  title: "Bracket",
  drawingNo: "DRW-100",
  replaces: "DRW-99",
  replacedBy: "",
  company: "Example GmbH",
  sheet: "1 / 1",
  material: "N8",
  drawnBy: "A. Drafter",
  date: "2020-01-02",
  revision: "A",
  legalOwner: "",
  identificationNumber: "",
  revisionIndex: "",
  dateOfIssue: "",
  sheetNumber: "",
  pageCount: "",
  language: "",
  supplementaryTitle: "",
  responsibleDepartment: "",
  technicalReference: "",
  documentType: "",
  approvalPerson: "",
  creator: "",
  classification: "",
  documentStatus: "",
};

function dinSheet(extra?: Partial<SheetSettings>): SheetSettings {
  return {
    mode: "document",
    size: "A4",
    orientation: "portrait",
    showTitleBlock: true,
    titleBlock: DIN_FIELDS,
    titleBlockStyle: "din6771",
    sheetFrame: "none",
    ...extra,
  };
}

describe("title-block SVG", () => {
  it("keeps DIN 6771 output byte-identical for existing documents", () => {
    const svg = titleBlockToSvg(dinSheet());
    expect(svg).toBe(expectedDin6771);

    const legacy = {
      mode: "document" as const,
      size: "A4" as const,
      orientation: "portrait" as const,
      showTitleBlock: true,
      titleBlock: {
        zulAbw: "ISO 2768-m",
        surface: "N8",
        scale: "1:1",
        bearb: "A. Drafter",
        bearbDate: "2020-01-02",
        gepr: "B. Checker",
        geprDate: "2020-01-03",
        norm: "C. Std",
        normDate: "2020-01-04",
        title: "Bracket",
        drawingNo: "DRW-100",
        replaces: "DRW-99",
        replacedBy: "",
        company: "Example GmbH",
        sheet: "1 / 1",
        material: "N8",
        drawnBy: "A. Drafter",
        date: "2020-01-02",
        revision: "A",
      },
    };
    const doc = migrateDocument({
      ...createDefaultDocument("Bracket"),
      sheet: legacy,
    } as unknown as CadDocument);
    expect(titleBlockToSvg(doc.sheet!)).toBe(expectedDin6771);
    expect(documentToSvg(doc)).toContain(expectedDin6771.trim());
  });

  it("renders ISO 7200 cells when that style is selected", () => {
    const svg = titleBlockToSvg(
      dinSheet({
        titleBlockStyle: "iso7200",
        titleBlock: {
          ...DIN_FIELDS,
          legalOwner: "Example GmbH",
          identificationNumber: "DRW-100",
          title: "Bracket",
        },
      }),
    );
    expect(svg).toContain("title-block-iso7200");
    expect(svg).toContain("legal owner");
    expect(svg).toContain("Example GmbH");
    expect(svg).toContain("supplementary title");
    expect(svg).not.toContain("Zeichnungsnummer");
  });
});
