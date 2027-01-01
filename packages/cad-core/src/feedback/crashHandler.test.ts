import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CRASH_DEBOUNCE_MS, installCrashHandler } from "./crashHandler";
import type { FeedbackHandle, FeedbackPrefill } from "./types";

describe("installCrashHandler debounce", () => {
  let opens: FeedbackPrefill[];
  let handle: FeedbackHandle;
  let uninstall: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T15:00:00.000Z"));
    opens = [];
    handle = {
      open: (prefill) => {
        opens.push(prefill ?? {});
      },
      destroy: () => {},
    };
    uninstall = installCrashHandler(handle);
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
    document.querySelectorAll("[data-cad-feedback-root]").forEach((n) => n.remove());
  });

  it("opens once for window error with category crash and error details", () => {
    const error = new Error("mesh explode");
    error.stack = "Error: mesh explode\n    at tessellate";
    window.dispatchEvent(
      new ErrorEvent("error", {
        message: "mesh explode",
        error,
        filename: "viewport.js",
      }),
    );
    expect(opens).toHaveLength(1);
    expect(opens[0]?.category).toBe("crash");
    expect(opens[0]?.comment).toBe("mesh explode");
    expect(opens[0]?.error).toEqual({
      message: "mesh explode",
      stack: "Error: mesh explode\n    at tessellate",
      source: "viewport.js",
    });
  });

  it("ignores further errors for 30s then allows another open", () => {
    window.dispatchEvent(new ErrorEvent("error", { message: "first" }));
    window.dispatchEvent(new ErrorEvent("error", { message: "second" }));
    expect(opens).toHaveLength(1);
    expect(opens[0]?.comment).toBe("first");

    vi.advanceTimersByTime(CRASH_DEBOUNCE_MS - 1);
    window.dispatchEvent(new ErrorEvent("error", { message: "still-inside" }));
    expect(opens).toHaveLength(1);

    vi.advanceTimersByTime(1);
    window.dispatchEvent(new ErrorEvent("error", { message: "after" }));
    expect(opens).toHaveLength(2);
    expect(opens[1]?.comment).toBe("after");
  });

  it("does not loop when the sheet is already open or capturing", () => {
    const root = document.createElement("div");
    root.setAttribute("data-cad-feedback-root", "");
    const sheet = document.createElement("div");
    sheet.setAttribute("data-cad-feedback-sheet", "");
    root.append(sheet);
    document.body.append(root);

    window.dispatchEvent(new ErrorEvent("error", { message: "from-sheet" }));
    expect(opens).toHaveLength(0);
  });

  it("latches if open() itself throws so a widget fault cannot loop", () => {
    uninstall();
    let calls = 0;
    handle = {
      open: () => {
        calls += 1;
        throw new Error("sheet boom");
      },
      destroy: () => {},
    };
    uninstall = installCrashHandler(handle);
    window.dispatchEvent(new ErrorEvent("error", { message: "orig" }));
    window.dispatchEvent(new ErrorEvent("error", { message: "again" }));
    vi.advanceTimersByTime(CRASH_DEBOUNCE_MS + 1);
    window.dispatchEvent(new ErrorEvent("error", { message: "later" }));
    expect(calls).toBe(1);
  });

  it("maps unhandledrejection to the crash prefill", () => {
    const err = new Error("promise died");
    err.stack = "Error: promise died";
    const event = new Event("unhandledrejection") as PromiseRejectionEvent;
    Object.defineProperty(event, "reason", { value: err });
    window.dispatchEvent(event);
    expect(opens).toHaveLength(1);
    expect(opens[0]?.category).toBe("crash");
    expect(opens[0]?.error).toEqual({
      message: "promise died",
      stack: "Error: promise died",
      source: "unhandledrejection",
    });
  });
});
