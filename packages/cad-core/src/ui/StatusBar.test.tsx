// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "../components/ui/tooltip";
import { ChromeShellProvider } from "./ChromeMenu";
import { StatusBar } from "./StatusBar";
import { useCadStore } from "../store/cadStore";

describe("StatusBar aids menu", () => {
  afterEach(() => {
    useCadStore.getState().setKernel3dBackend("occt");
    cleanup();
  });

  it("keeps OSNAP SNAP GRID ORTHO in the Aids dropdown", () => {
    render(
      <TooltipProvider delayDuration={0}>
        <ChromeShellProvider>
          <StatusBar />
        </ChromeShellProvider>
      </TooltipProvider>,
    );
    expect(screen.queryByRole("menuitem", { name: /OSNAP/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Aids" }));
    expect(screen.getByRole("menuitem", { name: /^OSNAP/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /^SNAP/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /^GRID/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /^ORTHO/ })).toBeTruthy();
  });

  it("defaults the 3D kernel selector to OCCT", () => {
    render(
      <TooltipProvider delayDuration={0}>
        <ChromeShellProvider>
          <StatusBar />
        </ChromeShellProvider>
      </TooltipProvider>,
    );
    const select = screen.getByLabelText("3D kernel") as HTMLSelectElement;
    expect(select.value).toBe("occt");
    expect(screen.getByText("OCCT")).toBeTruthy();
    expect(screen.getByText("Rust 3D (experimental)")).toBeTruthy();
  });
});
