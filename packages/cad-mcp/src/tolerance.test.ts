import { describe, expect, it } from "vitest";
import { runOperation } from "./operations.js";
import { dimensionTolerance } from "./schemas.js";
import { DrawingSession } from "./session.js";
import { HELP_TEXT } from "./spec.js";

describe("cad-mcp dimension tolerance params", () => {
  it("lists tolerance on the dimension grammar", () => {
    expect(HELP_TEXT).toContain("tolerance?");
    expect(HELP_TEXT).toMatch(/symmetric\|deviation\|limits\|fit/);
    expect(HELP_TEXT).toContain("tolerance-invalid");
    expect(HELP_TEXT).toMatch(/no ISO 286 table/i);
  });

  it("stores each tolerance variant on add_entities", () => {
    const session = new DrawingSession();
    session.createDrawing("tol");
    const added = runOperation(session, "add_entities", {
      entities: [
        {
          type: "dimension",
          from: { x: 0, y: 0 },
          to: { x: 25, y: 0 },
          shownText: "25",
          tolerance: { kind: "symmetric", value: 0.1 },
        },
        {
          type: "dimension",
          from: { x: 0, y: 10 },
          to: { x: 25, y: 10 },
          tolerance: { kind: "deviation", upper: 0.2, lower: -0.1 },
        },
        {
          type: "dimension",
          from: { x: 0, y: 20 },
          to: { x: 25, y: 20 },
          tolerance: { kind: "limits", upper: 25.2, lower: 24.9 },
        },
        {
          type: "dimension",
          from: { x: 0, y: 30 },
          to: { x: 25, y: 30 },
          tolerance: { kind: "fit", designation: "H7" },
        },
      ],
    });
    expect("ids" in added && (added.ids as string[]).length).toBe(4);
    const exported = session.exportDrawing("json");
    const doc = JSON.parse(exported.body) as {
      entityOrder: string[];
      entities: Record<string, { tolerance?: unknown }>;
    };
    const tols = doc.entityOrder.map((id) => doc.entities[id]?.tolerance);
    expect(tols).toEqual([
      { kind: "symmetric", value: 0.1 },
      { kind: "deviation", upper: 0.2, lower: -0.1 },
      { kind: "limits", upper: 25.2, lower: 24.9 },
      { kind: "fit", designation: "H7" },
    ]);
  });

  it("omits none so the entity matches a legacy dimension", () => {
    const session = new DrawingSession();
    session.createDrawing("none");
    session.addEntities([
      {
        type: "dimension",
        from: { x: 0, y: 0 },
        to: { x: 10, y: 0 },
        tolerance: { kind: "none" },
      },
    ]);
    const id = session.doc.entityOrder[0]!;
    expect(session.doc.entities[id]).not.toHaveProperty("tolerance");
  });

  it("rejects inverted bounds and non-finite values at the tool schema", () => {
    expect(() =>
      dimensionTolerance.parse({ kind: "deviation", upper: 0.1, lower: 0.2 }),
    ).toThrow(/upper must be/i);
    expect(() =>
      dimensionTolerance.parse({ kind: "symmetric", value: Number.NaN }),
    ).toThrow();
    expect(() =>
      runOperation(new DrawingSession(), "add_entities", {
        entities: [
          {
            type: "dimension",
            from: { x: 0, y: 0 },
            to: { x: 10, y: 0 },
            tolerance: { kind: "limits", upper: 1, lower: 2 },
          },
        ],
      }),
    ).toThrow();
  });
});
