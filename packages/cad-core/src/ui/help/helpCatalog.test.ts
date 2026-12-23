import { describe, expect, it } from "vitest";
import { LOCALES } from "../../i18n/locale";
import { getMessages } from "../../i18n/messages";
import { HELP_UI_KEYS } from "../../i18n/helpMessages";
import { TOOL_CATALOG } from "../../tools/catalog";
import {
  filterHelpEntries,
  groupHelpEntries,
  HELP_REF_ENTRIES,
  HELP_REF_GROUP_ORDER,
  HELP_TREE_ACTIONS,
  HELP_TREE_SECTIONS,
  helpEntryDescription,
  helpEntryGroupLabel,
  helpEntryLabel,
  SOLID_BOOLEAN_TOOL_IDS,
  type HelpRefGroupId,
} from "./helpCatalog";

describe("help catalog", () => {
  it("lists every catalog tool and subtool with the same icon component", () => {
    for (const tool of TOOL_CATALOG) {
      const entry = HELP_REF_ENTRIES.find((e) => e.id === tool.id);
      expect(entry, `missing tool ${tool.id}`).toBeTruthy();
      expect(entry?.kind).toBe("tool");
      expect(entry?.icon).toBe(tool.icon);
      expect(entry?.toolId).toBe(tool.id);
      for (const sub of tool.subtools ?? []) {
        const subEntry = HELP_REF_ENTRIES.find((e) => e.id === sub.id);
        expect(subEntry, `missing subtool ${sub.id}`).toBeTruthy();
        expect(subEntry?.kind).toBe("subtool");
        expect(subEntry?.icon).toBe(sub.icon);
        expect(subEntry?.toolId).toBe(tool.id);
      }
    }
  });

  it("splits 3D booleans from 3D features and keeps 2D booleans separate", () => {
    for (const id of SOLID_BOOLEAN_TOOL_IDS) {
      expect(HELP_REF_ENTRIES.find((e) => e.id === id)?.group).toBe("boolean3d");
    }
    expect(HELP_REF_ENTRIES.find((e) => e.id === "extrude")?.group).toBe("solid");
    expect(HELP_REF_ENTRIES.find((e) => e.id === "union")?.group).toBe("boolean");
    expect(HELP_REF_ENTRIES.find((e) => e.id === "select")?.group).toBe(
      "navigate",
    );
    expect(HELP_REF_ENTRIES.find((e) => e.id === "sectionSlice")?.group).toBe(
      "view",
    );
    expect(HELP_REF_ENTRIES.find((e) => e.id === "explodedView")?.group).toBe(
      "view",
    );
    expect(HELP_REF_ENTRIES.find((e) => e.id === "line")?.group).toBe("draw");
    expect(HELP_REF_ENTRIES.find((e) => e.id === "move")?.group).toBe("modify");
    expect(HELP_REF_ENTRIES.find((e) => e.id === "coincident")?.group).toBe(
      "constraint",
    );
  });

  it("includes layers, app-bar, and feature-tree reference rows", () => {
    expect(HELP_REF_ENTRIES.some((e) => e.group === "layers")).toBe(true);
    expect(HELP_REF_ENTRIES.some((e) => e.group === "appbar")).toBe(true);
    expect(HELP_REF_ENTRIES.find((e) => e.id === "save")?.icon).toBeTruthy();
    expect(HELP_TREE_SECTIONS.map((s) => s.id)).toEqual([
      "document",
      "layers",
      "history",
      "bodies",
    ]);
    expect(HELP_TREE_ACTIONS.map((a) => a.id)).toEqual([
      "reorder",
      "delete",
      "rollback",
      "suppress",
    ]);
    for (const action of HELP_TREE_ACTIONS) {
      expect(action.icon).toBeTruthy();
    }
  });

  it("groups the overview into catalog chapters", () => {
    const msg = getMessages("en");
    const chapters = groupHelpEntries(
      filterHelpEntries(HELP_REF_ENTRIES, { group: "all", query: "", msg }),
    );
    expect(chapters.map((c) => c.group)).toEqual([
      "navigate",
      "draw",
      "modify",
      "boolean",
      "constraint",
      "solid",
      "boolean3d",
      "view",
      "layers",
      "appbar",
    ]);
    expect(chapters.find((c) => c.group === "draw")?.entries.some((e) => e.id === "line")).toBe(
      true,
    );
    expect(
      groupHelpEntries(
        filterHelpEntries(HELP_REF_ENTRIES, { group: "all", query: "extrude", msg }),
      ).every((c) => c.entries.length > 0),
    ).toBe(true);
  });

  it("exposes the Help filter groups in the documented order", () => {
    expect(HELP_REF_GROUP_ORDER).toEqual([
      "all",
      "navigate",
      "draw",
      "modify",
      "boolean",
      "constraint",
      "solid",
      "boolean3d",
      "view",
      "layers",
      "appbar",
    ]);
  });

  it("filters by group and by localized query", () => {
    const msg = getMessages("en");
    const navigate = filterHelpEntries(HELP_REF_ENTRIES, {
      group: "navigate",
      query: "",
      msg,
    });
    expect(navigate.every((e) => e.group === "navigate")).toBe(true);
    expect(navigate.some((e) => e.id === "select")).toBe(true);
    expect(navigate.some((e) => e.id === "line")).toBe(false);

    const zoom = filterHelpEntries(HELP_REF_ENTRIES, {
      group: "all",
      query: "zoom",
      msg,
    });
    expect(zoom.some((e) => e.id === "zoom")).toBe(true);
    expect(zoom.some((e) => e.id === "line")).toBe(false);

    const shortcut = filterHelpEntries(HELP_REF_ENTRIES, {
      group: "all",
      query: "ctrl+k",
      msg,
    });
    expect(shortcut.some((e) => e.id === "command-palette")).toBe(true);
  });

  it("resolves localized labels and descriptions for every entry", () => {
    for (const locale of LOCALES) {
      const msg = getMessages(locale.code);
      for (const entry of HELP_REF_ENTRIES) {
        const label = helpEntryLabel(entry, msg);
        const desc = helpEntryDescription(entry, msg);
        expect(label.length, `${locale.code} ${entry.id} label`).toBeGreaterThan(
          0,
        );
        expect(label).not.toBe(entry.id);
        expect(desc.length, `${locale.code} ${entry.id} description`).toBeGreaterThan(
          0,
        );
      }
      for (const group of HELP_REF_GROUP_ORDER) {
        expect(
          helpEntryGroupLabel(group as HelpRefGroupId | "all", msg).length,
        ).toBeGreaterThan(0);
      }
      for (const section of HELP_TREE_SECTIONS) {
        expect(msg.ui[section.titleKey]?.length).toBeGreaterThan(0);
        expect(msg.ui[section.bodyKey]?.length).toBeGreaterThan(0);
      }
      for (const action of HELP_TREE_ACTIONS) {
        expect(msg.ui[action.titleKey]?.length).toBeGreaterThan(0);
        expect(msg.ui[action.bodyKey]?.length).toBeGreaterThan(0);
      }
      for (const key of HELP_UI_KEYS) {
        expect(msg.ui[key], `${locale.code} missing ${key}`).toBeTruthy();
      }
    }
  });
});
