import { describe, expect, it } from "vitest";
import {
  isFeedbackCategory,
  shapeFeedbackReport,
} from "./report";
import { FEEDBACK_CATEGORIES } from "./types";

describe("feedback report shaping", () => {
  const shot = new Blob(["png"], { type: "image/png" });

  it("accepts the five public categories and rejects others", () => {
    expect(FEEDBACK_CATEGORIES).toEqual([
      "broken",
      "missing",
      "confusing",
      "crash",
      "idea",
    ]);
    for (const category of FEEDBACK_CATEGORIES) {
      expect(isFeedbackCategory(category)).toBe(true);
    }
    expect(isFeedbackCategory("other")).toBe(false);
    expect(isFeedbackCategory("")).toBe(false);
  });

  it("trims comments and fills context", () => {
    const report = shapeFeedbackReport({
      category: "broken",
      comment: "  the fillet failed  ",
      screenshot: shot,
      includeScreenshot: true,
      now: new Date("2026-12-31T15:00:00.000Z"),
      context: {
        url: "https://demo.example/app",
        userAgent: "TestUA",
        viewport: { width: 1280, height: 720 },
        appVersion: "0.1.0",
        timestamp: "2026-12-31T15:00:00.000Z",
      },
    });
    expect(report.category).toBe("broken");
    expect(report.comment).toBe("the fillet failed");
    expect(report.includeScreenshot).toBe(true);
    expect(report.screenshot).toBe(shot);
    expect(report.context).toEqual({
      url: "https://demo.example/app",
      userAgent: "TestUA",
      viewport: { width: 1280, height: 720 },
      appVersion: "0.1.0",
      timestamp: "2026-12-31T15:00:00.000Z",
    });
    expect(report.error).toBeUndefined();
  });

  it("omits the screenshot blob when the user unticks includeScreenshot", () => {
    const report = shapeFeedbackReport({
      category: "idea",
      comment: "dark mode toggle",
      screenshot: shot,
      includeScreenshot: false,
    });
    expect(report.includeScreenshot).toBe(false);
    expect(report.screenshot).toBeNull();
  });

  it("attaches crash error details", () => {
    const report = shapeFeedbackReport({
      category: "crash",
      comment: "boom",
      screenshot: null,
      includeScreenshot: false,
      error: {
        message: "boom",
        stack: "Error: boom\n    at foo",
        source: "error",
      },
    });
    expect(report.error).toEqual({
      message: "boom",
      stack: "Error: boom\n    at foo",
      source: "error",
    });
    expect(report.screenshot).toBeNull();
  });
});
