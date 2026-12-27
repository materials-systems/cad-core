import { Grid3x3, Magnet } from "lucide-react";
import type { LineStyle } from "../domain/types";
import { StatusBarSlot } from "../core";
import { useMessages } from "../i18n";
import { useCadStore } from "../store/cadStore";
import { snapKindLabel } from "../viewport/snap";
import {
  ChromeMenu,
  ChromeMenuItem,
  ChromeMenuLabel,
  ViewportChromeHost,
} from "./ChromeMenu";

export function StatusBar() {
  const cursor = useCadStore((s) => s.cursorWorld);
  const snap = useCadStore((s) => s.snap);
  const scale = useCadStore((s) => s.viewport.scale);
  const tool = useCadStore((s) => s.activeTool);
  const ortho = useCadStore((s) => s.ortho);
  const gridSnap = useCadStore((s) => s.gridSnap);
  const objectSnap = useCadStore((s) => s.objectSnap);
  const showGrid = useCadStore((s) => s.showGrid);
  const selectedIds = useCadStore((s) => s.selectedIds);
  const doc = useCadStore((s) => s.doc);
  const statusMessage = useCadStore((s) => s.statusMessage);
  const entityCount = doc.entityOrder.length;
  const toggleOrtho = useCadStore((s) => s.toggleOrtho);
  const toggleGridSnap = useCadStore((s) => s.toggleGridSnap);
  const toggleObjectSnap = useCadStore((s) => s.toggleObjectSnap);
  const toggleGrid = useCadStore((s) => s.toggleGrid);
  const setEntityLineStyle = useCadStore((s) => s.setEntityLineStyle);
  const kernel3dBackend = useCadStore((s) => s.kernel3dBackend);
  const setKernel3dBackend = useCadStore((s) => s.setKernel3dBackend);
  const msg = useMessages();

  const selStyle: LineStyle | null =
    selectedIds.length > 0
      ? (doc.entities[selectedIds[0]!]?.lineStyle ?? "solid")
      : null;

  const toolLabel = msg.tools[tool]?.label ?? tool;
  const shortStatus = statusMessage?.trim()
    ? statusMessage
    : toolLabel;

  const aidsOn = objectSnap || gridSnap || showGrid || ortho;

  return (
    <footer className="status-bar">
      <ViewportChromeHost className="status-bar-chrome-host" />
      <div className="status-bar-meta">
      <span className="status-bar-msg" title={shortStatus}>
        {shortStatus}
      </span>
      <span className="coords">
        {cursor
          ? `${cursor.x.toFixed(2)}, ${cursor.y.toFixed(2)}`
          : "—, —"}
      </span>
      <span
        className={snap && snap.kind !== "grid" ? "snap-hot" : undefined}
        title={snap ? snapKindLabel(snap.kind) : undefined}
      >
        {snap && snap.kind !== "grid" ? snapKindLabel(snap.kind) : null}
      </span>
      <span title={msg.ui.zoom}>{(scale * 100).toFixed(0)}%</span>
      {selStyle && (
        <div className="aid-toggles line-style-toggles">
          {(
            [
              ["solid", "—"],
              ["dashed", "- -"],
              ["center", "-·-"],
            ] as const
          ).map(([style, label]) => (
            <button
              key={style}
              type="button"
              className={selStyle === style ? "aid on" : "aid"}
              title={`${msg.ui.lineStyle}: ${style}`}
              onClick={() => setEntityLineStyle(selectedIds, style)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <label className="status-bar-kernel" title={msg.ui.kernel3dBackendHint}>
        <span className="status-bar-kernel-label">{msg.ui.kernel3dBackend}</span>
        <select
          aria-label={msg.ui.kernel3dBackend}
          value={kernel3dBackend}
          onChange={(e) =>
            setKernel3dBackend(
              e.target.value === "rust-3d" ? "rust-3d" : "occt",
            )
          }
        >
          <option value="occt">{msg.ui.kernel3dBackendOcct}</option>
          <option value="rust-3d">{msg.ui.kernel3dBackendRust}</option>
        </select>
      </label>
      <ChromeMenu
        id="aids"
        label={msg.ui.chromeAids}
        icon={<Magnet size={14} />}
        active={aidsOn}
      >
        <ChromeMenuItem
          icon={<Magnet size={14} />}
          label={msg.ui.osnap}
          active={objectSnap}
          title={msg.ui.objectSnap}
          keepOpen
          onSelect={toggleObjectSnap}
        />
        <ChromeMenuItem
          label={msg.ui.snap}
          active={gridSnap}
          title={msg.ui.gridSnap}
          keepOpen
          onSelect={toggleGridSnap}
        />
        <ChromeMenuItem
          icon={<Grid3x3 size={14} />}
          label={msg.ui.grid}
          active={showGrid}
          title={msg.ui.showGrid}
          keepOpen
          onSelect={toggleGrid}
        />
        <ChromeMenuItem
          label={msg.ui.ortho}
          active={ortho}
          title={msg.ui.orthoHint}
          keepOpen
          onSelect={toggleOrtho}
        />
        <ChromeMenuLabel>
          {entityCount} {msg.ui.entities}
        </ChromeMenuLabel>
      </ChromeMenu>
      <StatusBarSlot />
      </div>
    </footer>
  );
}
