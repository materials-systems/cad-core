import { describe, expect, it } from "vitest";
import { occtOutsideBrowserStatus } from "./occtSupport.js";
import { DrawingSession } from "./session.js";

describe("DrawingSession", () => {
  it("creates a drawing, adds entities, lists them, sets the title block, checks, and exports", () => {
    const session = new DrawingSession();
    session.createDrawing("bracket");
    const added = session.addEntities([
      {
        type: "line",
        start: { x: 0, y: 0 },
        end: { x: 40, y: 0 },
        lineStyle: "dashed",
      },
      {
        type: "circle",
        center: { x: 20, y: 20 },
        radius: 5,
      },
      {
        type: "text",
        origin: { x: 0, y: 30 },
        content: "A",
      },
      {
        type: "dimension",
        from: { x: 0, y: 0 },
        to: { x: 40, y: 0 },
        shownText: "40",
      },
    ]);
    expect(added.ids).toHaveLength(4);
    const listed = session.listEntities();
    expect(listed.map((e) => e.type).sort()).toEqual(
      ["circle", "dimension", "line", "text"].sort(),
    );

    const tb = session.setTitleBlock({
      title: "Bracket",
      drawingNo: "DRW-1",
      bearb: "A. Drafter",
      company: "Example",
    });
    expect(tb.title).toBe("Bracket");
    expect(tb.drawingNo).toBe("DRW-1");

    const checks = session.runChecks();
    expect(checks.reports).toHaveLength(6);
    expect(checks.text).toMatch(/Looked at:/);
    expect(
      checks.reports.find((r) => r.check === "dimension-value")?.findings,
    ).toEqual([]);

    const dxf = session.exportDrawing("dxf");
    expect(dxf.body).toMatch(/LINE/);
    expect(dxf.body).toMatch(/CIRCLE/);
    expect(dxf.body).toMatch(/TEXT/);
    const json = session.exportDrawing("json");
    expect(JSON.parse(json.body).name).toBe("bracket");
    const svg = session.exportDrawing("svg");
    expect(svg.body).toMatch(/<svg/);
  });

  it("does not offer 3D or STEP because OCCT is not available outside the browser wiring", () => {
    const status = occtOutsideBrowserStatus();
    expect(status.available).toBe(false);
    expect(status.reason).toMatch(/browser/i);
  });
});
