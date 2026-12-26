import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "./cli.js";
import { isHelpResult, runOperation } from "./operations.js";
import { DrawingSession } from "./session.js";
import {
  ALL_OPERATIONS,
  DRAWING_OPERATIONS,
  HELP_TEXT,
  helpLineCount,
  normalizeOperationName,
} from "./spec.js";

describe("help / spec grammar", () => {
  it("fits on one screen and lists every operation, parameter, and example", () => {
    const lines = helpLineCount();
    expect(lines).toBeGreaterThan(20);
    expect(lines).toBeLessThanOrEqual(60);

    for (const op of ALL_OPERATIONS) {
      expect(HELP_TEXT).toContain(op);
    }
    expect(HELP_TEXT).toMatch(/EntityDraft/i);
    expect(HELP_TEXT).toContain("start:{x,y}");
    expect(HELP_TEXT).toContain("lineStyle");
    expect(HELP_TEXT).toContain("couldNotCheck");
    expect(HELP_TEXT).toContain("boundingBox");
    expect(HELP_TEXT).toContain("outOfSheet");
    expect(HELP_TEXT).toContain("overlaps");
    expect(HELP_TEXT).toContain("dimensionMismatch");
    expect(HELP_TEXT).toContain("tolerance?");
    expect(HELP_TEXT).toContain("tolerance-invalid");
    expect(HELP_TEXT).toContain("gdtFrame");
    expect(HELP_TEXT).toContain("datumTag");
    expect(HELP_TEXT).toContain("gdt-invalid");
    expect(HELP_TEXT).toContain("cad-mcp spec");
    expect(HELP_TEXT).toContain("create_drawing --name bracket");
    expect(HELP_TEXT).toContain("add_entities --json");
    expect(HELP_TEXT).toContain("export_drawing --format dxf");
  });

  it("help and spec operations return the same grammar", () => {
    const help = runOperation(new DrawingSession(), "help", {});
    const spec = runOperation(new DrawingSession(), "spec", {});
    expect(isHelpResult(help)).toBe(true);
    expect(isHelpResult(spec)).toBe(true);
    if (isHelpResult(help) && isHelpResult(spec)) {
      expect(help.grammar).toBe(HELP_TEXT);
      expect(spec.grammar).toBe(HELP_TEXT);
    }
  });

  it("CLI help and spec print the grammar as plain text", () => {
    const chunks: string[] = [];
    const err: string[] = [];
    const code = runCli(["spec"], {
      stdout: (t) => chunks.push(t),
      stderr: (t) => err.push(t),
    });
    expect(code).toBe(0);
    expect(err.join("")).toBe("");
    const text = chunks.join("");
    expect(text).toBe(HELP_TEXT.endsWith("\n") ? HELP_TEXT : `${HELP_TEXT}\n`);
    expect(helpLineCount()).toBeLessThanOrEqual(60);
  });

  it("normalizes kebab-case and --help", () => {
    expect(normalizeOperationName("create-drawing")).toBe("create_drawing");
    expect(normalizeOperationName("Help")).toBe("help");
    expect(normalizeOperationName("--help")).toBe("help");
    expect(normalizeOperationName("nope")).toBeNull();
  });

  it("bundles SKILL.md with name, description, and the grammar ops", () => {
    const skillPath = join(dirname(fileURLToPath(import.meta.url)), "..", "SKILL.md");
    const skill = readFileSync(skillPath, "utf8");
    expect(skill).toMatch(/^---\nname:\s+cad-mcp/m);
    expect(skill).toMatch(/description:/);
    for (const op of DRAWING_OPERATIONS) {
      expect(skill).toContain(op);
    }
    expect(skill).toContain("help");
    expect(skill).toContain("spec");
    expect(skill).toContain("couldNotCheck");
  });
});
