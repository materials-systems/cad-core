import { getCoreConfig } from "../core/config";

export type Unit = "mm" | "cm" | "m";

export type Vec2 = { x: number; y: number };

export type LineStyle = "solid" | "dashed" | "center";

/** Reference to a movable point on an entity. */
export type PointRef = {
  entityId: string;
  /** start|end|center|origin|from|to|v0|v1|… */
  role: string;
};

/** Sketch plane orientation for a layer (default Top = XY). */
export type SketchPlaneId = "top" | "front" | "side";

/**
 * Layer plane id. `"custom"` is stored only on CadLayer; `normalizeSketchPlane`
 * still maps unknown values (including `"custom"`) to `"top"` so older clients
 * degrade without crashing.
 */
export type LayerPlaneId = SketchPlaneId | "custom";

/** Orthonormal right-handed frame for a custom sketch plane. */
export type PlaneFrameJson = {
  origin: { x: number; y: number; z: number };
  u: { x: number; y: number; z: number };
  v: { x: number; y: number; z: number };
  n: { x: number; y: number; z: number };
};

export type CadLayer = {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  locked: boolean;
  /**
   * When false, hide this layer's translucent sketch-plane rectangle in 3D
   * (and the 2D plane footprint) while keeping the layer's entities visible.
   * Missing / true = show the plane when the global plane mode allows it.
   */
  showPlane?: boolean;
  strokeWidthMm: number;
  /**
   * Sketch plane orientation. Entities on this layer use UV local coords;
   * Top = XY, Front = XZ, Side = YZ. `"custom"` uses `frame`. Default `"top"`.
   */
  plane?: LayerPlaneId;
  /**
   * Offset of this layer's sketch plane along its normal from the document
   * origin (mm). Historically named offsetZMm (Top normal = +Z).
   * For custom frames this is along `frame.n`.
   */
  offsetZMm?: number;
  /** Optional bind to CadParameter.id for offsetZMm. */
  offsetZParamId?: string;
  /** Present when `plane === "custom"`. Ignored by older clients. */
  frame?: PlaneFrameJson;
};

/** Named document parameter (lengths in mm by convention). */
export type CadParameter = {
  id: string;
  name: string;
  value: number;
  /** Optional expression (e.g. `seatHeight*2+10`); value is derived when set. */
  expression?: string;
};

type EntityBase = {
  id: string;
  layerId: string;
  /** Flat selection group — members move/select together. */
  groupId?: string;
  stroke?: string;
  strokeWidthMm?: number;
  lineStyle?: LineStyle;
  /**
   * Assigned material from the generic catalog or a host library.
   * Closed 2D outlines only; ignored on open curves.
   */
  materialId?: string;
  /** Frozen visual/physical fields so a saved drawing stays portable. */
  materialSnapshot?: CadMaterialSnapshot;
};

/** Bill-of-materials line linked to drawing entities and/or solid features. */
export type BomItem = {
  id: string;
  partNumber: string;
  name: string;
  qty: number;
  entityIds: string[];
  featureIds: string[];
  notes?: string;
  /** Where the row came from when imported (opaque host/plugin string). */
  source?: string;
  sourceRef?: string;
};

export type LineEntity = EntityBase & {
  type: "line";
  start: Vec2;
  end: Vec2;
};

export type RectEntity = EntityBase & {
  type: "rect";
  origin: Vec2;
  width: number;
  height: number;
};

export type CircleEntity = EntityBase & {
  type: "circle";
  center: Vec2;
  radius: number;
};

/** Axis-aligned ellipse (center + radii). */
export type EllipseEntity = EntityBase & {
  type: "ellipse";
  center: Vec2;
  radiusX: number;
  radiusY: number;
};

/**
 * Stadium / pill: axis-aligned rounded rectangle with end-cap radius
 * equal to half the short side (full semicircle caps).
 */
export type PillEntity = EntityBase & {
  type: "pill";
  origin: Vec2;
  width: number;
  height: number;
};

/**
 * Optional size tolerance on a dimension (ISO 129-1 presentation).
 * Omitted / `none` is the default so existing documents render unchanged.
 *
 * Fit designations are user-entered labels. This package does not ship
 * ISO 286 fundamental-deviation or IT-grade tables (those need a licensed
 * source). Hosts may implement `ToleranceTableProvider` later.
 */
export type DimensionTolerance =
  | { kind: "none" }
  | { kind: "symmetric"; value: number }
  | { kind: "deviation"; upper: number; lower: number }
  | { kind: "limits"; upper: number; lower: number }
  | {
      kind: "fit";
      /** Hole/shaft class, e.g. `H7`, `g6`, `H7/g6`. */
      designation: string;
      /** Optional user-entered deviations shown in brackets. */
      upper?: number;
      lower?: number;
    };

export type DimensionEntity = EntityBase & {
  type: "dimension";
  from: Vec2;
  to: Vec2;
  /**
   * Offset of dimension line from measured segment (mm).
   * DIN EN ISO 129-1 default used in UI: 10 mm.
   */
  offset: number;
  /**
   * Explicit dimension text from DXF (group 1) or a host override.
   * When omitted, empty, or `<>`, the shown value is the measured length.
   */
  shownText?: string;
  /**
   * Optional tolerance drawn next to the dimension value.
   * Missing means none (legacy documents).
   */
  tolerance?: DimensionTolerance;
};

/** Drafting text (height in model mm). */
export type TextEntity = EntityBase & {
  type: "text";
  origin: Vec2;
  content: string;
  heightMm: number;
  rotationDeg?: number;
};

/**
 * Open cubic spline through control points (Catmull-Rom / NURBS-style preview).
 * Degree is fixed at 3 for v1.
 */
export type SplineEntity = EntityBase & {
  type: "spline";
  controlPoints: Vec2[];
  closed?: boolean;
};

/** Polyline vertex; optional AutoCAD bulge = tan(Δθ/4) for the segment to the next vertex. */
export type PolylineVertex = Vec2 & { bulge?: number };

export type PolylineEntity = EntityBase & {
  type: "polyline";
  vertices: PolylineVertex[];
  closed: boolean;
};

/** Circular arc; angles in radians from +X, CCW positive when `ccw`. */
export type ArcEntity = EntityBase & {
  type: "arc";
  center: Vec2;
  radius: number;
  startAngle: number;
  endAngle: number;
  ccw: boolean;
};

/**
 * ISO 1101 / ASME Y14.5 geometric characteristic (first FCF compartment).
 * Stored as an id so rendering can swap symbol sets without a version bump.
 */
export type GdtCharacteristic =
  | "straightness"
  | "flatness"
  | "circularity"
  | "cylindricity"
  | "profileOfLine"
  | "profileOfSurface"
  | "angularity"
  | "parallelism"
  | "perpendicularity"
  | "position"
  | "concentricity"
  | "symmetry"
  | "circularRunout"
  | "totalRunout";

/** Material condition modifier in a tolerance or datum compartment. */
export type GdtMaterialCondition = "mmc" | "lmc";

export type GdtDatumRef = {
  letter: string;
  materialCondition?: GdtMaterialCondition;
};

/**
 * Feature control frame (ISO 1101 / ASME Y14.5). Optional entity — drawings
 * without these load and render identically.
 */
export type GdtFrameEntity = EntityBase & {
  type: "gdtFrame";
  /** Bottom-left of the frame in model mm. */
  origin: Vec2;
  /** Frame +x reading direction, degrees CCW from +X. */
  rotationDeg?: number;
  /** Compartment height (mm). Default 7. */
  heightMm?: number;
  characteristic: GdtCharacteristic;
  /** Tolerance value (mm). Must be finite and > 0. */
  value: number;
  /** Diameter symbol Ø in the tolerance compartment. */
  diameter?: boolean;
  materialCondition?: GdtMaterialCondition;
  primary?: GdtDatumRef;
  secondary?: GdtDatumRef;
  tertiary?: GdtDatumRef;
};

/**
 * Datum feature identifier (e.g. [A]). Triangle tip is `origin`.
 */
export type DatumTagEntity = EntityBase & {
  type: "datumTag";
  /** Triangle tip (attachment to the feature) in model mm. */
  origin: Vec2;
  /** Box sits along this direction from the tip. Degrees CCW from +X. */
  rotationDeg?: number;
  /** Box height (mm). Default 7. */
  heightMm?: number;
  /** Datum letter, typically A–Z (one or two characters). */
  letter: string;
  /** Filled triangle (on outline). Default true. */
  filled?: boolean;
};

export type CadEntity =
  | LineEntity
  | RectEntity
  | CircleEntity
  | EllipseEntity
  | PillEntity
  | DimensionEntity
  | GdtFrameEntity
  | DatumTagEntity
  | PolylineEntity
  | ArcEntity
  | TextEntity
  | SplineEntity;

export type SheetSize =
  | "A4"
  | "A3"
  | "A2"
  | "A1"
  | "A0"
  | "Letter"
  | "Legal"
  | "ANSI_A"
  | "ANSI_B"
  | "ANSI_C"
  | "ANSI_D";
export type SheetMode = "infinite" | "document";
export type SheetOrientation = "portrait" | "landscape";
/** Orthographic projection method (ISO 128 / ASME Y14.3). */
export type ProjectionAngle = "first" | "third";

/** Title-block layout. Existing documents default to DIN 6771-1. */
export type TitleBlockStyle = "din6771" | "iso7200";
/** Sheet frame. Existing documents default to none (no ISO 5457 frame). */
export type SheetFrameStyle = "none" | "iso5457";

/**
 * DIN 6771-1 Schriftfeld fields (180×27 mm) plus optional ISO 7200 fields.
 * Legacy keys (material, drawnBy, date, revision) remain for older saves.
 * ISO 7200 keys are always present after normalize; migrate fills them from
 * DIN aliases so existing documents keep DIN 6771 output unchanged.
 */
export type TitleBlock = {
  /** Zulässige Abweichungen */
  zulAbw: string;
  /** Oberfläche */
  surface: string;
  /** Maßstab */
  scale: string;
  /** Bearb. name */
  bearb: string;
  bearbDate: string;
  /** Gepr. name */
  gepr: string;
  geprDate: string;
  /** Norm name */
  norm: string;
  normDate: string;
  /** Benennung / ISO 7200 title */
  title: string;
  /** Zeichnungsnummer / ISO 7200 identification number */
  drawingNo: string;
  /** Ersatz für */
  replaces: string;
  /** Ersetzt durch */
  replacedBy: string;
  /** Company / logo text / ISO 7200 legal owner */
  company: string;
  /** Blatt */
  sheet: string;
  /** @deprecated prefer surface */
  material: string;
  /** @deprecated prefer bearb */
  drawnBy: string;
  /** @deprecated prefer bearbDate */
  date: string;
  revision: string;
  /** ISO 7200 identifying: legal owner (aliases `company`). */
  legalOwner: string;
  /** ISO 7200 identifying: identification number (aliases `drawingNo`). */
  identificationNumber: string;
  /** ISO 7200 identifying: revision index (aliases `revision`). */
  revisionIndex: string;
  /** ISO 7200 identifying: date of issue (aliases `date` / `bearbDate`). */
  dateOfIssue: string;
  /** ISO 7200 identifying: segment/sheet number (aliases `sheet`). */
  sheetNumber: string;
  /** ISO 7200 administrative: number of pages. */
  pageCount: string;
  /** ISO 7200 identifying/admin: language code. */
  language: string;
  /** ISO 7200 descriptive: supplementary title. */
  supplementaryTitle: string;
  /** ISO 7200 administrative: responsible department. */
  responsibleDepartment: string;
  /** ISO 7200 administrative: technical reference. */
  technicalReference: string;
  /** ISO 7200 administrative: document type. */
  documentType: string;
  /** ISO 7200 administrative: approval person (aliases `gepr`). */
  approvalPerson: string;
  /** ISO 7200 administrative: creator (aliases `bearb`). */
  creator: string;
  /** ISO 7200 administrative: classification / key words. */
  classification: string;
  /** ISO 7200 administrative: document status. */
  documentStatus: string;
};

export type SheetSettings = {
  mode: SheetMode;
  size: SheetSize;
  /** Paper orientation; portrait uses catalog size as-is, landscape swaps W/H. */
  orientation: SheetOrientation;
  showTitleBlock: boolean;
  titleBlock: TitleBlock;
  /** `din6771` (default) or `iso7200`. Missing on old saves → din6771. */
  titleBlockStyle: TitleBlockStyle;
  /** `none` (default) or `iso5457`. Missing on old saves → none. */
  sheetFrame: SheetFrameStyle;
  /** When `sheetFrame` is iso5457, draw grid reference zones. Default true. */
  sheetFrameGrid?: boolean;
  /** When `sheetFrame` is iso5457, draw trimming marks. Default false. */
  sheetFrameTrimMarks?: boolean;
  /**
   * When true in document mode, draw Top / Front / Side plan projections
   * of solids in a standard sheet layout.
   */
  multiview?: boolean;
  /**
   * First- or third-angle projection for multiview / generated sheets.
   * Missing on old saves → third angle.
   */
  projection?: ProjectionAngle;
};

export const STROKE_WIDTH_PRESETS_MM = [0.25, 0.5, 0.75, 1] as const;

export function DEFAULT_TITLE_BLOCK(): TitleBlock {
  const today = new Date().toISOString().slice(0, 10);
  const company = getCoreConfig().titleBlockCompany;
  return {
    zulAbw: "",
    surface: "",
    scale: "1:1",
    bearb: "",
    bearbDate: today,
    gepr: "",
    geprDate: "",
    norm: "",
    normDate: "",
    title: "Untitled",
    drawingNo: "—",
    replaces: "",
    replacedBy: "",
    company,
    sheet: "1 / 1",
    material: "",
    drawnBy: "",
    date: today,
    revision: "A",
    legalOwner: company,
    identificationNumber: "—",
    revisionIndex: "A",
    dateOfIssue: today,
    sheetNumber: "1 / 1",
    pageCount: "",
    language: "",
    supplementaryTitle: "",
    responsibleDepartment: "",
    technicalReference: "",
    documentType: "",
    approvalPerson: "",
    creator: "",
    classification: "",
    documentStatus: "",
  };
}

export const DEFAULT_SHEET = (): SheetSettings => ({
  mode: "infinite",
  size: "A4",
  orientation: "portrait",
  showTitleBlock: true,
  titleBlock: DEFAULT_TITLE_BLOCK(),
  titleBlockStyle: "din6771",
  sheetFrame: "none",
  sheetFrameGrid: true,
  sheetFrameTrimMarks: false,
  projection: "third",
});

/**
 * Sheet sizes in mm (portrait).
 * ISO A-series: https://en.wikipedia.org/wiki/ISO_216
 * ANSI/ASME Y14.1 inch sizes converted at 25.4 mm/in:
 * https://en.wikipedia.org/wiki/Paper_size#ANSI_paper_sizes
 * ANSI_A matches Letter; Legal is a US office size (not an ANSI drawing size).
 */
export const SHEET_SIZE_MM: Record<SheetSize, { width: number; height: number }> =
  {
    A4: { width: 210, height: 297 },
    A3: { width: 297, height: 420 },
    A2: { width: 420, height: 594 },
    A1: { width: 594, height: 841 },
    A0: { width: 841, height: 1189 },
    Letter: { width: 215.9, height: 279.4 },
    Legal: { width: 215.9, height: 355.6 },
    ANSI_A: { width: 215.9, height: 279.4 },
    ANSI_B: { width: 279.4, height: 431.8 },
    ANSI_C: { width: 431.8, height: 558.8 },
    ANSI_D: { width: 558.8, height: 863.6 },
  };

export type CoincidentConstraint = {
  id: string;
  type: "coincident";
  a: PointRef;
  b: PointRef;
};

export type DistanceConstraint = {
  id: string;
  type: "distance";
  a: PointRef;
  b: PointRef;
  distanceMm: number;
};

/** Make a line horizontal (dy → 0), keeping start fixed. */
export type HorizontalConstraint = {
  id: string;
  type: "horizontal";
  entityId: string;
};

/** Make a line vertical (dx → 0), keeping start fixed. */
export type VerticalConstraint = {
  id: string;
  type: "vertical";
  entityId: string;
};

/** Make line B parallel to line A (rotate B about its start). */
export type ParallelConstraint = {
  id: string;
  type: "parallel";
  aEntityId: string;
  bEntityId: string;
};

/** Make line B the same length as line A (scale B about its start). */
export type EqualConstraint = {
  id: string;
  type: "equal";
  aEntityId: string;
  bEntityId: string;
};

/** Angle between two lines (degrees). Rotates B about its start. */
export type AngleConstraint = {
  id: string;
  type: "angle";
  aEntityId: string;
  bEntityId: string;
  angleDeg: number;
};

/** Line tangent to circle (translate line along its normal). */
export type TangentConstraint = {
  id: string;
  type: "tangent";
  lineEntityId: string;
  circleEntityId: string;
};

export type CadConstraint =
  | CoincidentConstraint
  | DistanceConstraint
  | HorizontalConstraint
  | VerticalConstraint
  | ParallelConstraint
  | EqualConstraint
  | AngleConstraint
  | TangentConstraint;

export type SketchFeature = {
  id: string;
  kind: "sketch";
  name?: string;
  profileEntityIds: string[];
  suppressed?: boolean;
};

export type ExtrudeDirection = "positive" | "midplane" | "twoDir";

/**
 * Sketch-plane array of an extrude tool (X/Y = U/V of the sketch frame).
 * Optional on ExtrudeFeature so older documents stay valid JSON.
 * A 1D row is `countU` + `spacingU`; omit `countV` / `spacingV` or set
 * `countV` to 1. Y is only hashed when countV > 1.
 */
export type SketchArray =
  | {
      kind: "linear";
      countU: number;
      countV?: number;
      spacingU: number;
      spacingV?: number;
      spacingUParamId?: string;
      spacingVParamId?: string;
    }
  | {
      kind: "circular";
      count: number;
      angleDeg: number;
      centerU: number;
      centerV: number;
    };

export type ExtrudeFeature = {
  id: string;
  kind: "extrude";
  name?: string;
  sketchId: string;
  depthMm: number;
  /** Optional bind to CadParameter.id for depthMm. */
  depthParamId?: string;
  /**
   * Start offset from the sketch plane along +Z (mm).
   * Solid spans [offsetMm, offsetMm + depthMm] for positive direction.
   */
  offsetMm?: number;
  offsetParamId?: string;
  /**
   * positive (default): plane → +depth
   * midplane: ±depth/2 about plane
   * twoDir: +depth and −depth2Mm about plane
   */
  direction?: ExtrudeDirection;
  /** Negative-side depth when direction === "twoDir". */
  depth2Mm?: number;
  depth2ParamId?: string;
  /** Profile boolean before extrude (not mesh CSG). */
  combine: "none" | "union" | "difference" | "intersect" | "xor";
  /**
   * `"regions"` nests holes and islands. Undefined / `"rings"` is the
   * legacy per-entity extrude (first ring only when combine is none).
   */
  profileMode?: "rings" | "regions";
  /** Undefined = `"new"` (today). Join/cut consume `targetFeatureId`. */
  op?: "new" | "join" | "cut";
  /** Body to join with / cut; must appear earlier in `featureOrder`. */
  targetFeatureId?: string;
  /**
   * Extrude against the plane normal. The occupied interval is reflected
   * about the sketch plane (midplane is unchanged; twoDir swaps the sides).
   */
  flip?: boolean;
  /** Cut only: depth = target bounding-box diagonal. */
  throughAll?: boolean;
  /** Pattern the tool in the sketch plane, then one boolean against the target. */
  array?: SketchArray;
  suppressed?: boolean;
};

export type RevolveFeature = {
  id: string;
  kind: "revolve";
  name?: string;
  sketchId: string;
  angleDeg: number;
  /**
   * Rotation axis in the sketch plane.
   * Prefer `axisEntityId` (a sketch line). Else explicit `axisFrom`/`axisTo`.
   * Legacy docs may only have `axis: "y" | "x"`.
   */
  axisEntityId?: string;
  axisFrom?: Vec2;
  axisTo?: Vec2;
  /** @deprecated Prefer axisEntityId / axisFrom+axisTo */
  axis?: "y" | "x";
  /** Profile boolean before revolve (same set as Extrude). */
  combine?: ExtrudeFeature["combine"];
  suppressed?: boolean;
};

/** Soft cap for persisted OCCT BREP strings (UTF-16 code units ≈ bytes for ASCII BREP). */
export const BREP_CACHE_MAX_CHARS = 6_000_000;
export const BREP_CACHE_MAX_ENTRIES = 24;

/**
 * Fillet edges of a prior solid feature (OCCT).
 * `edgeIndices` indexes into OCCT `getSubShapes(shape, "edge")`; omit / empty = all edges.
 */
export type FilletFeature = {
  id: string;
  kind: "fillet";
  name?: string;
  sourceFeatureId: string;
  radiusMm: number;
  radiusParamId?: string;
  edgeIndices?: number[];
  suppressed?: boolean;
};

/** Chamfer edges of a prior solid feature (OCCT). */
export type ChamferFeature = {
  id: string;
  kind: "chamfer";
  name?: string;
  sourceFeatureId: string;
  distanceMm: number;
  distanceParamId?: string;
  edgeIndices?: number[];
  suppressed?: boolean;
};

/**
 * Rectangular linear or circular (polar) pattern of a prior solid feature.
 * Instances are fused into one result solid when OCCT is available.
 * Omit `mode` or set `"linear"` for XY copies; `"circular"` uses count/angleDeg/axis.
 */
export type PatternFeature = {
  id: string;
  kind: "pattern";
  name?: string;
  sourceFeatureId: string;
  mode?: "linear" | "circular";
  countX: number;
  countY: number;
  spacingXMm: number;
  spacingYMm: number;
  spacingXParamId?: string;
  spacingYParamId?: string;
  /** Circular: number of instances including the source (≥ 2). */
  count?: number;
  /** Circular: total sweep in degrees (360 = full circle, no duplicate of source). */
  angleDeg?: number;
  /** Circular: world axis through the origin. */
  axis?: "x" | "y" | "z";
  suppressed?: boolean;
};

/** Cached OCCT BREP string keyed by feature id (hash must match rebuild hash). */
export type BrepCacheEntry = {
  hash: string;
  brep: string;
};

/** Boolean of two prior solid features (OCCT). */
export type BooleanFeature = {
  id: string;
  kind: "boolean";
  name?: string;
  op: "fuse" | "cut" | "common";
  aFeatureId: string;
  bFeatureId: string;
  suppressed?: boolean;
};

/** Loft through 2+ sketch profiles (OCCT). */
export type LoftFeature = {
  id: string;
  kind: "loft";
  name?: string;
  sketchIds: string[];
  /** Ruled loft (straight sections) when true. */
  ruled?: boolean;
  suppressed?: boolean;
};

/** Sweep a closed profile sketch along an open path. */
export type SweepFeature = {
  id: string;
  kind: "sweep";
  name?: string;
  profileSketchId: string;
  /** Open path entity ids (line / polyline / etc.). */
  pathEntityIds: string[];
  suppressed?: boolean;
};

/** Circular pipe along an open path. */
export type PipeFeature = {
  id: string;
  kind: "pipe";
  name?: string;
  pathEntityIds: string[];
  radiusMm: number;
  radiusParamId?: string;
  suppressed?: boolean;
};

/** Mirror a solid feature across a principal plane through the origin. */
export type MirrorFeature = {
  id: string;
  kind: "mirror";
  name?: string;
  sourceFeatureId: string;
  /** Mirror plane normal basis: top=XY (normal Z), front=XZ (normal Y), side=YZ (normal X). */
  plane: SketchPlaneId;
  suppressed?: boolean;
};

/** Wall offset for a shell: inward hollows inside; outward grows a new skin. */
export type ShellDirection = "inward" | "outward";

/**
 * Hollow a solid (OCCT `BRepOffsetAPI_MakeThickSolid` / `MakeThickSolidByJoin`).
 *
 * Body reference matches fillet/chamfer: `sourceFeatureId` is the target solid.
 * Saved docs may use aliases `targetBodyId` / `thickness`; migrate maps them.
 * `openFaceKeys` is preferred (FaceRef keys); `faceIndices` is legacy.
 */
export type ShellFeature = {
  id: string;
  kind: "shell";
  name?: string;
  /** Target solid (same role as fillet/chamfer `sourceFeatureId`). */
  sourceFeatureId: string;
  /** Wall thickness in mm (positive). Default 2. */
  thicknessMm: number;
  thicknessParamId?: string;
  /** Default `"inward"`. Omitted on older docs = inward. */
  direction?: ShellDirection;
  /**
   * Faces to remove/open, by OCCT `FaceRef.faceKey`.
   * Empty / omit = closed hollow cavity.
   */
  openFaceKeys?: string[];
  /** Legacy: faces to open by `getSubShapes("face")` index. */
  faceIndices?: number[];
  suppressed?: boolean;
};

/** Uniform offset / thicken of a solid (OCCT offset). */
export type ThickenFeature = {
  id: string;
  kind: "thicken";
  name?: string;
  sourceFeatureId: string;
  distanceMm: number;
  distanceParamId?: string;
  suppressed?: boolean;
};

/** Draft faces of a solid along a direction (OCCT draft). */
export type DraftFeature = {
  id: string;
  kind: "draft";
  name?: string;
  sourceFeatureId: string;
  angleDeg: number;
  /** Pull direction plane normal: top=+Z, front=+Y, side=+X. */
  direction: SketchPlaneId;
  suppressed?: boolean;
};

/** Simple cylindrical hole cut through / into a solid. */
export type HoleFeature = {
  id: string;
  kind: "hole";
  name?: string;
  sourceFeatureId: string;
  diameterMm: number;
  diameterParamId?: string;
  depthMm: number;
  depthParamId?: string;
  /** Hole axis / placement plane (default top). */
  plane?: SketchPlaneId;
  /** Center in sketch UV of `plane` (mm). */
  centerU: number;
  centerV: number;
  /** Offset along plane normal for hole start (mm). */
  offsetMm?: number;
  /**
   * Optional custom-plane frame. When set, UV/center use this frame instead
   * of `plane` (older clients ignore it).
   */
  frame?: PlaneFrameJson;
  suppressed?: boolean;
};

/**
 * Face offset / move (L1 planar · L2 freeform via thicken).
 * Pushes or pulls a face along its normal field.
 */
export type FaceOffsetFeature = {
  id: string;
  kind: "faceOffset";
  name?: string;
  sourceFeatureId: string;
  op: "offset" | "move";
  /** OCCT sub-shape hash (decimal string); see FaceRef.faceKey. */
  faceKey: string;
  /** Best-effort index from last resolve; may go stale after upstream edits. */
  faceIndex?: number;
  distanceMm: number;
  distanceParamId?: string;
  suppressed?: boolean;
};

/** Translate a solid edge; adjacent faces update (L2). */
export type EdgeMoveFeature = {
  id: string;
  kind: "edgeMove";
  name?: string;
  sourceFeatureId: string;
  /** OCCT sub-shape hash (decimal string) for the edge. */
  edgeKey: string;
  edgeIndex?: number;
  deltaXMm: number;
  deltaYMm: number;
  deltaZMm: number;
  suppressed?: boolean;
};

/**
 * Imprint a sketch onto a planar face and offset that region (L2.3).
 * Positive distance pads; negative pockets. Uses sketch profile + face normal.
 */
export type ImprintFeature = {
  id: string;
  kind: "imprint";
  name?: string;
  sourceFeatureId: string;
  faceKey: string;
  faceIndex?: number;
  sketchId: string;
  distanceMm: number;
  distanceParamId?: string;
  suppressed?: boolean;
};

/**
 * First-class surface / open shell (L3). Built via OCCT loft(isSolid=false),
 * open-wire extrude, exact NURBS CV net, or N-sided fill. Optional thickness
 * extrudes the face into a solid. See ADR-0008.
 */
export type SurfaceFeature = {
  id: string;
  kind: "surface";
  name?: string;
  mode: "ruled" | "loft" | "extrude" | "nurbs" | "fill";
  /** Loft/ruled/fill: 1+ sketch features (profiles / boundary). */
  sketchIds?: string[];
  /** Extrude surface: single sketch (open path preferred; closed OK). */
  sketchId?: string;
  depthMm?: number;
  depthParamId?: string;
  /** When set and non-zero, thicken surface face into a solid (mm). */
  thicknessMm?: number;
  thicknessParamId?: string;
  ruled?: boolean;
  /** Fill solver degree (default 3). OCCT N-sided fill — not Class-A. */
  fillDegree?: number;
  /**
   * Boundary continuity for fill. G0 = free edges (sketch). G1/G2 use
   * `supportFaces` free-rim edges (G2 falls back to G1 if OCCT rejects).
   */
  fillContinuity?: "G0" | "G1" | "G2";
  /**
   * Support faces for G1/G2 fill (same solid). Free edges among these faces
   * form the rim; each edge keeps its owning face as support.
   */
  supportFaces?: Array<{
    featureId: string;
    faceKey: string;
    faceIndex?: number;
  }>;
  /** Exact NURBS CV net (`mode: "nurbs"`). */
  nurbs?: {
    degreeU: number;
    degreeV: number;
    /** poles[i][j] along u=i, v=j. */
    poles: Array<Array<{ x: number; y: number; z: number }>>;
    knotsU: number[];
    knotsV: number[];
    multiplicitiesU: number[];
    multiplicitiesV: number[];
  };
  suppressed?: boolean;
};

/**
 * Rigid body / instance transform (translate and/or rotate).
 * Rotation is Euler XYZ degrees about `pivotMm` (world), then translation.
 */
export type TransformFeature = {
  id: string;
  kind: "transform";
  name?: string;
  sourceFeatureId: string;
  translationMm: { x: number; y: number; z: number };
  rotationDeg?: { x: number; y: number; z: number };
  pivotMm?: { x: number; y: number; z: number };
  suppressed?: boolean;
};

export type CadFeature =
  | SketchFeature
  | ExtrudeFeature
  | RevolveFeature
  | FilletFeature
  | ChamferFeature
  | PatternFeature
  | BooleanFeature
  | LoftFeature
  | SweepFeature
  | PipeFeature
  | MirrorFeature
  | ShellFeature
  | ThickenFeature
  | DraftFeature
  | HoleFeature
  | FaceOffsetFeature
  | EdgeMoveFeature
  | ImprintFeature
  | SurfaceFeature
  | TransformFeature;

/**
 * Optional shaded colors. Not hashed: appearance is not geometry.
 * Face keys use the same FaceRef (`featureId` + OCCT face hash) as sketch-on-face.
 */
export type CadAppearance = {
  /** Hex `#rrggbb` keyed by solid feature id. */
  bodies?: Record<string, string>;
  /** Hex `#rrggbb` keyed by `${featureId}:${faceKey}`. */
  faces?: Record<string, string>;
};

/** Catalog / library grouping for the Material Picker. */
export type CadMaterialCategory =
  | "metal"
  | "wood"
  | "polymer"
  | "glass"
  | "mineral"
  | "elastomer"
  | "other";

/**
 * Brand-neutral material record. Hosts may extend `metadata` or supply their
 * own catalog through `MaterialLibraryConfig` — cad-core never hardcodes a
 * product library URL.
 */
export type CadMaterial = {
  id: string;
  name: string;
  category: CadMaterialCategory;
  /** Display / PBR base color (`#rrggbb`). */
  color: string;
  roughness: number;
  metalness: number;
  opacity?: number;
  densityKgM3?: number;
  /** Optional outbound link to a host material library page. */
  libraryUrl?: string;
  metadata?: Record<string, unknown>;
};

export type CadMaterialSnapshot = Pick<
  CadMaterial,
  | "id"
  | "name"
  | "color"
  | "roughness"
  | "metalness"
  | "opacity"
  | "densityKgM3"
  | "libraryUrl"
>;

/** Per-body assignment stored on `CadDocument.materials[featureId]`. */
export type CadMaterialAssignment = {
  materialId?: string;
  materialSnapshot?: CadMaterialSnapshot;
  /** Host/plugin extras (preserved on round-trip). */
  [key: string]: unknown;
};

/**
 * Pluggable material library. Omit `materials` to use the built-in catalog.
 * Hosts (Builder, etc.) pass a live list, search, and/or browse URL.
 */
export type MaterialLibraryConfig = {
  materials?: CadMaterial[];
  searchMaterials?: (query: string) => Promise<CadMaterial[]>;
  libraryUrl?: string;
  libraryLabel?: string;
};

export type CadDocument = {
  /** 1 = legacy; 2 = constraints + features */
  version: 1 | 2;
  name: string;
  unit: Unit;
  layers: CadLayer[];
  entities: Record<string, CadEntity>;
  entityOrder: string[];
  constraints?: CadConstraint[];
  features?: Record<string, CadFeature>;
  featureOrder?: string[];
  /** Named parameters for binding feature / layer lengths */
  parameters?: CadParameter[];
  /** Optional OCCT BREP cache for faster rebuild / STEP continuity */
  brepCache?: Record<string, BrepCacheEntry>;
  /** Paper / title-block settings for document view */
  sheet?: SheetSettings;
  /** Bill of materials (parts list) */
  bom?: BomItem[];
  /**
   * Optional body / face colors. Omitted on legacy documents.
   * Face color overrides body color overrides the default shaded green.
   */
  appearance?: CadAppearance;
  /**
   * Optional per-body material assignment keyed by solid feature id.
   * Omitted on legacy documents. Extra keys on each record are preserved
   * for host plugins. hashFeatureSolid ignores this field.
   */
  materials?: Record<string, CadMaterialAssignment>;
};

export type ToolId =
  | "select"
  | "pan"
  | "zoom"
  | "focus"
  | "measure"
  | "sectionSlice"
  | "explodedView"
  | "line"
  | "rect"
  | "circle"
  | "arc"
  | "polyline"
  | "spline"
  | "text"
  | "dimension"
  | "gdtFrame"
  | "datumTag"
  | "move"
  | "copy"
  | "rotate"
  | "mirror"
  | "offset"
  | "trim"
  | "extend"
  | "group"
  | "ungroup"
  | "array"
  | "extrude"
  | "revolve"
  | "fillet"
  | "chamfer"
  | "pattern"
  | "loft"
  | "sweep"
  | "pipe"
  | "featureMirror"
  | "shell"
  | "thicken"
  | "draft"
  | "hole"
  | "faceOffset"
  | "edgeMove"
  | "imprint"
  | "surface"
  | "fuseAll"
  | "cut"
  | "fuse"
  | "common"
  | "union"
  | "difference"
  | "intersect"
  | "xor"
  | "coincident"
  | "distance"
  | "horizontal"
  | "vertical"
  | "parallel"
  | "equal"
  | "angle"
  | "tangent";

export type ViewportMode = "2d" | "3d";

export type SnapKind =
  | "grid"
  | "endpoint"
  | "midpoint"
  | "center"
  | "quadrant"
  | "intersection"
  | "nearest"
  | "perpendicular"
  | "collinear"
  | "alignment";

/** Thin inference guide from a source reference to the snapped point. */
export type SnapGuideKind =
  | "collinear"
  | "horizontal"
  | "vertical"
  | "perpendicular";

export type SnapGuide = {
  from: Vec2;
  to: Vec2;
  kind: SnapGuideKind;
  /** Reference point the guide is inferred from (defaults to `from`). */
  sourcePoint?: Vec2;
};

export type SnapResult = {
  point: Vec2;
  kind: SnapKind;
  entityId?: string;
  guides?: SnapGuide[];
};

export type Viewport2D = {
  /** world mm at screen center */
  center: Vec2;
  /** pixels per mm */
  scale: number;
};
