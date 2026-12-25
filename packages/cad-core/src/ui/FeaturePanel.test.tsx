// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useCallback, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "../components/ui/tooltip";
import { registerExtension, unregisterExtension } from "../core";
import { createDefaultDocument } from "../domain/document";
import { getMessages } from "../i18n/messages";
import { LOCALES, writeSharedLocale } from "../i18n/locale";
import { useCadStore } from "../store/cadStore";
import { FeaturePanel } from "./FeaturePanel";

function BomTabWithHooks() {
  const [n, setN] = useState(0);
  const bump = useCallback(() => setN((v) => v + 1), []);
  return (
    <div>
      <p>BOM rows: {n}</p>
      <button type="button" onClick={bump}>
        Add BOM row
      </button>
    </div>
  );
}

function registerBomTab() {
  registerExtension({
    id: "bom",
    featurePanelTabs: [
      { id: "bom", labelKey: "bom", render: BomTabWithHooks },
    ],
  });
}

function wrap() {
  return render(
    <TooltipProvider delayDuration={0}>
      <FeaturePanel />
    </TooltipProvider>,
  );
}

describe("FeaturePanel header tabs", () => {
  beforeEach(() => {
    const doc = createDefaultDocument("panel");
    useCadStore.setState({
      doc,
      activeLayerId: doc.layers[0]!.id,
      ui: { leftRailOpen: true, inspectorOpen: true },
    });
    writeSharedLocale("en");
  });

  afterEach(() => {
    cleanup();
    unregisterExtension("bom");
    writeSharedLocale("en");
  });

  it("puts Parameters and Actions on header tabs instead of body collapses", () => {
    wrap();
    expect(
      screen.getByRole("button", { name: "Layers & Actions" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Parameters" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();

    const layers = screen.getByRole("tab", { name: "Layers" });
    const parameters = screen.getByRole("tab", { name: "Parameters" });
    const actions = screen.getByRole("tab", { name: "Actions" });
    expect(layers.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Layer 1")).toBeTruthy();
    expect(
      screen.queryByText("Bind extrude depth / layer Z to named values."),
    ).toBeNull();

    fireEvent.click(parameters);
    expect(parameters.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByText("Bind extrude depth / layer Z to named values."),
    ).toBeTruthy();
    expect(screen.queryByText("Layer 1")).toBeNull();

    fireEvent.click(actions);
    expect(actions.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: /Extrude$/ })).toBeTruthy();
    expect(screen.queryByText("Layer 1")).toBeNull();
  });

  it("uses icon-only tabs with title and aria-label so four tabs fit", () => {
    registerBomTab();
    wrap();
    const tablist = screen.getByRole("tablist");
    expect(tablist.className).toContain("feature-tab-switch--icons");
    expect(tablist.className).toContain("feature-tab-switch--bar");

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("aria-label"))).toEqual([
      "Layers",
      "Parameters",
      "Actions",
      "BOM",
    ]);
    for (const tab of tabs) {
      const label = tab.getAttribute("aria-label");
      expect(tab.getAttribute("title")).toBe(label);
      expect(tab.querySelector("svg")).toBeTruthy();
      expect(tab.textContent?.replace(/\s+/g, "")).toBe("");
    }
  });

  it("switches Actions, Layers, Features (Parameters), and BOM without throwing", () => {
    registerBomTab();
    wrap();

    expect(() => {
      fireEvent.click(screen.getByRole("tab", { name: "Actions" }));
      fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
      fireEvent.click(screen.getByRole("tab", { name: "Parameters" }));
      fireEvent.click(screen.getByRole("tab", { name: "BOM" }));
      fireEvent.click(screen.getByRole("tab", { name: "Layers" }));
      fireEvent.click(screen.getByRole("tab", { name: "BOM" }));
      fireEvent.click(screen.getByRole("tab", { name: "Actions" }));
      fireEvent.click(screen.getByRole("tab", { name: "BOM" }));
    }).not.toThrow();

    expect(screen.getByRole("tab", { name: "BOM" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByText("BOM rows: 0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add BOM row" }));
    expect(screen.getByText("BOM rows: 1")).toBeTruthy();
  });

  it("keeps localized aria-label and title on tabs in every locale", () => {
    for (const locale of LOCALES) {
      cleanup();
      unregisterExtension("bom");
      writeSharedLocale(locale.code);
      registerBomTab();
      wrap();
      const msg = getMessages(locale.code);
      const labels = [
        msg.ui.layers,
        msg.ui.parameters,
        msg.ui.actions,
        msg.ui.bom,
      ];
      const tabs = screen.getAllByRole("tab");
      expect(tabs).toHaveLength(4);
      for (let i = 0; i < labels.length; i++) {
        expect(tabs[i]!.getAttribute("aria-label")).toBe(labels[i]);
        expect(tabs[i]!.getAttribute("title")).toBe(labels[i]);
        expect(screen.getByRole("tab", { name: labels[i]! })).toBe(tabs[i]);
      }
    }
  });
});
