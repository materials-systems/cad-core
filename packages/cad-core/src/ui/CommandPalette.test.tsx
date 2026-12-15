// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  registerExtension,
  resetExtensions,
} from "../core/extensions/registry";
import { useCadStore } from "../store/cadStore";
import { CommandPalette } from "./CommandPalette";

vi.mock("../io/pdf", () => ({
  downloadPdf: async () => undefined,
  printDocumentPdf: async () => undefined,
}));

describe("CommandPalette cloud projects item", () => {
  beforeEach(() => {
    resetExtensions();
    useCadStore.setState({ paletteOpen: true, cloudOpen: false });
  });

  afterEach(() => {
    cleanup();
    resetExtensions();
    useCadStore.setState({ paletteOpen: false, cloudOpen: false });
  });

  it("hides Cloud projects unless an extension provides ShellExtras", () => {
    render(<CommandPalette />);
    expect(screen.queryByText("Cloud projects…")).toBeNull();
    expect(screen.getByText("Export SVG")).toBeTruthy();
  });

  it("hides Cloud projects when only a Header extension is registered", () => {
    registerExtension({
      id: "header",
      Header: () => <header>Host</header>,
    });
    render(<CommandPalette />);
    expect(screen.queryByText("Cloud projects…")).toBeNull();
  });

  it("shows Cloud projects when a registered extension provides ShellExtras", () => {
    registerExtension({
      id: "cloud",
      ShellExtras: () => <div data-testid="cloud-drawer" />,
    });
    render(<CommandPalette />);
    expect(screen.getByText("Cloud projects…")).toBeTruthy();
  });
});
