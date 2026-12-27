import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Input } from "../components/ui/input";
import { PanelCollapse, PanelField } from "../components/ui/panel";
import { SelectNative } from "../components/ui/select-native";
import { titleBlockEditorGroups } from "../domain/titleBlock";
import type {
  ProjectionAngle,
  SheetFrameStyle,
  SheetOrientation,
  SheetSize,
  TitleBlock,
  TitleBlockStyle,
} from "../domain/types";
import { DEFAULT_SHEET } from "../domain/types";
import { useMessages } from "../i18n";
import { useCadStore } from "../store/cadStore";

const SIZES: SheetSize[] = [
  "A4",
  "A3",
  "A2",
  "A1",
  "A0",
  "ANSI_A",
  "ANSI_B",
  "ANSI_C",
  "ANSI_D",
  "Letter",
  "Legal",
];

const SIZE_LABEL: Record<SheetSize, string> = {
  A4: "A4",
  A3: "A3",
  A2: "A2",
  A1: "A1",
  A0: "A0",
  ANSI_A: "ANSI A",
  ANSI_B: "ANSI B",
  ANSI_C: "ANSI C",
  ANSI_D: "ANSI D",
  Letter: "Letter",
  Legal: "Legal",
};

type FieldKey = keyof TitleBlock;

/** Paper / title-block controls (Inspector + StatusBar friendly). */
export function SheetControls() {
  const doc = useCadStore((s) => s.doc);
  const setSheet = useCadStore((s) => s.setSheet);
  const sheet = doc.sheet ?? DEFAULT_SHEET();
  const msg = useMessages();
  const style: TitleBlockStyle =
    sheet.titleBlockStyle === "iso7200" ? "iso7200" : "din6771";
  const frame: SheetFrameStyle =
    sheet.sheetFrame === "iso5457" ? "iso5457" : "none";
  const groups = titleBlockEditorGroups(style);
  const [open, setOpen] = useState<Record<string, boolean>>({
    top: false,
    signatures: false,
    identification: false,
    identifying: false,
    descriptive: false,
    administrative: false,
  });

  const toggle = (id: string) =>
    setOpen((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <PanelCollapse title={msg.ui.sheet} className="sheet-controls border-b border-[var(--line)] mb-1">
      <PanelField label={msg.ui.view} className="px-0">
        <SelectNative
          value={sheet.mode}
          onChange={(e) =>
            setSheet({
              mode: e.target.value as "infinite" | "document",
            })
          }
        >
          <option value="infinite">{msg.ui.infinite}</option>
          <option value="document">{msg.ui.documentView}</option>
        </SelectNative>
      </PanelField>
      {sheet.mode === "document" && (
        <>
          <div className="inspector-pair">
            <PanelField label={msg.ui.sheet} className="px-0">
              <SelectNative
                value={sheet.size}
                onChange={(e) =>
                  setSheet({ size: e.target.value as SheetSize })
                }
              >
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {SIZE_LABEL[s]}
                  </option>
                ))}
              </SelectNative>
            </PanelField>
            <PanelField label={msg.ui.orientation} className="px-0">
              <SelectNative
                value={sheet.orientation ?? "portrait"}
                onChange={(e) =>
                  setSheet({
                    orientation: e.target.value as SheetOrientation,
                  })
                }
              >
                <option value="portrait">{msg.ui.portrait}</option>
                <option value="landscape">{msg.ui.landscape}</option>
              </SelectNative>
            </PanelField>
          </div>
          <div className="inspector-pair">
            <PanelField label={msg.ui.titleBlock} className="px-0">
              <label className="inspector-check">
                <input
                  type="checkbox"
                  className="h-3 w-3 rounded border-[var(--line)] accent-[var(--accent)]"
                  checked={sheet.showTitleBlock}
                  onChange={(e) =>
                    setSheet({ showTitleBlock: e.target.checked })
                  }
                />
                {msg.ui.showOnSheet}
              </label>
            </PanelField>
            <PanelField label="Multiview" className="px-0">
              <label className="inspector-check">
                <input
                  type="checkbox"
                  className="h-3 w-3 rounded border-[var(--line)] accent-[var(--accent)]"
                  checked={!!sheet.multiview}
                  onChange={(e) =>
                    setSheet({ multiview: e.target.checked || undefined })
                  }
                />
                Top / Front / Side
              </label>
            </PanelField>
          </div>
          <PanelField label="Projection" className="px-0">
            <SelectNative
              value={sheet.projection === "first" ? "first" : "third"}
              onChange={(e) =>
                setSheet({
                  projection: e.target.value as ProjectionAngle,
                })
              }
            >
              <option value="third">Third angle</option>
              <option value="first">First angle</option>
            </SelectNative>
          </PanelField>
          <div className="inspector-pair">
            <PanelField label={msg.ui.titleBlockStyle} className="px-0">
              <SelectNative
                value={style}
                onChange={(e) =>
                  setSheet({
                    titleBlockStyle: e.target.value as TitleBlockStyle,
                  })
                }
              >
                <option value="din6771">{msg.ui.titleBlockDin6771}</option>
                <option value="iso7200">{msg.ui.titleBlockIso7200}</option>
              </SelectNative>
            </PanelField>
            <PanelField label={msg.ui.sheetFrame} className="px-0">
              <SelectNative
                value={frame}
                onChange={(e) =>
                  setSheet({
                    sheetFrame: e.target.value as SheetFrameStyle,
                  })
                }
              >
                <option value="none">{msg.ui.sheetFrameNone}</option>
                <option value="iso5457">{msg.ui.sheetFrameIso5457}</option>
              </SelectNative>
            </PanelField>
          </div>
          {frame === "iso5457" && (
            <div className="inspector-pair">
              <PanelField label={msg.ui.sheetFrameGrid} className="px-0">
                <label className="inspector-check">
                  <input
                    type="checkbox"
                    className="h-3 w-3 rounded border-[var(--line)] accent-[var(--accent)]"
                    checked={sheet.sheetFrameGrid !== false}
                    onChange={(e) =>
                      setSheet({ sheetFrameGrid: e.target.checked })
                    }
                  />
                  {msg.ui.sheetFrameGrid}
                </label>
              </PanelField>
              <PanelField label={msg.ui.sheetFrameTrimMarks} className="px-0">
                <label className="inspector-check">
                  <input
                    type="checkbox"
                    className="h-3 w-3 rounded border-[var(--line)] accent-[var(--accent)]"
                    checked={sheet.sheetFrameTrimMarks === true}
                    onChange={(e) =>
                      setSheet({ sheetFrameTrimMarks: e.target.checked })
                    }
                  />
                  {msg.ui.sheetFrameTrimMarks}
                </label>
              </PanelField>
            </div>
          )}
          {sheet.showTitleBlock && (
            <div className="title-block-fields">
              {groups.map((g) => {
                const isOpen = !!open[g.id];
                const heading = msg.ui[g.headingKey] ?? g.headingKey;
                return (
                  <div key={g.id} className="title-block-group">
                    <button
                      type="button"
                      className="title-block-group-toggle"
                      aria-expanded={isOpen}
                      onClick={() => toggle(g.id)}
                    >
                      {isOpen ? (
                        <ChevronDown size={12} aria-hidden />
                      ) : (
                        <ChevronRight size={12} aria-hidden />
                      )}
                      <span className="title-block-group-label">{heading}</span>
                    </button>
                    {isOpen && (
                      <div className="title-block-group-body">
                        {g.fields.map((field) => {
                          const key = field.key as FieldKey;
                          return (
                            <PanelField key={key} label={field.label} className="px-0">
                              <Input
                                value={sheet.titleBlock[key] ?? ""}
                                onChange={(e) =>
                                  setSheet({
                                    titleBlock: {
                                      ...sheet.titleBlock,
                                      [key]: e.target.value,
                                    },
                                  })
                                }
                              />
                            </PanelField>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </PanelCollapse>
  );
}
