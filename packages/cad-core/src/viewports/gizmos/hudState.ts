/**
 * Floating numeric HUD state machine for gizmo / direct-modeling tools.
 * Type an exact value, Enter commits, Esc cancels. Live drag updates the
 * displayed number until the user starts typing.
 */

export type HudKind = "distance" | "radius" | "angle";
export type HudUnit = "mm" | "deg";
export type HudStatus = "idle" | "active" | "typing";

export type HudState = {
  status: HudStatus;
  kind: HudKind;
  unit: HudUnit;
  liveValue: number;
  /** Raw field while typing; null means “show liveValue”. */
  draftText: string | null;
};

export type HudCommit =
  | { ok: true; value: number }
  | { ok: false; reason: "idle" | "empty" | "invalid" };

const KIND_UNIT: Record<HudKind, HudUnit> = {
  distance: "mm",
  radius: "mm",
  angle: "deg",
};

export function createHudState(kind: HudKind, liveValue = 0): HudState {
  return {
    status: "active",
    kind,
    unit: KIND_UNIT[kind],
    liveValue,
    draftText: null,
  };
}

export function idleHudState(kind: HudKind = "distance"): HudState {
  return {
    status: "idle",
    kind,
    unit: KIND_UNIT[kind],
    liveValue: 0,
    draftText: null,
  };
}

/** Drag updates are ignored once the user is typing an exact value. */
export function updateLiveValue(state: HudState, liveValue: number): HudState {
  if (state.status === "idle") {
    return { ...state, status: "active", liveValue, draftText: null };
  }
  if (state.status === "typing") return state;
  return { ...state, liveValue };
}

export function setDraftText(state: HudState, draftText: string): HudState {
  return {
    ...state,
    status: "typing",
    draftText,
  };
}

const VALUE_CHAR = /[\d.\-eE+]/;

export function typeHudChar(state: HudState, ch: string): HudState {
  if (ch.length !== 1 || !VALUE_CHAR.test(ch)) return state;
  const cur = state.draftText ?? "";
  return {
    ...state,
    status: "typing",
    draftText: cur + ch,
  };
}

export function hudBackspace(state: HudState): HudState {
  if (state.status !== "typing" || state.draftText == null) {
    return { ...state, status: "typing", draftText: "" };
  }
  const next = state.draftText.slice(0, -1);
  return { ...state, draftText: next };
}

export function displayedHudText(state: HudState): string {
  if (state.status === "typing" && state.draftText != null) {
    return state.draftText;
  }
  return formatHudValue(state.liveValue, state.kind);
}

export function formatHudValue(value: number, _kind: HudKind): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 1 : abs >= 10 ? 2 : 3;
  const s = value.toFixed(digits).replace(/\.?0+$/, "");
  return s.length === 0 || s === "-" ? "0" : s;
}

export function parseHudValue(
  text: string,
  kind: HudKind,
): number | null {
  const trimmed = text.trim().replace(/,/g, ".");
  if (trimmed.length === 0 || trimmed === "-" || trimmed === "." || trimmed === "-.") {
    return null;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  if (kind === "radius" && n <= 0) return null;
  if (kind === "distance" && Math.abs(n) < 1e-12) return null;
  if (kind === "angle" && Math.abs(n) < 1e-12) return null;
  return n;
}

export function commitHud(state: HudState): HudCommit {
  if (state.status === "idle") return { ok: false, reason: "idle" };
  if (state.status === "typing") {
    const text = (state.draftText ?? "").trim();
    if (text.length === 0) return { ok: false, reason: "empty" };
    const value = parseHudValue(text, state.kind);
    if (value == null) return { ok: false, reason: "invalid" };
    return { ok: true, value };
  }
  if (state.kind === "radius" && state.liveValue <= 0) {
    return { ok: false, reason: "invalid" };
  }
  if (
    (state.kind === "distance" || state.kind === "angle") &&
    Math.abs(state.liveValue) < 1e-12
  ) {
    return { ok: false, reason: "empty" };
  }
  return { ok: true, value: state.liveValue };
}

export function cancelHud(state: HudState): HudState {
  return idleHudState(state.kind);
}

export function hudUnitLabel(unit: HudUnit): string {
  return unit === "deg" ? "°" : "mm";
}
