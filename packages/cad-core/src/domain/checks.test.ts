import { describe, expect, it } from "vitest";
import {
  checkDimensionTolerances,
  checkDimensionValues,
  checkDuplicateEntities,
  checkEmptyTitleBlockFields,
  checkEntitiesOutsideFrame,
  checkEntitiesOutsideSheet,
  checkGdt,
  checkOpenOutlines,
  runDrawingChecks,
} from "./checks";
import { addEntity, createDefaultDocument } from "./document";
import { patchSheet } from "./sheet";

describe("drawing checks", () => {
  it("reports empty title-block fields and says what it looked at", () => {
    const doc = createDefaultDocument("part");
    const report = checkEmptyTitleBlockFields(doc);
    expect(report.lookedAt).toMatch(/title/i);
    expect(report.lookedAt).toMatch(/drawing number/i);
    expect(report.findings.some((f) => f.message.includes("drawn by"))).toBe(
      true,
    );
    expect(report.findings.some((f) => f.message.includes("drawing number"))).toBe(
      true,
    );
    expect(report.couldNotCheck).toBeUndefined();
  });

  it("cannot check sheet overflow on an infinite sheet", () => {
    const doc = createDefaultDocument("inf");
    const report = checkEntitiesOutsideSheet(doc);
    expect(report.couldNotCheck).toMatch(/infinite/i);
    expect(report.findings).toEqual([]);
  });

  it("ISO 7200 empty-field check uses that style's required fields, not DIN-only ones", () => {
    let doc = createDefaultDocument("iso-tb");
    doc = {
      ...doc,
      sheet: patchSheet(doc.sheet!, {
        titleBlockStyle: "iso7200",
        titleBlock: {
          title: "Part",
          legalOwner: "Acme",
          identificationNumber: "DRW-1",
          dateOfIssue: "2020-01-02",
          sheetNumber: "1",
          documentType: "part",
          approvalPerson: "Pat",
          creator: "Kim",
        },
      }),
    };
    const report = checkEmptyTitleBlockFields(doc);
    expect(report.lookedAt).toMatch(/iso7200/i);
    expect(report.lookedAt).toMatch(/legal owner/i);
    expect(report.lookedAt).not.toMatch(/permissible deviations/i);
    expect(report.findings).toEqual([]);
  });

  it("flags entities outside a document-mode sheet", () => {
    let doc = createDefaultDocument("sheet");
    doc = {
      ...doc,
      sheet: patchSheet(doc.sheet!, { mode: "document", size: "A4" }),
    };
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "in",
      type: "line",
      layerId,
      start: { x: 10, y: 10 },
      end: { x: 20, y: 10 },
    });
    doc = addEntity(doc, {
      id: "out",
      type: "circle",
      layerId,
      center: { x: 400, y: 400 },
      radius: 10,
    });
    const report = checkEntitiesOutsideSheet(doc);
    expect(report.lookedAt).toMatch(/210/);
    expect(report.findings.some((f) => f.entityIds?.includes("out"))).toBe(true);
    expect(report.findings.some((f) => f.entityIds?.includes("in"))).toBe(false);
  });

  it("flags entities outside the ISO 5457 drawing area when a frame is on", () => {
    let doc = createDefaultDocument("frame");
    doc = {
      ...doc,
      sheet: patchSheet(doc.sheet!, {
        mode: "document",
        size: "A4",
        sheetFrame: "iso5457",
      }),
    };
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "in-frame",
      type: "line",
      layerId,
      start: { x: 30, y: 20 },
      end: { x: 40, y: 20 },
    });
    doc = addEntity(doc, {
      id: "in-margin",
      type: "circle",
      layerId,
      center: { x: 5, y: 5 },
      radius: 2,
    });
    const off = checkEntitiesOutsideFrame({
      ...doc,
      sheet: patchSheet(doc.sheet!, { sheetFrame: "none" }),
    });
    expect(off.couldNotCheck).toMatch(/none/i);
    expect(off.lookedAt).toMatch(/frame/i);

    const report = checkEntitiesOutsideFrame(doc);
    expect(report.couldNotCheck).toBeUndefined();
    expect(report.lookedAt).toMatch(/drawing area/i);
    expect(report.findings.some((f) => f.entityIds?.includes("in-margin"))).toBe(
      true,
    );
    expect(report.findings.some((f) => f.entityIds?.includes("in-frame"))).toBe(
      false,
    );
  });

  it("flags an open polyline that almost closes", () => {
    let doc = createDefaultDocument("open");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "almost",
      type: "polyline",
      layerId,
      closed: false,
      vertices: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 40 },
        { x: 0, y: 40 },
        { x: 0.4, y: 0.2 },
      ],
    });
    const report = checkOpenOutlines(doc);
    expect(report.lookedAt).toMatch(/polyline/i);
    expect(report.findings.some((f) => f.entityIds?.includes("almost"))).toBe(
      true,
    );
  });

  it("flags a dimension whose shown text does not match measured length", () => {
    let doc = createDefaultDocument("dim");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "d1",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 50, y: 0 },
      offset: 10,
      shownText: "40",
    });
    const report = checkDimensionValues(doc);
    expect(report.findings[0]?.message).toMatch(/40/);
    expect(report.findings[0]?.message).toMatch(/50/);
  });

  it("says when dimension text cannot be checked", () => {
    let doc = createDefaultDocument("dim");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "d2",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 50, y: 0 },
      offset: 10,
      shownText: "see note A",
    });
    const report = checkDimensionValues(doc);
    expect(report.findings).toEqual([]);
    expect(report.couldNotCheck).toMatch(/see note A/);
  });

  it("flags duplicate lines and overlapping collinear segments", () => {
    let doc = createDefaultDocument("dup");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "a",
      type: "line",
      layerId,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
    });
    doc = addEntity(doc, {
      id: "b",
      type: "line",
      layerId,
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
    });
    doc = addEntity(doc, {
      id: "c",
      type: "line",
      layerId,
      start: { x: 5, y: 0 },
      end: { x: 15, y: 0 },
    });
    const report = checkDuplicateEntities(doc);
    expect(report.findings.some((f) => f.message.includes("Duplicate"))).toBe(
      true,
    );
    expect(report.findings.some((f) => f.message.includes("Overlapping"))).toBe(
      true,
    );
  });

  it("flags inverted deviations, non-finite values, and invalid fit labels", () => {
    let doc = createDefaultDocument("tol");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "ok",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 25, y: 0 },
      offset: 10,
      tolerance: { kind: "symmetric", value: 0.1 },
    });
    doc = addEntity(doc, {
      id: "inv",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 25, y: 0 },
      offset: 17,
      tolerance: { kind: "deviation", upper: 0.1, lower: 0.2 },
    });
    doc = addEntity(doc, {
      id: "fit-bad",
      type: "dimension",
      layerId,
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
      offset: 24,
      tolerance: { kind: "fit", designation: "hello" },
    });
    const report = checkDimensionTolerances(doc);
    expect(report.check).toBe("tolerance-invalid");
    expect(report.lookedAt).toMatch(/3 dimension/);
    expect(report.findings.some((f) => f.entityIds?.includes("inv"))).toBe(true);
    expect(report.findings.some((f) => f.entityIds?.includes("fit-bad"))).toBe(
      true,
    );
    expect(report.findings.some((f) => f.entityIds?.includes("ok"))).toBe(false);
  });

  it("runDrawingChecks returns all eight reports", () => {
    const result = runDrawingChecks(createDefaultDocument("all"));
    expect(result.reports.map((r) => r.check)).toEqual([
      "empty-title-block-fields",
      "entities-outside-sheet",
      "entities-outside-frame-drawing-area",
      "open-outlines",
      "dimension-value",
      "tolerance-invalid",
      "gdt-invalid",
      "duplicate-entities",
    ]);
    for (const r of result.reports) {
      expect(r.lookedAt.length).toBeGreaterThan(0);
    }
  });

  it("flags a non-positive GD&T value and an undefined datum when tags exist", () => {
    let doc = createDefaultDocument("gdt");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "tag-a",
      type: "datumTag",
      layerId,
      origin: { x: 0, y: 0 },
      letter: "A",
    });
    doc = addEntity(doc, {
      id: "fcf-bad",
      type: "gdtFrame",
      layerId,
      origin: { x: 20, y: 20 },
      characteristic: "flatness",
      value: 0,
      primary: { letter: "B" },
    });
    const report = checkGdt(doc);
    expect(report.check).toBe("gdt-invalid");
    expect(report.lookedAt).toMatch(/1 feature-control/);
    expect(report.findings.some((f) => f.entityIds?.includes("fcf-bad") && f.message.includes("> 0"))).toBe(
      true,
    );
    expect(
      report.findings.some(
        (f) => f.entityIds?.includes("fcf-bad") && f.message.includes("no matching datum tag"),
      ),
    ).toBe(true);
  });

  it("does not flag an undefined datum letter when the drawing has no datum tags", () => {
    let doc = createDefaultDocument("gdt-none");
    const layerId = doc.layers[0]!.id;
    doc = addEntity(doc, {
      id: "fcf",
      type: "gdtFrame",
      layerId,
      origin: { x: 5, y: 5 },
      characteristic: "position",
      value: 0.1,
      primary: { letter: "A" },
    });
    const report = checkGdt(doc);
    expect(report.findings).toEqual([]);
  });
});
