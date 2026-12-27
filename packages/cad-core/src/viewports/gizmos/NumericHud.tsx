import { useEffect, useRef } from "react";
import type { BlendKind } from "./types";
import type { HudKind } from "./hudState";
import { hudUnitLabel } from "./hudState";

export type NumericHudProps = {
  visible: boolean;
  kind: HudKind;
  text: string;
  unit: "mm" | "deg";
  screen: { x: number; y: number };
  blendMode?: BlendKind;
  onTextChange: (text: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  onBlendChange?: (kind: BlendKind) => void;
};

export function NumericHud(props: NumericHudProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    visible,
    kind,
    text,
    unit,
    screen,
    blendMode,
    onTextChange,
    onCommit,
    onCancel,
    onBlendChange,
  } = props;

  useEffect(() => {
    if (!visible) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [visible, kind]);

  if (!visible) return null;

  const label =
    kind === "radius" ? "R" : kind === "angle" ? "∠" : "Δ";

  return (
    <div
      className="viewport-gizmo-hud"
      style={{ left: screen.x + 14, top: screen.y - 18 }}
      role="dialog"
      aria-label="Numeric input"
    >
      {kind === "radius" && onBlendChange && blendMode ? (
        <div className="viewport-gizmo-hud-pills" role="group" aria-label="Blend">
          <button
            type="button"
            className={blendMode === "fillet" ? "on" : ""}
            onClick={() => onBlendChange("fillet")}
            title="Fillet (F)"
          >
            F
          </button>
          <button
            type="button"
            className={blendMode === "chamfer" ? "on" : ""}
            onClick={() => onBlendChange("chamfer")}
            title="Chamfer (C)"
          >
            C
          </button>
        </div>
      ) : null}
      <span className="viewport-gizmo-hud-label">{label}</span>
      <input
        ref={inputRef}
        className="viewport-gizmo-hud-input"
        value={text}
        inputMode="decimal"
        aria-label={kind === "angle" ? "Angle" : kind === "radius" ? "Radius" : "Distance"}
        onChange={(e) => onTextChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            onCommit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <span className="viewport-gizmo-hud-unit">{hudUnitLabel(unit)}</span>
    </div>
  );
}
