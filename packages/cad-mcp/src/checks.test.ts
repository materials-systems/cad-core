import { describe, expect, it } from "vitest";
import {
  OPERATION_CHECK_KEYS,
  buildOperationCheckReport,
  classifyOutline,
} from "./checks.js";
import { runOperation } from "./operations.js";
import { DrawingSession } from "./session.js";

function isDrawingResult(
  result: ReturnType<typeof runOperation>,
): result is { op: string; checks: ReturnType<typeof buildOperationCheckReport> } {
  return "checks" in result;
}

describe("operation check report", () => {
  it("has the named 2D slices and states when a check could not run", () => {
    const session = new DrawingSession();
    const created = runOperation(session, "create_drawing", { name: "empty" });
    expect(isDrawingResult(created)).toBe(true);
    if (!isDrawingResult(created)) return;

    expect(Object.keys(created.checks)).toEqual([...OPERATION_CHECK_KEYS]);
    expect(created.checks.threeD).toEqual({
      ran: false,
      couldNotCheck: "3D checks are out of scope for this package",
    });
    expect(created.checks.outlines.couldNotCheck).toMatch(/No 2D outline/i);
    expect(created.checks.boundingBox.couldNotCheck).toMatch(/No entities/i);
    expect(created.checks.boundingBox.box).toBeNull();
    expect(created.checks.outOfSheet.couldNotCheck).toMatch(/infinite/i);
    expect(created.checks.outOfSheet.check).toBe("entities-outside-sheet");
    expect(created.checks.overlaps.check).toBe("duplicate-entities");
    expect(created.checks.dimensionMismatch.check).toBe("dimension-value");
    expect(created.checks.reports.map((r) => r.check)).toEqual([
      "empty-title-block-fields",
      "entities-outside-sheet",
      "entities-outside-frame-drawing-area",
      "open-outlines",
      "dimension-value",
      "tolerance-invalid",
      "gdt-invalid",
      "duplicate-entities",
    ]);
    for (const r of created.checks.reports) {
      expect(r.lookedAt.length).toBeGreaterThan(0);
    }
  });

  it("classifies closed vs open 2D outlines and returns a bounding box", () => {
    const session = new DrawingSession();
    session.createDrawing("shape");
    const added = runOperation(session, "add_entities", {
      entities: [
        {
          type: "circle",
          center: { x: 20, y: 20 },
          radius: 5,
        },
        {
          type: "rect",
          origin: { x: 0, y: 0 },
          width: 10,
          height: 8,
        },
        {
          type: "line",
          start: { x: 0, y: 0 },
          end: { x: 40, y: 0 },
        },
        {
          type: "polyline",
          vertices: [
            { x: 1, y: 1 },
            { x: 2, y: 2 },
            { x: 3, y: 1 },
          ],
          closed: false,
        },
        {
          type: "text",
          origin: { x: 0, y: 30 },
          content: "A",
        },
      ],
    });
    expect(isDrawingResult(added)).toBe(true);
    if (!isDrawingResult(added)) return;

    const closedTypes = added.checks.outlines.closed.map((e) => e.type).sort();
    const openTypes = added.checks.outlines.open.map((e) => e.type).sort();
    expect(closedTypes).toEqual(["circle", "rect"]);
    expect(openTypes).toEqual(["line", "polyline"]);
    expect(added.checks.outlines.couldNotCheck).toBeUndefined();
    expect(added.checks.boundingBox.box).toMatchObject({
      minX: 0,
      minY: 0,
    });
    expect(added.checks.boundingBox.box!.maxX).toBeGreaterThanOrEqual(40);
    expect(added.checks.boundingBox.couldNotCheck).toBeUndefined();
  });

  it("reports dimension mismatch and overlapping lines", () => {
    const session = new DrawingSession();
    session.createDrawing("dims");
    const added = runOperation(session, "add_entities", {
      entities: [
        { type: "line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
        { type: "line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
        { type: "line", start: { x: 5, y: 0 }, end: { x: 15, y: 0 } },
        {
          type: "dimension",
          from: { x: 0, y: 0 },
          to: { x: 50, y: 0 },
          shownText: "40",
        },
      ],
    });
    expect(isDrawingResult(added)).toBe(true);
    if (!isDrawingResult(added)) return;

    expect(
      added.checks.dimensionMismatch.findings.some((f) =>
        f.message.includes("40"),
      ),
    ).toBe(true);
    expect(
      added.checks.overlaps.findings.some((f) => f.message.includes("Duplicate")),
    ).toBe(true);
    expect(
      added.checks.overlaps.findings.some((f) => f.message.includes("Overlapping")),
    ).toBe(true);
  });

  it("says when dimension text cannot be checked", () => {
    const session = new DrawingSession();
    session.createDrawing("note");
    const added = runOperation(session, "add_entities", {
      entities: [
        {
          type: "dimension",
          from: { x: 0, y: 0 },
          to: { x: 50, y: 0 },
          shownText: "see note A",
        },
      ],
    });
    expect(isDrawingResult(added)).toBe(true);
    if (!isDrawingResult(added)) return;
    expect(added.checks.dimensionMismatch.findings).toEqual([]);
    expect(added.checks.dimensionMismatch.couldNotCheck).toMatch(/see note A/);
  });

  it("classifyOutline treats circles/rects as closed and lines as open", () => {
    expect(
      classifyOutline({
        id: "c",
        layerId: "l",
        type: "circle",
        center: { x: 0, y: 0 },
        radius: 1,
      }),
    ).toBe("closed");
    expect(
      classifyOutline({
        id: "ln",
        layerId: "l",
        type: "line",
        start: { x: 0, y: 0 },
        end: { x: 1, y: 0 },
      }),
    ).toBe("open");
    expect(
      classifyOutline({
        id: "t",
        layerId: "l",
        type: "text",
        origin: { x: 0, y: 0 },
        content: "A",
        heightMm: 3.5,
      }),
    ).toBe("not-outline");
  });
});
