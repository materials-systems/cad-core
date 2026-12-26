import {
  addEntity,
  createDefaultDocument,
  documentToDxf,
  documentToJson,
  documentToSvg,
  formatCheckReport,
  newId,
  normalizeDatumLetter,
  normalizeDimensionTolerance,
  patchSheet,
  runDrawingChecks,
  type CadDocument,
  type CadEntity,
  type DimensionTolerance,
  type GdtCharacteristic,
  type GdtDatumRef,
  type GdtMaterialCondition,
  type TitleBlock,
} from "@materialssystems/cad-core/headless";

export type Vec2 = { x: number; y: number };

export type LineStyle = "solid" | "dashed" | "center";

export type EntityDraft =
  | {
      type: "line";
      start: Vec2;
      end: Vec2;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "circle";
      center: Vec2;
      radius: number;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "arc";
      center: Vec2;
      radius: number;
      startAngle: number;
      endAngle: number;
      ccw?: boolean;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "polyline";
      vertices: Vec2[];
      closed?: boolean;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "spline";
      controlPoints: Vec2[];
      closed?: boolean;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "text";
      origin: Vec2;
      content: string;
      heightMm?: number;
      rotationDeg?: number;
      layer?: string;
    }
  | {
      type: "dimension";
      from: Vec2;
      to: Vec2;
      offset?: number;
      shownText?: string;
      tolerance?: DimensionTolerance;
      layer?: string;
    }
  | {
      type: "rect";
      origin: Vec2;
      width: number;
      height: number;
      layer?: string;
      lineStyle?: LineStyle;
    }
  | {
      type: "gdtFrame";
      origin: Vec2;
      characteristic: GdtCharacteristic;
      value: number;
      diameter?: boolean;
      materialCondition?: GdtMaterialCondition;
      primary?: GdtDatumRef;
      secondary?: GdtDatumRef;
      tertiary?: GdtDatumRef;
      rotationDeg?: number;
      heightMm?: number;
      layer?: string;
    }
  | {
      type: "datumTag";
      origin: Vec2;
      letter: string;
      rotationDeg?: number;
      heightMm?: number;
      filled?: boolean;
      layer?: string;
    };

export type ExportFormat = "json" | "dxf" | "svg";

function layerIdByName(doc: CadDocument, name: string | undefined): string {
  if (!name) return doc.layers[0]!.id;
  const found = doc.layers.find((l) => l.name === name);
  if (found) return found.id;
  throw new Error(`Unknown layer "${name}"`);
}

function toEntity(doc: CadDocument, draft: EntityDraft): CadEntity {
  const layerId = layerIdByName(doc, draft.layer);
  const id = newId("ent");
  const style =
    "lineStyle" in draft && draft.lineStyle
      ? { lineStyle: draft.lineStyle }
      : {};
  switch (draft.type) {
    case "line":
      return { id, layerId, ...style, type: "line", start: draft.start, end: draft.end };
    case "circle":
      return {
        id,
        layerId,
        ...style,
        type: "circle",
        center: draft.center,
        radius: draft.radius,
      };
    case "arc":
      return {
        id,
        layerId,
        ...style,
        type: "arc",
        center: draft.center,
        radius: draft.radius,
        startAngle: draft.startAngle,
        endAngle: draft.endAngle,
        ccw: draft.ccw ?? true,
      };
    case "polyline":
      return {
        id,
        layerId,
        ...style,
        type: "polyline",
        vertices: draft.vertices,
        closed: !!draft.closed,
      };
    case "spline":
      return {
        id,
        layerId,
        ...style,
        type: "spline",
        controlPoints: draft.controlPoints,
        closed: draft.closed,
      };
    case "text":
      return {
        id,
        layerId,
        type: "text",
        origin: draft.origin,
        content: draft.content,
        heightMm: draft.heightMm ?? 3.5,
        ...(draft.rotationDeg != null ? { rotationDeg: draft.rotationDeg } : {}),
      };
    case "dimension": {
      const tolerance = normalizeDimensionTolerance(draft.tolerance);
      return {
        id,
        layerId,
        type: "dimension",
        from: draft.from,
        to: draft.to,
        offset: draft.offset ?? 10,
        ...(draft.shownText ? { shownText: draft.shownText } : {}),
        ...(tolerance ? { tolerance } : {}),
      };
    }
    case "rect":
      return {
        id,
        layerId,
        ...style,
        type: "rect",
        origin: draft.origin,
        width: draft.width,
        height: draft.height,
      };
    case "gdtFrame": {
      const datum = (ref: GdtDatumRef | undefined) =>
        ref
          ? {
              letter: normalizeDatumLetter(ref.letter),
              ...(ref.materialCondition
                ? { materialCondition: ref.materialCondition }
                : {}),
            }
          : undefined;
      return {
        id,
        layerId,
        type: "gdtFrame",
        origin: draft.origin,
        characteristic: draft.characteristic,
        value: draft.value,
        ...(draft.diameter ? { diameter: true } : {}),
        ...(draft.materialCondition
          ? { materialCondition: draft.materialCondition }
          : {}),
        ...(datum(draft.primary) ? { primary: datum(draft.primary) } : {}),
        ...(datum(draft.secondary) ? { secondary: datum(draft.secondary) } : {}),
        ...(datum(draft.tertiary) ? { tertiary: datum(draft.tertiary) } : {}),
        ...(draft.rotationDeg != null ? { rotationDeg: draft.rotationDeg } : {}),
        ...(draft.heightMm != null ? { heightMm: draft.heightMm } : {}),
      };
    }
    case "datumTag":
      return {
        id,
        layerId,
        type: "datumTag",
        origin: draft.origin,
        letter: normalizeDatumLetter(draft.letter),
        ...(draft.rotationDeg != null ? { rotationDeg: draft.rotationDeg } : {}),
        ...(draft.heightMm != null ? { heightMm: draft.heightMm } : {}),
        ...(draft.filled === false ? { filled: false } : {}),
      };
  }
}

export class DrawingSession {
  doc: CadDocument;

  constructor(doc?: CadDocument) {
    this.doc = doc ?? createDefaultDocument();
  }

  createDrawing(name = "Untitled"): CadDocument {
    this.doc = createDefaultDocument(name);
    return this.doc;
  }

  addEntities(drafts: EntityDraft[]): { ids: string[] } {
    const ids: string[] = [];
    for (const draft of drafts) {
      const entity = toEntity(this.doc, draft);
      this.doc = addEntity(this.doc, entity);
      ids.push(entity.id);
    }
    return { ids };
  }

  listEntities(): Array<{
    id: string;
    type: CadEntity["type"];
    layer: string;
  }> {
    return this.doc.entityOrder.map((id) => {
      const e = this.doc.entities[id]!;
      const layer =
        this.doc.layers.find((l) => l.id === e.layerId)?.name ?? e.layerId;
      return { id: e.id, type: e.type, layer };
    });
  }

  setTitleBlock(fields: Partial<TitleBlock>): TitleBlock {
    const current = this.doc.sheet!.titleBlock;
    const sheet = patchSheet(this.doc.sheet!, {
      titleBlock: { ...current, ...fields },
    });
    this.doc = { ...this.doc, sheet };
    return sheet.titleBlock;
  }

  runChecks(): { text: string; reports: ReturnType<typeof runDrawingChecks>["reports"] } {
    const result = runDrawingChecks(this.doc);
    return { text: formatCheckReport(result), reports: result.reports };
  }

  exportDrawing(format: ExportFormat): { format: ExportFormat; body: string } {
    if (format === "json") {
      return { format, body: documentToJson(this.doc) };
    }
    if (format === "dxf") {
      return { format, body: documentToDxf(this.doc) };
    }
    return { format, body: documentToSvg(this.doc) };
  }
}

/** OpenCascade is not offered here; see occtSupport.ts. */
export const STEP_AND_3D_AVAILABLE = false;
