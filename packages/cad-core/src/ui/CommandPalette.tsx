import { Command } from "cmdk";
import { useEffect } from "react";
import { hasCloudDrawer } from "../core/extensions/registry";
import { useExtensions } from "../core/slots/useExtensions";
import { downloadDxf } from "../io/dxf";
import { downloadJson } from "../io/json";
import { formatOpenReport, openDocumentText } from "../io/openDocument";
import { downloadPdf, printDocumentPdf } from "../io/pdf";
import { downloadSvg } from "../io/svg";
import { useCadStore } from "../store/cadStore";
import type { ToolId } from "../domain/types";

export function CommandPalette() {
  const open = useCadStore((s) => s.paletteOpen);
  const setOpen = useCadStore((s) => s.setPaletteOpen);
  const setTool = useCadStore((s) => s.setTool);
  const undo = useCadStore((s) => s.undo);
  const redo = useCadStore((s) => s.redo);
  const doc = useCadStore((s) => s.doc);
  const newDocument = useCadStore((s) => s.newDocument);
  const replaceDoc = useCadStore((s) => s.replaceDoc);
  const deleteSelected = useCadStore((s) => s.deleteSelected);
  const toggleGrid = useCadStore((s) => s.toggleGrid);
  const toggleGridSnap = useCadStore((s) => s.toggleGridSnap);
  const toggleOrtho = useCadStore((s) => s.toggleOrtho);
  const focusDrawing = useCadStore((s) => s.focusDrawing);
  const setCloudOpen = useCadStore((s) => s.setCloudOpen);
  useExtensions();
  const showCloudProjects = hasCloudDrawer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useCadStore.getState().paletteOpen);
      }
      if (e.key === "Escape") setOpen(false);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === "y" ||
          (e.key.toLowerCase() === "z" && e.shiftKey))
      ) {
        e.preventDefault();
        redo();
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
        deleteSelected();
      }
      if (e.key === "Escape") {
        useCadStore.getState().setDraft(null);
        useCadStore.getState().setTool("select");
      }
      if (
        !(e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        useCadStore.getState().mode === "2d"
      ) {
        const map: Record<string, ToolId> = {
          v: "select",
          h: "pan",
          l: "line",
          r: "rect",
          c: "circle",
          a: "arc",
          p: "polyline",
          s: "spline",
          n: "text",
          d: "dimension",
          m: "move",
          i: "mirror",
          o: "offset",
          t: "trim",
          x: "extend",
        };
        const tool = map[e.key.toLowerCase()];
        if (tool && (e.target as HTMLElement).tagName !== "INPUT") {
          setTool(tool);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen, undo, redo, deleteSelected, setTool]);

  if (!open) return null;

  const run = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  const openFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json,.dxf,application/dxf";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const result = openDocumentText(text, file.name);
        replaceDoc(result.document);
        useCadStore.getState().setStatusMessage(formatOpenReport(result));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not open that file.";
        useCadStore.getState().setStatusMessage(msg);
      }
    };
    input.click();
  };

  return (
    <div className="palette-backdrop" onClick={() => setOpen(false)}>
      <Command
        className="palette"
        onClick={(e) => e.stopPropagation()}
        label="Command palette"
      >
        <Command.Input placeholder="Type a command…" autoFocus />
        <Command.List>
          <Command.Empty>No results</Command.Empty>
          <Command.Group heading="Tools">
            {(
              [
                ["select", "Select (V)"],
                ["pan", "Pan (H)"],
                ["zoom", "Zoom"],
                ["measure", "Measure 3D distance"],
                ["line", "Line (L)"],
                ["rect", "Rectangle (R)"],
                ["circle", "Circle (C)"],
                ["arc", "Arc 3-point (A)"],
                ["polyline", "Polyline (P)"],
                ["dimension", "Dimension (D)"],
                ["gdtFrame", "GD&T feature control frame"],
                ["datumTag", "Datum tag"],
                ["move", "Move (M)"],
                ["copy", "Copy"],
                ["rotate", "Rotate"],
                ["mirror", "Mirror (I)"],
                ["offset", "Offset (O)"],
                ["trim", "Trim (T)"],
                ["extend", "Extend (X)"],
                ["group", "Group selection"],
                ["ungroup", "Ungroup selection"],
                ["array", "Rectangular array"],
                ["extrude", "Extrude profile"],
                ["revolve", "Revolve profile"],
                ["fillet", "Fillet solid"],
                ["chamfer", "Chamfer solid"],
                ["pattern", "Pattern solid"],
                ["loft", "Loft sketches"],
                ["sweep", "Sweep profile"],
                ["pipe", "Pipe along path"],
                ["featureMirror", "Mirror solid"],
                ["shell", "Shell solid"],
                ["thicken", "Thicken solid"],
                ["draft", "Draft solid"],
                ["hole", "Hole in solid"],
                ["faceOffset", "Face offset"],
                ["edgeMove", "Edge move"],
                ["imprint", "Imprint sketch on face"],
                ["surface", "Surface (ruled/loft/extrude)"],
                ["fuseAll", "Fuse all bodies"],
                ["cut", "Cut solids"],
                ["fuse", "Fuse solids"],
                ["common", "Common solids"],
                ["union", "Union profiles"],
                ["difference", "Difference profiles"],
                ["intersect", "Intersect profiles"],
                ["xor", "XOR profiles"],
                ["coincident", "Coincident constraint"],
                ["distance", "Distance constraint"],
                ["horizontal", "Horizontal constraint"],
                ["vertical", "Vertical constraint"],
                ["parallel", "Parallel constraint"],
                ["equal", "Equal length constraint"],
                ["angle", "Angle constraint"],
                ["tangent", "Tangent (line–circle)"],
              ] as const
            ).map(([id, label]) => (
              <Command.Item key={id} onSelect={() => run(() => setTool(id))}>
                {label}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Edit">
            <Command.Item onSelect={() => run(undo)}>Undo</Command.Item>
            <Command.Item onSelect={() => run(redo)}>Redo</Command.Item>
            <Command.Item onSelect={() => run(deleteSelected)}>
              Delete selected
            </Command.Item>
          </Command.Group>
          <Command.Group heading="View">
            <Command.Item onSelect={() => run(focusDrawing)}>
              Focus drawing
            </Command.Item>
            <Command.Item onSelect={() => run(() => setTool("sectionSlice"))}>
              Section slice
            </Command.Item>
            <Command.Item onSelect={() => run(() => setTool("explodedView"))}>
              Exploded view
            </Command.Item>
            <Command.Item onSelect={() => run(toggleGrid)}>Toggle grid</Command.Item>
            <Command.Item onSelect={() => run(toggleGridSnap)}>
              Toggle grid snap
            </Command.Item>
            <Command.Item onSelect={() => run(toggleOrtho)}>
              Toggle ortho
            </Command.Item>
          </Command.Group>
          <Command.Group heading="File">
            <Command.Item onSelect={() => run(newDocument)}>New</Command.Item>
            <Command.Item onSelect={() => run(openFile)}>
              Open JSON or DXF…
            </Command.Item>
            <Command.Item onSelect={() => run(() => downloadJson(doc))}>
              Save JSON
            </Command.Item>
            <Command.Item onSelect={() => run(() => downloadSvg(doc))}>
              Export SVG
            </Command.Item>
            <Command.Item onSelect={() => run(() => downloadDxf(doc))}>
              Export DXF
            </Command.Item>
            <Command.Item
              onSelect={() => run(() => void downloadPdf(doc))}
            >
              Export PDF
            </Command.Item>
            <Command.Item
              onSelect={() => run(() => void printDocumentPdf(doc))}
            >
              Print PDF…
            </Command.Item>
            {showCloudProjects && (
              <Command.Item onSelect={() => run(() => setCloudOpen(true))}>
                Cloud projects…
              </Command.Item>
            )}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}
