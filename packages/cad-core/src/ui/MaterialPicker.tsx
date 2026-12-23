import { useEffect, useMemo, useRef, useState } from "react";
import type { CadMaterial } from "../domain/types";
import {
  filterMaterials,
  formatDensityKgM3,
  formatMassKg,
  groupMaterialsByCategory,
  MATERIAL_CATEGORIES,
} from "../domain/materials";
import { useMessages } from "../i18n";
import { useMaterialLibrary } from "./MaterialLibraryContext";

function categoryLabel(
  category: (typeof MATERIAL_CATEGORIES)[number],
  msg: ReturnType<typeof useMessages>,
): string {
  if (category === "metal") return msg.ui.materialCategoryMetal;
  if (category === "wood") return msg.ui.materialCategoryWood;
  if (category === "polymer") return msg.ui.materialCategoryPolymer;
  if (category === "glass") return msg.ui.materialCategoryGlass;
  if (category === "mineral") return msg.ui.materialCategoryMineral;
  if (category === "elastomer") return msg.ui.materialCategoryElastomer;
  return msg.ui.materialCategoryOther;
}

function Swatch({ color, opacity }: { color: string; opacity?: number }) {
  return (
    <span
      className="material-swatch"
      style={{ background: color, opacity: opacity ?? 1 }}
      aria-hidden
    />
  );
}

export function MaterialPicker({
  assigned,
  onSelect,
  onClose,
}: {
  assigned: CadMaterial | null;
  onSelect: (material: CadMaterial | null) => void;
  onClose: () => void;
}) {
  const msg = useMessages();
  const lib = useMaterialLibrary();
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<CadMaterial[] | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onDoc = (ev: MouseEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) onClose();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const q = query.trim();
  useEffect(() => {
    if (!lib.searchMaterials || !q) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void lib.searchMaterials!(q).then((rows) => {
        if (!cancelled) setRemote(rows);
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [q, lib.searchMaterials]);

  const local = useMemo(
    () => filterMaterials(lib.catalog, query),
    [lib.catalog, query],
  );
  const merged = useMemo(() => {
    if (!q || !remote || remote.length === 0) return local;
    const seen = new Set(local.map((m) => m.id));
    return [...local, ...remote.filter((m) => !seen.has(m.id))];
  }, [local, remote, q]);
  const groups = useMemo(() => groupMaterialsByCategory(merged), [merged]);

  const browseUrl = assigned?.libraryUrl || lib.libraryUrl;
  const browseLabel = lib.libraryLabel?.trim() || msg.ui.materialBrowseLibrary;

  return (
    <div
      ref={rootRef}
      className="material-picker"
      role="dialog"
      aria-label={msg.ui.material}
    >
      <input
        ref={inputRef}
        type="search"
        className="material-picker-search"
        placeholder={msg.ui.materialSearch}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="material-picker-list">
        <button
          type="button"
          className="material-picker-row"
          data-active={!assigned ? "true" : undefined}
          onClick={() => onSelect(null)}
        >
          <span className="material-swatch material-swatch-empty" aria-hidden />
          <span className="material-picker-name">{msg.ui.materialNone}</span>
        </button>
        {groups.map((g) => (
          <div key={g.category} className="material-picker-group">
            <div className="material-picker-group-label">
              {categoryLabel(g.category, msg)}
            </div>
            {g.items.map((m) => (
              <button
                key={m.id}
                type="button"
                className="material-picker-row"
                data-active={assigned?.id === m.id ? "true" : undefined}
                onClick={() => onSelect(m)}
              >
                <Swatch color={m.color} opacity={m.opacity} />
                <span className="material-picker-meta">
                  <span className="material-picker-name">{m.name}</span>
                  {m.densityKgM3 != null && (
                    <span className="material-picker-density">
                      {formatDensityKgM3(m.densityKgM3)}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        ))}
        {merged.length === 0 && (
          <div className="material-picker-empty">{msg.ui.materialNone}</div>
        )}
      </div>
      {browseUrl && (
        <a
          className="material-picker-browse"
          href={browseUrl}
          target="_blank"
          rel="noreferrer"
        >
          {browseLabel} ↗
        </a>
      )}
    </div>
  );
}

export function MaterialRow({
  assigned,
  color,
  colorIsCustom,
  massKg,
  libraryUrl,
  onAssign,
  onColor,
  onResetColor,
}: {
  assigned: CadMaterial | null;
  color: string;
  colorIsCustom: boolean;
  massKg?: number | null;
  libraryUrl?: string;
  onAssign: (material: CadMaterial | null) => void;
  onColor: (hex: string) => void;
  onResetColor: () => void;
}) {
  const msg = useMessages();
  const lib = useMaterialLibrary();
  const [open, setOpen] = useState(false);
  const label = assigned
    ? assigned.name
    : colorIsCustom
      ? msg.ui.materialCustomColor
      : msg.ui.materialNone;
  const browse = assigned?.libraryUrl || libraryUrl || lib.libraryUrl;
  const browseLabel = lib.libraryLabel?.trim() || msg.ui.materialBrowseLibrary;

  return (
    <div className="material-row">
      <div className="material-row-main">
        <button
          type="button"
          className="material-row-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span
            className="material-swatch"
            style={{ background: color, opacity: assigned?.opacity ?? 1 }}
            aria-hidden
          />
          <span className="material-row-name" title={label}>
            {label}
          </span>
        </button>
        <input
          type="color"
          className="swatch-input"
          value={color.startsWith("#") && color.length === 7 ? color : "#6bcf8e"}
          title={msg.ui.color}
          aria-label={msg.ui.color}
          onChange={(e) => onColor(e.target.value)}
        />
      </div>
      {open && (
        <MaterialPicker
          assigned={assigned}
          onSelect={(m) => {
            onAssign(m);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
      <div className="material-row-actions">
        <button
          type="button"
          className="body-color-reset"
          disabled={!assigned}
          onClick={() => onAssign(null)}
        >
          {msg.ui.materialUnlink}
        </button>
        <button
          type="button"
          className="body-color-reset"
          disabled={!colorIsCustom}
          onClick={onResetColor}
        >
          {msg.ui.materialResetColor}
        </button>
      </div>
      {browse && (
        <a
          className="material-row-browse"
          href={browse}
          target="_blank"
          rel="noreferrer"
        >
          {browseLabel} ↗
        </a>
      )}
      {massKg != null && (
        <div className="material-row-mass">
          <span className="material-row-mass-k">{msg.ui.materialMass}</span>
          <span className="material-row-mass-v">{formatMassKg(massKg)}</span>
        </div>
      )}
    </div>
  );
}
