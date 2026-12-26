import { describe, expect, it } from "vitest";
import { runOperation } from "./operations.js";
import { DrawingSession } from "./session.js";
import { HELP_TEXT } from "./spec.js";

describe("cad-mcp GD&T params", () => {
  it("lists gdtFrame and datumTag on the grammar", () => {
    expect(HELP_TEXT).toContain("gdtFrame");
    expect(HELP_TEXT).toContain("datumTag");
    expect(HELP_TEXT).toContain("gdt-invalid");
  });

  it("stores a feature control frame and datum tag from add_entities", () => {
    const session = new DrawingSession();
    session.createDrawing("gdt");
    const added = runOperation(session, "add_entities", {
      entities: [
        {
          type: "datumTag",
          origin: { x: 0, y: 0 },
          letter: "a",
        },
        {
          type: "gdtFrame",
          origin: { x: 20, y: 10 },
          characteristic: "position",
          value: 0.1,
          diameter: true,
          materialCondition: "mmc",
          primary: { letter: "A" },
        },
      ],
    });
    expect("ids" in added && (added.ids as string[]).length).toBe(2);
    const exported = session.exportDrawing("json");
    const doc = JSON.parse(exported.body) as {
      entities: Record<
        string,
        {
          type: string;
          letter?: string;
          characteristic?: string;
          diameter?: boolean;
          primary?: { letter: string };
        }
      >;
    };
    const values = Object.values(doc.entities);
    const tag = values.find((e) => e.type === "datumTag");
    const frame = values.find((e) => e.type === "gdtFrame");
    expect(tag?.letter).toBe("A");
    expect(frame?.characteristic).toBe("position");
    expect(frame?.diameter).toBe(true);
    expect(frame?.primary?.letter).toBe("A");
    const dxf = session.exportDrawing("dxf");
    expect(dxf.body).toMatch(/TOLERANCE/);
    const svg = session.exportDrawing("svg");
    expect(svg.body).toContain("<svg");
  });
});
