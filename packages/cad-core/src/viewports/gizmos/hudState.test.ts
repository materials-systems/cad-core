import { describe, expect, it } from "vitest";
import {
  cancelHud,
  commitHud,
  createHudState,
  displayedHudText,
  formatHudValue,
  hudBackspace,
  idleHudState,
  parseHudValue,
  setDraftText,
  typeHudChar,
  updateLiveValue,
} from "./hudState";

describe("HUD numeric commit / cancel", () => {
  it("starts active and commits the live drag value", () => {
    const s = updateLiveValue(createHudState("distance", 0), 12.5);
    expect(s.status).toBe("active");
    expect(commitHud(s)).toEqual({ ok: true, value: 12.5 });
  });

  it("ignores live updates once the user is typing", () => {
    let s = createHudState("distance", 4);
    s = typeHudChar(s, "1");
    s = typeHudChar(s, "5");
    s = updateLiveValue(s, 99);
    expect(s.liveValue).toBe(4);
    expect(displayedHudText(s)).toBe("15");
    expect(commitHud(s)).toEqual({ ok: true, value: 15 });
  });

  it("Enter on empty / invalid draft fails; Esc returns idle", () => {
    let s = setDraftText(createHudState("radius", 2), "");
    expect(commitHud(s)).toEqual({ ok: false, reason: "empty" });
    s = setDraftText(s, "nope");
    expect(commitHud(s)).toEqual({ ok: false, reason: "invalid" });
    s = setDraftText(s, "0");
    expect(commitHud(s)).toEqual({ ok: false, reason: "invalid" });
    expect(cancelHud(s).status).toBe("idle");
    expect(commitHud(idleHudState())).toEqual({ ok: false, reason: "idle" });
  });

  it("backspace edits the draft", () => {
    let s = setDraftText(createHudState("angle", 45), "90");
    s = hudBackspace(s);
    expect(displayedHudText(s)).toBe("9");
    expect(commitHud(s)).toEqual({ ok: true, value: 9 });
  });

  it("parses signed distance and rejects zero", () => {
    expect(parseHudValue("-3.5", "distance")).toBe(-3.5);
    expect(parseHudValue("0", "distance")).toBeNull();
    expect(parseHudValue("12,5", "distance")).toBe(12.5);
    expect(parseHudValue("  8  ", "radius")).toBe(8);
  });

  it("formats compact values for the HUD", () => {
    expect(formatHudValue(10, "distance")).toBe("10");
    expect(formatHudValue(1.25, "radius")).toBe("1.25");
    expect(formatHudValue(-0.5, "distance")).toBe("-0.5");
  });
});
