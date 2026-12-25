import { describe, expect, it } from "vitest";
import { createDefaultDocument } from "./document";
import { migrateDocument } from "./migrate";
import type { CadDocument } from "./types";

describe("migrate sheet title-block / frame options", () => {
  it("keeps existing documents on DIN 6771 with no sheet frame", () => {
    const raw = createDefaultDocument("old");
    const { titleBlockStyle: _s, sheetFrame: _f, ...sheetRest } = raw.sheet!;
    const legacy = {
      ...raw,
      sheet: {
        ...sheetRest,
        titleBlock: {
          zulAbw: "m",
          surface: "N8",
          scale: "1:2",
          bearb: "Ada",
          bearbDate: "2019-05-01",
          gepr: "",
          geprDate: "",
          norm: "",
          normDate: "",
          title: "old",
          drawingNo: "DRW-9",
          replaces: "",
          replacedBy: "",
          company: "Acme",
          sheet: "1 / 1",
          material: "N8",
          drawnBy: "Ada",
          date: "2019-05-01",
          revision: "C",
        },
      },
    };
    const migrated = migrateDocument(legacy as unknown as CadDocument);
    expect(migrated.sheet?.titleBlockStyle).toBe("din6771");
    expect(migrated.sheet?.sheetFrame).toBe("none");
    expect(migrated.sheet?.titleBlock.drawingNo).toBe("DRW-9");
    expect(migrated.sheet?.titleBlock.company).toBe("Acme");
    expect(migrated.sheet?.titleBlock.revision).toBe("C");
    expect(migrated.sheet?.titleBlock.bearb).toBe("Ada");
    expect(migrated.sheet?.titleBlock.legalOwner).toBe("Acme");
    expect(migrated.sheet?.titleBlock.identificationNumber).toBe("DRW-9");
  });

  it("preserves an explicit ISO 7200 + ISO 5457 choice", () => {
    const raw = createDefaultDocument("iso");
    const migrated = migrateDocument({
      ...raw,
      sheet: {
        ...raw.sheet!,
        titleBlockStyle: "iso7200",
        sheetFrame: "iso5457",
        sheetFrameGrid: false,
        sheetFrameTrimMarks: true,
      },
    });
    expect(migrated.sheet?.titleBlockStyle).toBe("iso7200");
    expect(migrated.sheet?.sheetFrame).toBe("iso5457");
    expect(migrated.sheet?.sheetFrameGrid).toBe(false);
    expect(migrated.sheet?.sheetFrameTrimMarks).toBe(true);
  });
});
