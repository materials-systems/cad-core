import { parseToleranceFromDimensionText } from "../domain/dimensionTolerance";
import {
  GDT_FALLBACK_LAYER,
  GDT_HEIGHT_MM,
  isGdtCharacteristic,
  parseGdtDxfText,
} from "../domain/gdt";
import { DEFAULT_LAYER_COLOR, addEntity, createDefaultDocument } from "../domain/document";
import { newId } from "../domain/ids";
import { DIM_OFFSET_MM } from "../domain/dimensionDraw";
import type {
  CadDocument,
  CadEntity,
  CadLayer,
  LineStyle,
  PolylineVertex,
  Vec2,
} from "../domain/types";
import {
  allValues,
  firstValue,
  groupPolylines,
  headerVars,
  isBinaryDxf,
  pairInt,
  pairNum,
  parseDxfPairs,
  recordType,
  sectionPairs,
  splitRecords,
  xyPoints,
  type DxfPair,
} from "./dxfParse";

export type DxfSkipCount = { type: string; count: number };

export type DxfImportResult = {
  document: CadDocument;
  format: "dxf";
  skipped: DxfSkipCount[];
  notes: string[];
};

export type DxfImportOptions = {
  name?: string;
};

type InsertXform = {
  insX: number;
  insY: number;
  baseX: number;
  baseY: number;
  sx: number;
  sy: number;
  rotDeg: number;
};

type BlockDef = {
  name: string;
  baseX: number;
  baseY: number;
  records: DxfPair[][];
};

type LayerInfo = {
  name: string;
  color: string;
  visible: boolean;
  lineStyle: LineStyle;
};

const ACI: Record<number, string> = {
  1: "#ff0000",
  2: "#ffff00",
  3: "#00ff00",
  4: "#00ffff",
  5: "#0000ff",
  6: "#ff00ff",
  7: DEFAULT_LAYER_COLOR,
  8: "#808080",
  9: "#c0c0c0",
};

const MAPPED_TYPES = new Set([
  "LINE",
  "CIRCLE",
  "ARC",
  "LWPOLYLINE",
  "POLYLINE",
  "SPLINE",
  "TEXT",
  "MTEXT",
  "DIMENSION",
  "TOLERANCE",
  "INSERT",
  "ELLIPSE",
  "VERTEX",
  "SEQEND",
  "ENDBLK",
  "BLOCK",
  "ATTDEF",
  "ATTRIB",
]);

export function formatDxfSkipReport(
  skipped: DxfSkipCount[],
  notes: string[] = [],
): string {
  const parts: string[] = [];
  if (skipped.length) {
    const detail = skipped.map((s) => `${s.type}×${s.count}`).join(", ");
    const n = skipped.reduce((sum, s) => sum + s.count, 0);
    parts.push(`Skipped ${n} DXF ${n === 1 ? "entity" : "entities"}: ${detail}`);
  }
  parts.push(...notes);
  return parts.join(" · ");
}

export function importDxf(raw: string, opts: DxfImportOptions = {}): DxfImportResult {
  if (isBinaryDxf(raw)) {
    throw new Error(
      "Binary DXF is not supported. Save as ASCII DXF, or convert DWG to ASCII DXF with an outside converter.",
    );
  }
  const pairs = parseDxfPairs(raw);
  if (pairs.length < 2) {
    throw new Error("Not an ASCII DXF file");
  }
  const hasEof = pairs.some(
    (p) => p.code === 0 && p.value.trim().toUpperCase() === "EOF",
  );
  const hasSection = pairs.some(
    (p) => p.code === 0 && p.value.trim().toUpperCase() === "SECTION",
  );
  if (!hasSection && !hasEof) {
    throw new Error("Not an ASCII DXF file");
  }

  const notes: string[] = [];
  const skipMap = new Map<string, number>();
  const skip = (type: string) => {
    skipMap.set(type, (skipMap.get(type) ?? 0) + 1);
  };

  const scale = unitsScale(headerVars(sectionPairs(pairs, "HEADER")), notes);

  const layerInfos = parseLayerTable(sectionPairs(pairs, "TABLES"));
  const linetypes = parseLinetypeTable(sectionPairs(pairs, "TABLES"));
  const blocks = parseBlocks(sectionPairs(pairs, "BLOCKS"));

  const name = sourceName(opts.name);
  let doc = createDefaultDocument(name);
  doc = {
    ...doc,
    layers: [],
    entities: {},
    entityOrder: [],
  };

  const layerIds = new Map<string, string>();
  const ensureLayer = (layerName: string, info?: LayerInfo): string => {
    const key = layerName || "0";
    const existing = layerIds.get(key);
    if (existing) return existing;
    const meta = info ?? layerInfos.get(key);
    const layer: CadLayer = {
      id: newId("layer"),
      name: key,
      color: meta?.color ?? DEFAULT_LAYER_COLOR,
      visible: meta?.visible ?? true,
      locked: false,
      strokeWidthMm: 0.25,
      plane: "top",
      offsetZMm: 0,
    };
    layerIds.set(key, layer.id);
    doc = { ...doc, layers: [...doc.layers, layer] };
    return layer.id;
  };

  for (const [lname, info] of layerInfos) {
    ensureLayer(lname, info);
  }
  if (doc.layers.length === 0) ensureLayer("0");

  const entityRecords = entityRecordsOf(pairs, blocks);
  const ctx: MapCtx = {
    doc,
    ensureLayer,
    linetypes,
    layerInfos,
    blocks,
    skip,
    scale,
    notes,
    insertDepth: 0,
  };
  for (const rec of entityRecords) {
    ctx.doc = addRecords(ctx, rec, identityXform());
  }
  doc = ctx.doc;
  if (doc.layers.length === 0) {
    doc = createDefaultDocument(name);
  }

  const skipped = [...skipMap.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => a.type.localeCompare(b.type));

  return { document: doc, format: "dxf", skipped, notes };
}

type MapCtx = {
  doc: CadDocument;
  ensureLayer: (name: string, info?: LayerInfo) => string;
  linetypes: Map<string, LineStyle>;
  layerInfos: Map<string, LayerInfo>;
  blocks: Map<string, BlockDef>;
  skip: (type: string) => void;
  scale: number;
  notes: string[];
  insertDepth: number;
};

function identityXform(): InsertXform {
  return { insX: 0, insY: 0, baseX: 0, baseY: 0, sx: 1, sy: 1, rotDeg: 0 };
}

function sourceName(filename?: string): string {
  if (!filename) return "Imported DXF";
  const base = filename.replace(/^.*[/\\]/, "").replace(/\.dxf$/i, "");
  return base || "Imported DXF";
}

function unitsScale(header: Map<string, DxfPair>, notes: string[]): number {
  const v = header.get("$INSUNITS");
  const n = v ? pairInt(v.value) : 4;
  // DXF $INSUNITS: 1=in, 2=ft, 4=mm, 5=cm, 6=m. cad-core is millimetres.
  if (n === 4 || n === 0) return 1;
  if (n === 1) return 25.4;
  if (n === 2) return 25.4 * 12;
  if (n === 5) return 10;
  if (n === 6) return 1000;
  notes.push(
    `Could not convert $INSUNITS=${n}; treating coordinates as millimetres`,
  );
  return 1;
}

function parseLayerTable(tables: DxfPair[]): Map<string, LayerInfo> {
  const map = new Map<string, LayerInfo>();
  const records = splitRecords(tables);
  let inLayer = false;
  for (const rec of records) {
    const t = recordType(rec);
    if (t === "TABLE") {
      inLayer = (firstValue(rec, 2) ?? "").trim().toUpperCase() === "LAYER";
      continue;
    }
    if (t === "ENDTAB") {
      inLayer = false;
      continue;
    }
    if (!inLayer || t !== "LAYER") continue;
    const name = (firstValue(rec, 2) ?? "0").trim() || "0";
    const flags = pairInt(firstValue(rec, 70) ?? "0");
    const colorCode = pairInt(firstValue(rec, 62) ?? "7");
    const off = colorCode < 0 || (flags & 1) !== 0;
    map.set(name, {
      name,
      color: aciColor(Math.abs(colorCode)),
      visible: !off,
      lineStyle: lineStyleFromDxf(firstValue(rec, 6)),
    });
  }
  return map;
}

function parseLinetypeTable(tables: DxfPair[]): Map<string, LineStyle> {
  const map = new Map<string, LineStyle>();
  const records = splitRecords(tables);
  let inLt = false;
  for (const rec of records) {
    const t = recordType(rec);
    if (t === "TABLE") {
      inLt = (firstValue(rec, 2) ?? "").trim().toUpperCase() === "LTYPE";
      continue;
    }
    if (t === "ENDTAB") {
      inLt = false;
      continue;
    }
    if (!inLt || t !== "LTYPE") continue;
    const name = (firstValue(rec, 2) ?? "").trim();
    if (name) map.set(name.toUpperCase(), lineStyleFromDxf(name));
  }
  return map;
}

function parseBlocks(blockSection: DxfPair[]): Map<string, BlockDef> {
  const map = new Map<string, BlockDef>();
  const records = groupPolylines(splitRecords(blockSection));
  let current: BlockDef | null = null;
  for (const rec of records) {
    const t = recordType(rec);
    if (t === "BLOCK") {
      const name = (firstValue(rec, 2) ?? firstValue(rec, 3) ?? "").trim();
      const pts = xyPoints(rec);
      current = {
        name,
        baseX: pts[0]?.x ?? 0,
        baseY: pts[0]?.y ?? 0,
        records: [],
      };
      continue;
    }
    if (t === "ENDBLK") {
      if (current) map.set(current.name.toUpperCase(), current);
      current = null;
      continue;
    }
    if (current) current.records.push(rec);
  }
  return map;
}

function entityRecordsOf(
  pairs: DxfPair[],
  blocks: Map<string, BlockDef>,
): DxfPair[][] {
  const fromEntities = groupPolylines(
    splitRecords(sectionPairs(pairs, "ENTITIES")),
  ).filter((r) => {
    const t = recordType(r);
    return t && t !== "ENDSEC" && t !== "EOF";
  });
  if (fromEntities.length > 0) return fromEntities;
  for (const key of ["*MODEL_SPACE", "*MODELSPACE"]) {
    const b = blocks.get(key);
    if (b && b.records.length) return b.records;
  }
  return fromEntities;
}

function addRecords(
  ctx: MapCtx,
  rec: DxfPair[],
  xf: InsertXform,
): CadDocument {
  const type = recordType(rec);
  if (!type || type === "ENDSEC" || type === "EOF") return ctx.doc;
  if (type === "INSERT") {
    explodeInsert(ctx, rec, xf);
    return ctx.doc;
  }
  const layerName = (firstValue(rec, 8) ?? "0").trim() || "0";
  if (layerName.toUpperCase() === GDT_FALLBACK_LAYER) {
    return ctx.doc;
  }
  const mapped = mapEntity(ctx, rec, xf);
  if (mapped) {
    ctx.doc = addEntity(ctx.doc, mapped);
    return ctx.doc;
  }
  if (type === "VERTEX" || type === "SEQEND" || type === "ATTRIB") {
    return ctx.doc;
  }
  if (!MAPPED_TYPES.has(type) || type === "ATTDEF") {
    ctx.skip(type);
  } else {
    ctx.skip(type);
  }
  return ctx.doc;
}

function explodeInsert(ctx: MapCtx, rec: DxfPair[], parent: InsertXform): void {
  if (ctx.insertDepth > 16) {
    ctx.skip("INSERT");
    ctx.notes.push("Stopped exploding nested INSERT (depth limit)");
    return;
  }
  const blockName = (firstValue(rec, 2) ?? "").trim();
  const block = ctx.blocks.get(blockName.toUpperCase());
  if (!block) {
    ctx.skip("INSERT");
    ctx.notes.push(`INSERT skipped: block "${blockName || "?"}" not found`);
    return;
  }
  const ins = xyPoints(rec)[0] ?? { x: 0, y: 0 };
  const sx = firstValue(rec, 41) != null ? pairNum(firstValue(rec, 41)!) : 1;
  const sy = firstValue(rec, 42) != null ? pairNum(firstValue(rec, 42)!) : sx;
  const rot = firstValue(rec, 50) != null ? pairNum(firstValue(rec, 50)!) : 0;
  const child: InsertXform = composeXform(parent, {
    insX: ins.x,
    insY: ins.y,
    baseX: block.baseX,
    baseY: block.baseY,
    sx,
    sy,
    rotDeg: rot,
  });
  ctx.insertDepth += 1;
  for (const inner of block.records) {
    addRecords(ctx, inner, child);
  }
  ctx.insertDepth -= 1;
}

function composeXform(parent: InsertXform, child: InsertXform): InsertXform {
  const p = applyXform(
    { x: child.insX - child.baseX, y: child.insY - child.baseY },
    { ...parent, baseX: 0, baseY: 0, insX: 0, insY: 0 },
  );
  return {
    insX: p.x + parent.insX,
    insY: p.y + parent.insY,
    baseX: child.baseX,
    baseY: child.baseY,
    sx: parent.sx * child.sx,
    sy: parent.sy * child.sy,
    rotDeg: parent.rotDeg + child.rotDeg,
  };
}

function applyXform(p: Vec2, xf: InsertXform): Vec2 {
  const x = (p.x - xf.baseX) * xf.sx;
  const y = (p.y - xf.baseY) * xf.sy;
  const ang = (xf.rotDeg * Math.PI) / 180;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return {
    x: x * c - y * s + xf.insX,
    y: x * s + y * c + xf.insY,
  };
}

function mapEntity(
  ctx: MapCtx,
  rec: DxfPair[],
  xf: InsertXform,
): CadEntity | null {
  const type = recordType(rec);
  const s = ctx.scale;
  const scaled = (p: Vec2): Vec2 => applyXform({ x: p.x * s, y: p.y * s }, {
    ...xf,
    insX: xf.insX * s,
    insY: xf.insY * s,
    baseX: xf.baseX * s,
    baseY: xf.baseY * s,
  });
  const layerName = (firstValue(rec, 8) ?? "0").trim() || "0";
  const layerId = ctx.ensureLayer(layerName);
  const ltName = firstValue(rec, 6)?.trim();
  const lineStyle = entityLineStyle(ltName, ctx, layerName);
  const base = {
    id: newId("ent"),
    layerId,
    ...(lineStyle ? { lineStyle } : {}),
  };

  if (type === "LINE") {
    const start = pointCodes(rec, 10, 20);
    const end = pointCodes(rec, 11, 21);
    if (!start || !end) {
      ctx.skip("LINE");
      return null;
    }
    return { ...base, type: "line", start: scaled(start), end: scaled(end) };
  }

  if (type === "CIRCLE") {
    const center = pointCodes(rec, 10, 20);
    const r = pairNum(firstValue(rec, 40) ?? "0") * s;
    if (!center || r <= 0) {
      ctx.skip("CIRCLE");
      return null;
    }
    const uniform = Math.abs(Math.abs(xf.sx) - Math.abs(xf.sy)) < 1e-9;
    const rot90 = Math.abs(((xf.rotDeg % 180) + 180) % 180) < 1e-6
      || Math.abs((((xf.rotDeg % 180) + 180) % 180) - 180) < 1e-6;
    if (!uniform) {
      if (Math.abs(xf.rotDeg % 90) > 1e-3) {
        ctx.skip("CIRCLE");
        ctx.notes.push("Skipped rotated non-uniform INSERT of CIRCLE (no matching entity)");
        return null;
      }
      const rx = r * Math.abs(xf.sx);
      const ry = r * Math.abs(xf.sy);
      return {
        ...base,
        type: "ellipse",
        center: scaled(center),
        radiusX: rot90 && Math.abs(xf.rotDeg % 180 - 90) < 1e-3 ? ry : rx,
        radiusY: rot90 && Math.abs(xf.rotDeg % 180 - 90) < 1e-3 ? rx : ry,
      };
    }
    return {
      ...base,
      type: "circle",
      center: scaled(center),
      radius: r * Math.abs(xf.sx),
    };
  }

  if (type === "ARC") {
    const center = pointCodes(rec, 10, 20);
    const r = pairNum(firstValue(rec, 40) ?? "0") * s;
    const startDeg = pairNum(firstValue(rec, 50) ?? "0");
    const endDeg = pairNum(firstValue(rec, 51) ?? "0");
    if (!center || r <= 0) {
      ctx.skip("ARC");
      return null;
    }
    if (Math.abs(Math.abs(xf.sx) - Math.abs(xf.sy)) > 1e-6) {
      ctx.skip("ARC");
      ctx.notes.push("Skipped non-uniform INSERT of ARC (no matching entity)");
      return null;
    }
    const toRad = (d: number) => ((d + xf.rotDeg) * Math.PI) / 180;
    return {
      ...base,
      type: "arc",
      center: scaled(center),
      radius: r * Math.abs(xf.sx),
      startAngle: toRad(startDeg),
      endAngle: toRad(endDeg),
      ccw: true,
    };
  }

  if (type === "LWPOLYLINE") {
    return mapLwPolyline(ctx, rec, base, scaled, xf);
  }

  if (type === "POLYLINE") {
    return mapPolyline(ctx, rec, base, scaled);
  }

  if (type === "SPLINE") {
    return mapSpline(ctx, rec, base, scaled);
  }

  if (type === "TEXT") {
    return mapText(ctx, rec, base, scaled, xf, s);
  }

  if (type === "MTEXT") {
    return mapMtext(ctx, rec, base, scaled, xf, s);
  }

  if (type === "DIMENSION") {
    return mapDimension(ctx, rec, base, scaled, s);
  }

  if (type === "TOLERANCE") {
    return mapTolerance(ctx, rec, base, scaled, xf, s);
  }

  if (type === "ELLIPSE") {
    return mapEllipse(ctx, rec, base, scaled, s, xf);
  }

  return null;
}

function mapLwPolyline(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  xf: InsertXform,
): CadEntity | null {
  const flags = pairInt(firstValue(rec, 70) ?? "0");
  const vertices = lwVertices(rec).map((v) => {
    const p = scaled(v);
    return { x: p.x, y: p.y, bulge: v.bulge } satisfies PolylineVertex;
  });
  if (vertices.length < 2) {
    ctx.skip("LWPOLYLINE");
    return null;
  }
  if (Math.abs(Math.abs(xf.sx) - Math.abs(xf.sy)) > 1e-6) {
    for (const v of vertices) delete v.bulge;
  }
  return {
    ...base,
    type: "polyline",
    vertices,
    closed: (flags & 1) !== 0,
  };
}

function lwVertices(rec: DxfPair[]): PolylineVertex[] {
  const verts: PolylineVertex[] = [];
  let cur: PolylineVertex | null = null;
  for (const p of rec) {
    if (p.code === 10) {
      if (cur) verts.push(cur);
      cur = { x: pairNum(p.value), y: 0 };
    } else if (p.code === 20 && cur) {
      cur.y = pairNum(p.value);
    } else if (p.code === 42 && cur) {
      const b = pairNum(p.value);
      if (Math.abs(b) > 1e-12) cur.bulge = b;
    }
  }
  if (cur) verts.push(cur);
  return verts;
}

function mapPolyline(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
): CadEntity | null {
  const flags = pairInt(firstValue(rec, 70) ?? "0");
  if (flags & 8 || flags & 16 || flags & 64) {
    ctx.skip("POLYLINE");
    ctx.notes.push("Skipped 3D / mesh POLYLINE (no matching entity)");
    return null;
  }
  const verts: PolylineVertex[] = [];
  const parts = splitRecords(rec);
  for (const part of parts) {
    if (recordType(part) !== "VERTEX") continue;
    const vflags = pairInt(firstValue(part, 70) ?? "0");
    if (vflags & 8 || vflags & 16 || vflags & 64) continue;
    const pt = pointCodes(part, 10, 20);
    if (!pt) continue;
    const p = scaled(pt);
    const bulgeRaw = firstValue(part, 42);
    const bulge = bulgeRaw != null ? pairNum(bulgeRaw) : 0;
    verts.push(
      Math.abs(bulge) > 1e-12
        ? { x: p.x, y: p.y, bulge }
        : { x: p.x, y: p.y },
    );
  }
  if (verts.length < 2) {
    ctx.skip("POLYLINE");
    return null;
  }
  return {
    ...base,
    type: "polyline",
    vertices: verts,
    closed: (flags & 1) !== 0,
  };
}

function mapSpline(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
): CadEntity | null {
  const flags = pairInt(firstValue(rec, 70) ?? "0");
  const fit = xyPoints(rec, 11, 21).map(scaled);
  const ctrl = xyPoints(rec, 10, 20).map(scaled);
  const pts = fit.length >= 2 ? fit : ctrl;
  if (pts.length < 2) {
    ctx.skip("SPLINE");
    return null;
  }
  return {
    ...base,
    type: "spline",
    controlPoints: pts,
    closed: (flags & 1) !== 0,
  };
}

function mapText(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  xf: InsertXform,
  s: number,
): CadEntity | null {
  const origin = pointCodes(rec, 10, 20);
  const content = unescapeDxfText(firstValue(rec, 1) ?? "");
  const height = pairNum(firstValue(rec, 40) ?? "2.5") * s * Math.abs(xf.sy);
  if (!origin || !content) {
    ctx.skip("TEXT");
    return null;
  }
  const rot = pairNum(firstValue(rec, 50) ?? "0") + xf.rotDeg;
  return {
    ...base,
    type: "text",
    origin: scaled(origin),
    content,
    heightMm: height > 0 ? height : 2.5,
    ...(Math.abs(rot) > 1e-9 ? { rotationDeg: rot } : {}),
  };
}

function mapMtext(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  xf: InsertXform,
  s: number,
): CadEntity | null {
  const origin = pointCodes(rec, 10, 20);
  const extra = allValues(rec, 3).join("");
  const raw = extra + (firstValue(rec, 1) ?? "");
  const content = stripMtextFormat(unescapeDxfText(raw));
  const height = pairNum(firstValue(rec, 40) ?? "2.5") * s * Math.abs(xf.sy);
  if (!origin || !content) {
    ctx.skip("MTEXT");
    return null;
  }
  const rot = pairNum(firstValue(rec, 50) ?? "0") + xf.rotDeg;
  return {
    ...base,
    type: "text",
    origin: scaled(origin),
    content,
    heightMm: height > 0 ? height : 2.5,
    ...(Math.abs(rot) > 1e-9 ? { rotationDeg: rot } : {}),
  };
}

function mapDimension(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  s: number,
): CadEntity | null {
  const flags = pairInt(firstValue(rec, 70) ?? "0");
  const dimType = flags & 7;
  // 0 = rotated/horiz/vert, 1 = aligned. Other kinds have no matching entity.
  if (dimType !== 0 && dimType !== 1) {
    ctx.skip("DIMENSION");
    ctx.notes.push(
      `Skipped DIMENSION type ${dimType} (no matching linear/aligned entity)`,
    );
    return null;
  }
  const from = pointCodes(rec, 13, 23);
  const to = pointCodes(rec, 14, 24);
  if (!from || !to) {
    ctx.skip("DIMENSION");
    ctx.notes.push("Skipped DIMENSION without definition points 13/14");
    return null;
  }
  const dimLine = pointCodes(rec, 10, 20);
  const a = scaled(from);
  const b = scaled(to);
  let offset = DIM_OFFSET_MM;
  if (dimLine) {
    const d = scaled(dimLine);
    offset = offsetFromSegment(a, b, d) || DIM_OFFSET_MM;
  }
  const shown = (firstValue(rec, 1) ?? "").trim();
  const measuredHeader = firstValue(rec, 42);
  void s;
  void measuredHeader;
  const parsed = parseToleranceFromDimensionText(shown);
  const shownText = parsed.shownText;
  return {
    ...base,
    type: "dimension",
    from: a,
    to: b,
    offset,
    ...(shownText && shownText !== "<>" ? { shownText } : {}),
    ...(parsed.tolerance ? { tolerance: parsed.tolerance } : {}),
  };
}

function mapEllipse(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  s: number,
  xf: InsertXform,
): CadEntity | null {
  const center = pointCodes(rec, 10, 20);
  const major = pointCodes(rec, 11, 21);
  const ratio = pairNum(firstValue(rec, 40) ?? "1");
  if (!center || !major) {
    ctx.skip("ELLIPSE");
    return null;
  }
  const rx = Math.hypot(major.x, major.y) * s * Math.abs(xf.sx);
  const ry = rx * Math.abs(ratio);
  const ang = Math.atan2(major.y, major.x);
  const axisAligned =
    Math.abs(Math.sin(ang * 2)) < 0.08 &&
    Math.abs(xf.rotDeg % 90) < 1;
  if (!axisAligned) {
    ctx.skip("ELLIPSE");
    ctx.notes.push("Skipped rotated ELLIPSE (cad-core ellipses are axis-aligned)");
    return null;
  }
  const swap = Math.abs(Math.abs(ang) - Math.PI / 2) < 0.2;
  return {
    ...base,
    type: "ellipse",
    center: scaled(center),
    radiusX: swap ? ry : rx,
    radiusY: swap ? rx : ry,
  };
}

function mapTolerance(
  ctx: MapCtx,
  rec: DxfPair[],
  base: { id: string; layerId: string; lineStyle?: LineStyle },
  scaled: (p: Vec2) => Vec2,
  xf: InsertXform,
  s: number,
): CadEntity | null {
  const origin = pointCodes(rec, 10, 20);
  const payload = (firstValue(rec, 1) ?? "").trim();
  const parsed = parseGdtDxfText(payload);
  if (!origin || !parsed) {
    ctx.skip("TOLERANCE");
    ctx.notes.push("Skipped TOLERANCE without a parseable feature-control payload");
    return null;
  }
  const dir = pointCodes(rec, 11, 21);
  const fromDir =
    dir && (Math.abs(dir.x) > 1e-12 || Math.abs(dir.y) > 1e-12)
      ? (Math.atan2(dir.y, dir.x) * 180) / Math.PI
      : 0;
  const rotationDeg = fromDir + xf.rotDeg;
  const heightRaw = firstValue(rec, 40);
  const heightFromGroup =
    heightRaw != null ? pairNum(heightRaw) * s * Math.abs(xf.sy) : undefined;
  const heightMm =
    parsed.heightMm && parsed.heightMm > 0
      ? parsed.heightMm * s * Math.abs(xf.sy)
      : heightFromGroup && heightFromGroup > 0
        ? heightFromGroup
        : GDT_HEIGHT_MM;
  if (parsed.kind === "datumTag") {
    const letter = (parsed.letter ?? "").trim();
    if (!letter) {
      ctx.skip("TOLERANCE");
      return null;
    }
    return {
      ...base,
      type: "datumTag",
      origin: scaled(origin),
      letter,
      heightMm,
      ...(Math.abs(rotationDeg) > 1e-9 ? { rotationDeg } : {}),
      ...(parsed.filled === false ? { filled: false } : {}),
    };
  }
  if (!isGdtCharacteristic(parsed.characteristic) || parsed.value == null) {
    ctx.skip("TOLERANCE");
    ctx.notes.push("Skipped TOLERANCE without a known characteristic or value");
    return null;
  }
  return {
    ...base,
    type: "gdtFrame",
    origin: scaled(origin),
    characteristic: parsed.characteristic,
    value: parsed.value,
    heightMm,
    ...(Math.abs(rotationDeg) > 1e-9 ? { rotationDeg } : {}),
    ...(parsed.diameter ? { diameter: true } : {}),
    ...(parsed.materialCondition ? { materialCondition: parsed.materialCondition } : {}),
    ...(parsed.primary ? { primary: parsed.primary } : {}),
    ...(parsed.secondary ? { secondary: parsed.secondary } : {}),
    ...(parsed.tertiary ? { tertiary: parsed.tertiary } : {}),
  };
}

function offsetFromSegment(from: Vec2, to: Vec2, p: Vec2): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return 0;
  const nx = -dy / len;
  const ny = dx / len;
  return (p.x - from.x) * nx + (p.y - from.y) * ny;
}

function pointCodes(
  rec: DxfPair[],
  xCode: number,
  yCode: number,
): Vec2 | null {
  const x = firstValue(rec, xCode);
  const y = firstValue(rec, yCode);
  if (x == null && y == null) return null;
  return { x: pairNum(x ?? "0"), y: pairNum(y ?? "0") };
}

function entityLineStyle(
  ltName: string | undefined,
  ctx: MapCtx,
  layerName: string,
): LineStyle | undefined {
  if (!ltName || ltName.toUpperCase() === "BYLAYER") {
    return ctx.layerInfos.get(layerName)?.lineStyle;
  }
  if (ltName.toUpperCase() === "BYBLOCK") return undefined;
  return ctx.linetypes.get(ltName.toUpperCase()) ?? lineStyleFromDxf(ltName);
}

export function lineStyleFromDxf(name: string | undefined): LineStyle {
  if (!name) return "solid";
  const n = name.toUpperCase();
  if (n === "CONTINUOUS" || n === "BYLAYER" || n === "BYBLOCK") return "solid";
  if (n.includes("CENTER") || n.includes("CENTRE")) return "center";
  if (
    n.includes("DASH") ||
    n.includes("HIDDEN") ||
    n.includes("DOT") ||
    n.includes("PHANTOM") ||
    n.includes("DIVIDE")
  ) {
    return "dashed";
  }
  return "solid";
}

function aciColor(code: number): string {
  return ACI[code] ?? DEFAULT_LAYER_COLOR;
}

function unescapeDxfText(s: string): string {
  return s
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .replace(/%%u/gi, "")
    .replace(/%%o/gi, "");
}

/** Strip common MTEXT formatting codes such as `{\\fArial|b0;text}`. */
export function stripMtextFormat(raw: string): string {
  let s = raw.replace(/\\P/g, "\n").replace(/\\~/, " ");
  s = s.replace(/\\[A-Za-z][^;\\]*;/g, "");
  s = s.replace(/[{}]/g, "");
  return s.trim();
}
