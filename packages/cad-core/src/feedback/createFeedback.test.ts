// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, waitFor } from "@testing-library/dom";
import { createFeedback } from "./createFeedback";
import type { FeedbackReport } from "./types";

const { captureAppScreenshot } = vi.hoisted(() => ({
  captureAppScreenshot: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
}));

vi.mock("./capture", () => ({
  captureAppScreenshot,
  FEEDBACK_SCREENSHOT_MAX_WIDTH: 1600,
}));

describe("createFeedback", () => {
  let host: HTMLElement;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    captureAppScreenshot.mockReset();
    captureAppScreenshot.mockResolvedValue(
      new Blob(["png"], { type: "image/png" }),
    );
  });

  afterEach(() => {
    host.remove();
  });

  it("opens a sheet with five categories and sends a shaped report", async () => {
    const submitted: FeedbackReport[] = [];
    const api = createFeedback({
      container: host,
      submit: async (report) => {
        submitted.push(report);
      },
    });

    fireEvent.click(host.querySelector("[data-testid='cad-feedback-fab']")!);
    const sheet = await waitFor(() => {
      const node = host.querySelector("[data-testid='cad-feedback-sheet']");
      if (!node) throw new Error("sheet not open");
      return node as HTMLElement;
    });

    expect(sheet.getAttribute("role")).toBe("dialog");
    const radios = [...sheet.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual([
      "Doesn't work",
      "Something's missing",
      "I don't understand",
      "It crashed",
      "Idea",
    ]);

    fireEvent.click(radios[1]!);
    fireEvent.input(sheet.querySelector("textarea")!, {
      target: { value: " no mass properties " },
    });
    fireEvent.click(host.querySelector("[data-testid='cad-feedback-send']")!);

    await waitFor(() => {
      expect(submitted).toHaveLength(1);
    });
    expect(submitted[0]?.category).toBe("missing");
    expect(submitted[0]?.comment).toBe("no mass properties");
    expect(submitted[0]?.includeScreenshot).toBe(true);
    expect(submitted[0]?.screenshot).toBeInstanceOf(Blob);
    expect(submitted[0]?.context.url).toBeTypeOf("string");
    expect(submitted[0]?.context.userAgent).toBeTypeOf("string");
    expect(submitted[0]?.context.viewport.width).toBeGreaterThanOrEqual(0);
    expect(submitted[0]?.context.timestamp).toMatch(/^\d{4}-/);

    await waitFor(() => {
      expect(host.querySelector("[role='status']")?.textContent).toMatch(/Thanks/);
    });
    api.destroy();
  });

  it("lets the user untick the screenshot so the report has no blob", async () => {
    const submitted: FeedbackReport[] = [];
    const api = createFeedback({
      container: host,
      submit: async (report) => {
        submitted.push(report);
      },
    });

    fireEvent.click(host.querySelector("[data-testid='cad-feedback-fab']")!);
    await waitFor(() => host.querySelector("[data-testid='cad-feedback-sheet']"));
    const check = host.querySelector(
      "[data-testid='cad-feedback-include-screenshot']",
    ) as HTMLInputElement;
    expect(check.checked).toBe(true);
    expect(host.querySelector("[data-testid='cad-feedback-screenshot']")).toBeTruthy();

    fireEvent.click(check);
    expect(check.checked).toBe(false);

    fireEvent.click(host.querySelector("[data-category='idea']")!);
    fireEvent.click(host.querySelector("[data-testid='cad-feedback-send']")!);
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(submitted[0]?.includeScreenshot).toBe(false);
    expect(submitted[0]?.screenshot).toBeNull();
    expect(submitted[0]?.category).toBe("idea");
    api.destroy();
  });

  it("closes on Escape and destroy removes the widget", async () => {
    const api = createFeedback({
      container: host,
      submit: async () => {},
    });
    fireEvent.click(host.querySelector("[data-testid='cad-feedback-fab']")!);
    await waitFor(() => host.querySelector("[data-testid='cad-feedback-sheet']"));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(host.querySelector("[data-testid='cad-feedback-sheet']")).toBeNull();
    });
    api.destroy();
    expect(host.querySelector("[data-cad-feedback-root]")).toBeNull();
  });
});
