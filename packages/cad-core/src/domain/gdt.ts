/**
 * GD&T feature control frames and datum tags (ISO 1101 / ASME Y14.5 style).
 *
 * Symbol geometry is reconstructed from public descriptions of the
 * characteristic marks — ISO/ASME figure plates are not copied.
 * Optional entities: drawings without them load and render unchanged.
 */

import type {
  DatumTagEntity,
  GdtCharacteristic,
  GdtDatumRef,
  GdtFrameEntity,
  GdtMaterialCondition,
  Vec2,
} from "./types";

export const GDT_CHARACTERISTICS: readonly GdtCharacteristic[] = [
  "straightness",
  "flatness",
  "circularity",
  "cylindricity",
  "profileOfLine",
  "profileOfSurface",
  "angularity",
  "parallelism",
  "perpendicularity",
  "position",
  "concentricity",
  "symmetry",
  "circularRunout",
  "totalRunout",
] as const;

const CHARACTERISTIC_SET = new Set<string>(GDT_CHARACTERISTICS);

/** Default FCF / datum-box height (mm). ISO 3098 3.5 mm lettering × 2. */
export const GDT_HEIGHT_MM = 7;

/** DXF geometric fallback layer — skipped on import so round-trip stays typed. */
export const GDT_FALLBACK_LAYER = "GDT-FALLBACK";

export const DATUM_LETTER_RE = /^[A-Z]{1,2}$/;

export type GdtIssue = {
  code:
    | "unknown-characteristic"
    | "non-positive-value"
    | "not-finite"
    | "invalid-datum-letter"
    | "datum-order"
    | "undefined-datum";
  field?: string;
  message: string;
};

export type GdtSeg = { a: Vec2; b: Vec2 };
export type GdtPoly = { points: Vec2[]; closed: boolean; filled?: boolean };
export type GdtGlyph = { at: Vec2; text: string; height: number; rotationDeg: number };
export type GdtSymbolPath = { cmds: GdtPathCmd[] };

export type GdtPathCmd =
  | { t: "M"; x: number; y: number }
  | { t: "L"; x: number; y: number }
  | { t: "Z" };

export type GdtLayout = {
  segs: GdtSeg[];
  polys: GdtPoly[];
  glyphs: GdtGlyph[];
  symbols: { cmds: GdtPathCmd[]; width: number; height: number }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

export function isGdtCharacteristic(v: unknown): v is GdtCharacteristic {
  return typeof v === "string" && CHARACTERISTIC_SET.has(v);
}

export function frameHeight(e: { heightMm?: number }): number {
  const h = e.heightMm;
  return typeof h === "number" && Number.isFinite(h) && h > 0 ? h : GDT_HEIGHT_MM;
}

export function normalizeDatumLetter(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isDatumLetter(raw: string): boolean {
  return DATUM_LETTER_RE.test(normalizeDatumLetter(raw));
}

export function formatGdtNumber(n: number): string {
  if (!Number.isFinite(n)) return "";
  const rounded = Math.round(n * 1e6) / 1e6;
  if (rounded === 0) return "0";
  const sign = rounded < 0 ? "-" : "";
  const body = Math.abs(rounded)
    .toFixed(6)
    .replace(/\.?0+$/, "");
  return `${sign}${body}`;
}

export function gdtFrameIssues(e: {
  characteristic?: string;
  value: number;
  primary?: GdtDatumRef;
  secondary?: GdtDatumRef;
  tertiary?: GdtDatumRef;
}): GdtIssue[] {
  const issues: GdtIssue[] = [];
  if (!isGdtCharacteristic(e.characteristic)) {
    issues.push({
      code: "unknown-characteristic",
      field: "characteristic",
      message: `Unknown geometric characteristic "${e.characteristic ?? ""}"`,
    });
  }
  if (!Number.isFinite(e.value)) {
    issues.push({
      code: "not-finite",
      field: "value",
      message: "Feature-control-frame tolerance value is not a finite number",
    });
  } else if (e.value <= 0) {
    issues.push({
      code: "non-positive-value",
      field: "value",
      message: "Feature-control-frame tolerance value must be > 0",
    });
  }
  const checkRef = (ref: GdtDatumRef | undefined, field: string) => {
    if (!ref) return;
    if (!isDatumLetter(ref.letter)) {
      issues.push({
        code: "invalid-datum-letter",
        field,
        message: `Datum ${field} "${ref.letter}" is not a 1–2 letter tag`,
      });
    }
  };
  checkRef(e.primary, "primary");
  checkRef(e.secondary, "secondary");
  checkRef(e.tertiary, "tertiary");
  if (e.secondary && !e.primary) {
    issues.push({
      code: "datum-order",
      field: "secondary",
      message: "Secondary datum is set without a primary datum",
    });
  }
  if (e.tertiary && !e.secondary) {
    issues.push({
      code: "datum-order",
      field: "tertiary",
      message: "Tertiary datum is set without a secondary datum",
    });
  }
  return issues;
}

export function datumTagIssues(e: { letter: string }): GdtIssue[] {
  if (isDatumLetter(e.letter)) return [];
  return [
    {
      code: "invalid-datum-letter",
      field: "letter",
      message: `Datum letter "${e.letter}" is not a 1–2 letter tag (A–Z)`,
    },
  ];
}

export function definedDatumLetters(entities: Iterable<{ type: string; letter?: string }>): Set<string> {
  const set = new Set<string>();
  for (const e of entities) {
    if (e.type !== "datumTag" || typeof e.letter !== "string") continue;
    const letter = normalizeDatumLetter(e.letter);
    if (isDatumLetter(letter)) set.add(letter);
  }
  return set;
}

export function undefinedDatumRefs(
  frame: {
    primary?: GdtDatumRef;
    secondary?: GdtDatumRef;
    tertiary?: GdtDatumRef;
  },
  defined: Set<string>,
): GdtIssue[] {
  if (defined.size === 0) return [];
  const issues: GdtIssue[] = [];
  const check = (ref: GdtDatumRef | undefined, field: string) => {
    if (!ref) return;
    const letter = normalizeDatumLetter(ref.letter);
    if (!isDatumLetter(letter)) return;
    if (!defined.has(letter)) {
      issues.push({
        code: "undefined-datum",
        field,
        message: `Datum ${field} "${letter}" has no matching datum tag in the drawing`,
      });
    }
  };
  check(frame.primary, "primary");
  check(frame.secondary, "secondary");
  check(frame.tertiary, "tertiary");
  return issues;
}

type Axes = {
  at: (x: number, y: number) => Vec2;
  rotationDeg: number;
};

function axes(origin: Vec2, rotationDeg: number): Axes {
  const a = (rotationDeg * Math.PI) / 180;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const vx = -uy;
  const vy = ux;
  return {
    rotationDeg,
    at: (x, y) => ({
      x: origin.x + ux * x + vx * y,
      y: origin.y + uy * x + vy * y,
    }),
  };
}

function emptyBounds(): GdtLayout["bounds"] {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

function expand(b: GdtLayout["bounds"], p: Vec2): void {
  b.minX = Math.min(b.minX, p.x);
  b.minY = Math.min(b.minY, p.y);
  b.maxX = Math.max(b.maxX, p.x);
  b.maxY = Math.max(b.maxY, p.y);
}

function boxSegs(ax: Axes, x0: number, y0: number, x1: number, y1: number): GdtSeg[] {
  const p00 = ax.at(x0, y0);
  const p10 = ax.at(x1, y0);
  const p11 = ax.at(x1, y1);
  const p01 = ax.at(x0, y1);
  return [
    { a: p00, b: p10 },
    { a: p10, b: p11 },
    { a: p11, b: p01 },
    { a: p01, b: p00 },
  ];
}

function glyphWidth(text: string, height: number): number {
  return Math.max(height * 0.55, text.length * height * 0.62);
}

function modifierGlyph(mc: GdtMaterialCondition | undefined): string {
  if (mc === "mmc") return "M";
  if (mc === "lmc") return "L";
  return "";
}

function characteristicSymbolCmds(c: GdtCharacteristic): GdtPathCmd[] {
  const circ = (cx: number, cy: number, r: number, n = 24): GdtPathCmd[] => {
    const cmds: GdtPathCmd[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      cmds.push(i === 0 ? { t: "M", x, y } : { t: "L", x, y });
    }
    cmds.push({ t: "Z" });
    return cmds;
  };
  const arrow = (x0: number, y0: number, x1: number, y1: number): GdtPathCmd[] => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const head = 0.12;
    return [
      { t: "M", x: x0, y: y0 },
      { t: "L", x: x1, y: y1 },
      { t: "M", x: x1 - ux * head + px * head * 0.45, y: y1 - uy * head + py * head * 0.45 },
      { t: "L", x: x1, y: y1 },
      { t: "L", x: x1 - ux * head - px * head * 0.45, y: y1 - uy * head - py * head * 0.45 },
    ];
  };

  switch (c) {
    case "straightness":
      return [
        { t: "M", x: 0.12, y: 0.5 },
        { t: "L", x: 0.88, y: 0.5 },
      ];
    case "flatness":
      return [
        { t: "M", x: 0.28, y: 0.22 },
        { t: "L", x: 0.88, y: 0.22 },
        { t: "L", x: 0.72, y: 0.78 },
        { t: "L", x: 0.12, y: 0.78 },
        { t: "Z" },
      ];
    case "circularity":
      return circ(0.5, 0.5, 0.32);
    case "cylindricity":
      return [
        ...circ(0.5, 0.5, 0.26),
        { t: "M", x: 0.18, y: 0.12 },
        { t: "L", x: 0.18, y: 0.88 },
        { t: "M", x: 0.82, y: 0.12 },
        { t: "L", x: 0.82, y: 0.88 },
      ];
    case "profileOfLine":
      return [
        { t: "M", x: 0.14, y: 0.38 },
        { t: "L", x: 0.32, y: 0.72 },
        { t: "L", x: 0.5, y: 0.38 },
        { t: "L", x: 0.68, y: 0.72 },
        { t: "L", x: 0.86, y: 0.38 },
      ];
    case "profileOfSurface":
      return [
        { t: "M", x: 0.14, y: 0.42 },
        { t: "L", x: 0.32, y: 0.78 },
        { t: "L", x: 0.5, y: 0.42 },
        { t: "L", x: 0.68, y: 0.78 },
        { t: "L", x: 0.86, y: 0.42 },
        { t: "M", x: 0.14, y: 0.22 },
        { t: "L", x: 0.86, y: 0.22 },
      ];
    case "angularity":
      return [
        { t: "M", x: 0.16, y: 0.18 },
        { t: "L", x: 0.86, y: 0.18 },
        { t: "M", x: 0.22, y: 0.18 },
        { t: "L", x: 0.78, y: 0.82 },
      ];
    case "parallelism":
      return [
        { t: "M", x: 0.16, y: 0.38 },
        { t: "L", x: 0.84, y: 0.38 },
        { t: "M", x: 0.16, y: 0.62 },
        { t: "L", x: 0.84, y: 0.62 },
      ];
    case "perpendicularity":
      return [
        { t: "M", x: 0.16, y: 0.22 },
        { t: "L", x: 0.84, y: 0.22 },
        { t: "M", x: 0.5, y: 0.22 },
        { t: "L", x: 0.5, y: 0.84 },
      ];
    case "position":
      return [
        ...circ(0.5, 0.5, 0.3),
        { t: "M", x: 0.12, y: 0.5 },
        { t: "L", x: 0.88, y: 0.5 },
        { t: "M", x: 0.5, y: 0.12 },
        { t: "L", x: 0.5, y: 0.88 },
      ];
    case "concentricity":
      return [...circ(0.5, 0.5, 0.18), ...circ(0.5, 0.5, 0.34)];
    case "symmetry":
      return [
        { t: "M", x: 0.22, y: 0.28 },
        { t: "L", x: 0.78, y: 0.28 },
        { t: "M", x: 0.28, y: 0.5 },
        { t: "L", x: 0.72, y: 0.5 },
        { t: "M", x: 0.22, y: 0.72 },
        { t: "L", x: 0.78, y: 0.72 },
      ];
    case "circularRunout":
      return arrow(0.18, 0.22, 0.82, 0.78);
    case "totalRunout":
      return [
        ...arrow(0.16, 0.18, 0.78, 0.72),
        ...arrow(0.28, 0.18, 0.9, 0.72),
      ];
  }
}

function mapSymbol(
  cmds: GdtPathCmd[],
  ax: Axes,
  x0: number,
  y0: number,
  size: number,
): GdtPathCmd[] {
  return cmds.map((cmd) => {
    if (cmd.t === "Z") return cmd;
    const p = ax.at(x0 + cmd.x * size, y0 + cmd.y * size);
    return { t: cmd.t, x: p.x, y: p.y };
  });
}

function compartmentWidth(text: string, H: number, extra = 0): number {
  const pad = H * 0.28;
  return Math.max(H * 0.85, glyphWidth(text, H * 0.55) + pad * 2 + extra);
}

export function gdtFrameLayout(e: GdtFrameEntity): GdtLayout {
  const H = frameHeight(e);
  const ax = axes(e.origin, e.rotationDeg ?? 0);
  const segs: GdtSeg[] = [];
  const polys: GdtPoly[] = [];
  const glyphs: GdtGlyph[] = [];
  const symbols: GdtLayout["symbols"] = [];
  const bounds = emptyBounds();

  const valueText = formatGdtNumber(e.value);
  const mc = modifierGlyph(e.materialCondition);
  const tolText = `${e.diameter ? "Ø" : ""}${valueText}${mc ? ` ${mc}` : ""}`;

  const datums: { ref: GdtDatumRef; field: string }[] = [];
  if (e.primary) datums.push({ ref: e.primary, field: "primary" });
  if (e.secondary) datums.push({ ref: e.secondary, field: "secondary" });
  if (e.tertiary) datums.push({ ref: e.tertiary, field: "tertiary" });

  const widths: number[] = [H];
  widths.push(compartmentWidth(tolText, H, e.materialCondition ? H * 0.15 : 0));
  for (const d of datums) {
    const t = `${d.ref.letter}${d.ref.materialCondition ? " M" : ""}`;
    widths.push(compartmentWidth(t, H, d.ref.materialCondition ? H * 0.1 : 0));
  }

  const totalW = widths.reduce((s, w) => s + w, 0);
  segs.push(...boxSegs(ax, 0, 0, totalW, H));
  let x = 0;
  const xs: number[] = [];
  for (const w of widths) {
    xs.push(x);
    if (x > 0) {
      segs.push({ a: ax.at(x, 0), b: ax.at(x, H) });
    }
    x += w;
  }

  const charPad = H * 0.12;
  symbols.push({
    cmds: mapSymbol(characteristicSymbolCmds(e.characteristic), ax, charPad, charPad, H - charPad * 2),
    width: H,
    height: H,
  });

  const letterH = H * 0.55;
  const rot = e.rotationDeg ?? 0;
  const placeCenter = (cx: number, cy: number, text: string) => {
    glyphs.push({
      at: ax.at(cx, cy),
      text,
      height: letterH,
      rotationDeg: rot,
    });
  };

  const tolX0 = xs[1] ?? H;
  const tolW = widths[1] ?? H;
  let cursor = tolX0 + H * 0.22;
  if (e.diameter) {
    placeCenter(cursor + letterH * 0.35, H * 0.5, "Ø");
    cursor += letterH * 0.85;
  }
  placeCenter(cursor + glyphWidth(valueText, letterH) / 2, H * 0.5, valueText);
  cursor += glyphWidth(valueText, letterH);
  if (e.materialCondition) {
    const mx = tolX0 + tolW - H * 0.38;
    const my = H * 0.5;
    const r = letterH * 0.48;
    const n = 20;
    const ring: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      ring.push(ax.at(mx + Math.cos(a) * r, my + Math.sin(a) * r));
    }
    polys.push({ points: ring, closed: true });
    placeCenter(mx, my, mc);
  }

  datums.forEach((d, i) => {
    const x0 = xs[i + 2] ?? 0;
    const w = widths[i + 2] ?? H;
    const letter = normalizeDatumLetter(d.ref.letter);
    if (d.ref.materialCondition) {
      placeCenter(x0 + w * 0.38, H * 0.5, letter);
      const mx = x0 + w * 0.72;
      const my = H * 0.5;
      const r = letterH * 0.42;
      const n = 18;
      const ring: Vec2[] = [];
      for (let j = 0; j < n; j++) {
        const a = (j / n) * Math.PI * 2;
        ring.push(ax.at(mx + Math.cos(a) * r, my + Math.sin(a) * r));
      }
      polys.push({ points: ring, closed: true });
      placeCenter(mx, my, modifierGlyph(d.ref.materialCondition));
    } else {
      placeCenter(x0 + w / 2, H * 0.5, letter);
    }
  });

  for (const s of segs) {
    expand(bounds, s.a);
    expand(bounds, s.b);
  }
  for (const g of glyphs) expand(bounds, g.at);
  if (!Number.isFinite(bounds.minX)) {
    expand(bounds, e.origin);
  }
  return { segs, polys, glyphs, symbols, bounds };
}

export function datumTagLayout(e: DatumTagEntity): GdtLayout {
  const H = frameHeight(e);
  const ax = axes(e.origin, e.rotationDeg ?? 0);
  const segs: GdtSeg[] = [];
  const polys: GdtPoly[] = [];
  const glyphs: GdtGlyph[] = [];
  const bounds = emptyBounds();
  const triH = H * 0.55;
  const half = triH * 0.58;
  const tip = ax.at(0, 0);
  const bl = ax.at(triH, -half);
  const br = ax.at(triH, half);
  const filled = e.filled !== false;
  if (filled) {
    polys.push({ points: [tip, bl, br], closed: true, filled: true });
  } else {
    segs.push({ a: tip, b: bl }, { a: bl, b: br }, { a: br, b: tip });
  }
  const boxX0 = triH;
  segs.push(...boxSegs(ax, boxX0, -H / 2, boxX0 + H, H / 2));
  glyphs.push({
    at: ax.at(boxX0 + H / 2, 0),
    text: normalizeDatumLetter(e.letter) || "?",
    height: H * 0.55,
    rotationDeg: e.rotationDeg ?? 0,
  });
  for (const s of segs) {
    expand(bounds, s.a);
    expand(bounds, s.b);
  }
  for (const p of polys) {
    for (const pt of p.points) expand(bounds, pt);
  }
  expand(bounds, glyphs[0]!.at);
  return { segs, polys, glyphs, symbols: [], bounds };
}

export function gdtLayout(e: GdtFrameEntity | DatumTagEntity): GdtLayout {
  return e.type === "gdtFrame" ? gdtFrameLayout(e) : datumTagLayout(e);
}

export function distPointToGdt(point: Vec2, layout: GdtLayout): number {
  let best = Infinity;
  const distSeg = (a: Vec2, b: Vec2) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(point.x - a.x, point.y - a.y);
    let t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
  };
  for (const s of layout.segs) best = Math.min(best, distSeg(s.a, s.b));
  for (const p of layout.polys) {
    for (let i = 0; i < p.points.length; i++) {
      const a = p.points[i]!;
      const b = p.points[(i + 1) % p.points.length]!;
      best = Math.min(best, distSeg(a, b));
    }
  }
  const b = layout.bounds;
  if (
    point.x >= b.minX &&
    point.x <= b.maxX &&
    point.y >= b.minY &&
    point.y <= b.maxY
  ) {
    best = Math.min(best, 0);
  }
  return best;
}

function mcCode(mc: GdtMaterialCondition | undefined): string {
  if (mc === "mmc") return "M";
  if (mc === "lmc") return "L";
  return "";
}

function parseMc(ch: string): GdtMaterialCondition | undefined {
  if (ch === "M") return "mmc";
  if (ch === "L") return "lmc";
  return undefined;
}

function encodeRef(ref: GdtDatumRef | undefined): string {
  if (!ref) return "";
  return `${normalizeDatumLetter(ref.letter)}${mcCode(ref.materialCondition)}`;
}

function parseRef(raw: string): GdtDatumRef | undefined {
  const t = raw.trim().toUpperCase();
  if (!t) return undefined;
  const mc = t.endsWith("M") || t.endsWith("L") ? parseMc(t.slice(-1)) : undefined;
  const letter = mc ? t.slice(0, -1) : t;
  if (!isDatumLetter(letter)) return { letter, ...(mc ? { materialCondition: mc } : {}) };
  return mc ? { letter, materialCondition: mc } : { letter };
}

/**
 * Compact, parseable DXF group-1 payload for a TOLERANCE entity.
 * Geometric LINE/TEXT fallback is written separately on GDT-FALLBACK.
 */
export function formatGdtDxfText(e: GdtFrameEntity | DatumTagEntity): string {
  if (e.type === "datumTag") {
    const h = frameHeight(e);
    const filled = e.filled === false ? "0" : "1";
    return `DATUM|${normalizeDatumLetter(e.letter)}|${formatGdtNumber(h)}|${filled}`;
  }
  const h = frameHeight(e);
  const diam = e.diameter ? "D" : "";
  const mc = mcCode(e.materialCondition);
  const tol = `${diam}${formatGdtNumber(e.value)}${mc}`;
  const parts = [
    "FCF",
    e.characteristic,
    tol,
    encodeRef(e.primary),
    encodeRef(e.secondary),
    encodeRef(e.tertiary),
    formatGdtNumber(h),
  ];
  return parts.join("|");
}

const ACAD_GDT: Record<string, GdtCharacteristic> = {
  a: "angularity",
  b: "perpendicularity",
  c: "flatness",
  d: "profileOfSurface",
  e: "circularity",
  f: "parallelism",
  g: "cylindricity",
  h: "circularRunout",
  i: "totalRunout",
  j: "position",
  k: "concentricity",
  l: "symmetry",
  t: "profileOfLine",
  u: "straightness",
};

export type ParsedGdtDxf = {
  kind: "gdtFrame" | "datumTag";
  characteristic?: GdtCharacteristic;
  value?: number;
  diameter?: boolean;
  materialCondition?: GdtMaterialCondition;
  primary?: GdtDatumRef;
  secondary?: GdtDatumRef;
  tertiary?: GdtDatumRef;
  letter?: string;
  heightMm?: number;
  filled?: boolean;
};

export function parseGdtDxfText(raw: string | undefined): ParsedGdtDxf | undefined {
  if (raw == null) return undefined;
  const text = raw.trim();
  if (!text) return undefined;

  if (text.startsWith("DATUM|")) {
    const bits = text.split("|");
    const letter = normalizeDatumLetter(bits[1] ?? "");
    const heightMm = bits[2] ? Number(bits[2]) : undefined;
    const filled = bits[3] === "0" ? false : true;
    return {
      kind: "datumTag",
      letter,
      ...(Number.isFinite(heightMm) ? { heightMm } : {}),
      ...(filled ? {} : { filled: false }),
    };
  }

  if (text.startsWith("FCF|")) {
    const bits = text.split("|");
    const characteristic = isGdtCharacteristic(bits[1]) ? bits[1] : undefined;
    const tol = bits[2] ?? "";
    const diameter = tol.startsWith("D") || tol.startsWith("Ø");
    const body = diameter ? tol.slice(1) : tol;
    const mc = body.endsWith("M") || body.endsWith("L") ? parseMc(body.slice(-1)) : undefined;
    const numStr = mc ? body.slice(0, -1) : body;
    const value = Number(numStr.replace(/,/g, "."));
    const heightMm = bits[6] ? Number(bits[6]) : undefined;
    return {
      kind: "gdtFrame",
      characteristic,
      value,
      ...(diameter ? { diameter: true } : {}),
      ...(mc ? { materialCondition: mc } : {}),
      ...(parseRef(bits[3] ?? "") ? { primary: parseRef(bits[3] ?? "") } : {}),
      ...(parseRef(bits[4] ?? "") ? { secondary: parseRef(bits[4] ?? "") } : {}),
      ...(parseRef(bits[5] ?? "") ? { tertiary: parseRef(bits[5] ?? "") } : {}),
      ...(Number.isFinite(heightMm) ? { heightMm } : {}),
    };
  }

  const gdt = text.match(/\{\\Fgdt;([a-z])\}/i);
  if (gdt) {
    const characteristic = ACAD_GDT[gdt[1]!.toLowerCase()];
    const parts = text.split(/%%v/i).map((s) => s.replace(/\{\\Fgdt;([a-z])\}/gi, "").trim());
    const tolRaw = (parts[1] ?? "").replace(/\{\\Fgdt;n\}/gi, "D");
    const diameter = /[ØDd]/.test(tolRaw) || /\\Fgdt;n/i.test(text);
    const mcMatch = text.match(/\{\\Fgdt;([ml])\}/i);
    const materialCondition =
      mcMatch?.[1]?.toLowerCase() === "m"
        ? "mmc"
        : mcMatch?.[1]?.toLowerCase() === "l"
          ? "lmc"
          : undefined;
    const num = Number((tolRaw.replace(/[ØDdML]/gi, "").match(/[0-9]+(?:\.[0-9]+)?/) ?? [""])[0]);
    const datums = parts.slice(2).map((p) => parseRef(p.replace(/\{\\Fgdt;[ml]\}/gi, "").trim()));
    return {
      kind: "gdtFrame",
      characteristic,
      value: num,
      ...(diameter ? { diameter: true } : {}),
      ...(materialCondition ? { materialCondition } : {}),
      ...(datums[0] ? { primary: datums[0] } : {}),
      ...(datums[1] ? { secondary: datums[1] } : {}),
      ...(datums[2] ? { tertiary: datums[2] } : {}),
    };
  }

  return undefined;
}

export function defaultGdtFrame(
  origin: Vec2,
  layerId: string,
  id: string,
): GdtFrameEntity {
  return {
    id,
    layerId,
    type: "gdtFrame",
    origin,
    characteristic: "position",
    value: 0.1,
    heightMm: GDT_HEIGHT_MM,
  };
}

export function defaultDatumTag(
  origin: Vec2,
  layerId: string,
  id: string,
  letter = "A",
): DatumTagEntity {
  return {
    id,
    layerId,
    type: "datumTag",
    origin,
    letter: isDatumLetter(letter) ? normalizeDatumLetter(letter) : "A",
    heightMm: GDT_HEIGHT_MM,
  };
}

export function pathCmdsToD(cmds: GdtPathCmd[], flipY: boolean): string {
  const parts: string[] = [];
  for (const c of cmds) {
    if (c.t === "Z") {
      parts.push("Z");
      continue;
    }
    const y = flipY ? -c.y : c.y;
    parts.push(`${c.t}${c.x} ${y}`);
  }
  return parts.join(" ");
}
