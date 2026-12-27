// @vitest-environment node
/**
 * Rust 3D vs OCCT differential fuzzing (seed-reproducible).
 * Excluded from `tsc` — Node `fs` + occt-wasm + committed WASM.
 */
import { describe, expect, it } from "vitest";
import { runDiffFuzz, writeScoreboard } from "./diffFuzz/run.ts";
import { DEFAULT_SEED } from "./diffFuzz/types.ts";

describe("Rust 3D vs OCCT differential fuzz", () => {
  it(
    "runs the seeded suite without Rust panics and records a scoreboard",
    async () => {
      const { board, cases } = await runDiffFuzz({
        seed: DEFAULT_SEED,
        write: true,
      });
      const panics = cases.filter((c) => c.rust.kind === "panic");
      expect(
        panics,
        panics.map((p) => `${p.id}: ${p.reason}`).join("\n"),
      ).toEqual([]);

      const canonical = [
        "prim-box-60x40x20",
        "prim-cyl-r10-h20",
        "bool-union-overlap",
        "bool-difference-inner",
        "shell-inward-2",
        "loft-box",
        "step-box-60x40x20",
      ];
      for (const id of canonical) {
        const row = cases.find((c) => c.id === id);
        expect(row, id).toBeTruthy();
        expect(row!.status, `${id}: ${row!.reason}`).toBe("pass");
      }

      expect(board.totals.total).toBeGreaterThan(20);
      expect(board.totals.passRate).toBeGreaterThan(0.5);
      writeScoreboard(board);
    },
    180_000,
  );
});
