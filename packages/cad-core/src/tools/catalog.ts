import type { LucideIcon } from "lucide-react";
import {
  BoxSelect,
  Circle,
  CircleDot,
  Cylinder,
  DraftingCompass,
  Equal,
  Frame,
  Group,
  Hand,
  Lasso,
  Layers,
  Link2,
  Maximize2,
  Merge,
  MousePointer2,
  Move,
  Move3d,
  Expand,
  Slice,
  RotateCw,
  Spline,
  ZoomIn,
  Ruler,
  RulerDimensionLine,
  Scissors,
  Square,
  Triangle,
  Type,
  Copy,
  FlipHorizontal2,
  Minus,
  Ellipse,
  Ungroup,
} from "lucide-react";
import type { ToolId } from "../domain/types";
import {
  ArcIcon,
  ArrayIcon,
  BooleanDifferenceIcon,
  BooleanIntersectIcon,
  BooleanUnionIcon,
  BooleanXorIcon,
  CenterPointLineIcon,
  ExtendIcon,
  LevelHorizontalIcon,
  LevelVerticalIcon,
  OffsetIcon,
  ParallelIcon,
  PillIcon,
  PolygonIcon,
  PolylineIcon,
  SolidChamferIcon,
  SolidCommonIcon,
  SolidCutIcon,
  SolidExtrudeIcon,
  SolidFilletIcon,
  SolidFuseIcon,
  SolidRevolveIcon,
  SolidShellIcon,
  Spline3PointIcon,
  SplineFitIcon,
  TangentIcon,
} from "./icons";

export type ToolGroupId =
  | "navigate"
  | "draw"
  | "solid"
  | "modify"
  | "boolean"
  | "constraint";

export type SubToolId =
  | "select-pointer"
  | "select-object"
  | "select-lasso"
  | "select-ellipse"
  | "line-two-point"
  | "line-center-point"
  | "line-polygon"
  | "circle-center"
  | "circle-ellipse"
  | "circle-pill"
  | "spline-fit"
  | "spline-3pt";

export type ToolDef = {
  id: ToolId;
  group: ToolGroupId;
  label: string;
  /** Longer tooltip */
  tooltip: string;
  icon: LucideIcon;
  /** Semantic note for icon audit */
  iconRationale: string;
  subtools?: {
    id: SubToolId;
    label: string;
    tooltip: string;
    icon: LucideIcon;
  }[];
  defaultSubtool?: SubToolId;
};

export const TOOL_GROUPS: { id: ToolGroupId; label: string }[] = [
  { id: "navigate", label: "Navigate" },
  { id: "draw", label: "2D" },
  { id: "solid", label: "3D" },
  { id: "modify", label: "Modify" },
  { id: "boolean", label: "Boolean" },
  { id: "constraint", label: "Constraints" },
];

export const TOOL_CATALOG: ToolDef[] = [
  {
    id: "select",
    group: "navigate",
    label: "Select",
    tooltip: "Select entities. Subtools: pointer, object, lasso, ellipse.",
    icon: MousePointer2,
    iconRationale: "Pointer = selection (not box-select glyph)",
    defaultSubtool: "select-pointer",
    subtools: [
      {
        id: "select-pointer",
        label: "Pointer",
        tooltip: "Click to select; Shift adds",
        icon: MousePointer2,
      },
      {
        id: "select-object",
        label: "Object",
        tooltip: "Click picks whole object / closed profile",
        icon: BoxSelect,
      },
      {
        id: "select-lasso",
        label: "Lasso",
        tooltip: "Drag a freehand polygon; entities with samples inside are selected",
        icon: Lasso,
      },
      {
        id: "select-ellipse",
        label: "Ellipse",
        tooltip: "Drag an elliptical marquee to select entities inside",
        icon: Ellipse,
      },
    ],
  },
  {
    id: "pan",
    group: "navigate",
    label: "Pan",
    tooltip: "Pan the 2D view (or middle-drag)",
    icon: Hand,
    iconRationale: "Hand = pan",
  },
  {
    id: "zoom",
    group: "navigate",
    label: "Zoom",
    tooltip: "Click to zoom in · Shift-click to zoom out · drag a window",
    icon: ZoomIn,
    iconRationale: "Zoom in",
  },
  {
    id: "focus",
    group: "navigate",
    label: "Focus",
    tooltip: "Fit all drawing elements in the view",
    icon: Maximize2,
    iconRationale: "Fit all / zoom extents",
  },
  {
    id: "measure",
    group: "navigate",
    label: "Measure",
    tooltip: "3D: click two points on a solid (or XY plane) to measure distance",
    icon: Ruler,
    iconRationale: "Distance measure",
  },
  {
    id: "sectionSlice",
    group: "navigate",
    label: "Section slice",
    tooltip:
      "Non-destructive 3D clipping plane (axis, offset, flip). Does not change geometry.",
    icon: Slice,
    iconRationale: "Cutting plane / section slice",
  },
  {
    id: "explodedView",
    group: "navigate",
    label: "Exploded view",
    tooltip:
      "Separate multiple 3D bodies outward from the assembly centre (visual only)",
    icon: Expand,
    iconRationale: "Expand / explode assembly",
  },
  {
    id: "line",
    group: "draw",
    label: "Line",
    tooltip: "Straight segment. Subtools: two-point, center-point, polygon.",
    icon: Minus,
    iconRationale: "Minus ≈ straight segment",
    defaultSubtool: "line-two-point",
    subtools: [
      {
        id: "line-two-point",
        label: "Two-point",
        tooltip: "Click start, click end",
        icon: Minus,
      },
      {
        id: "line-center-point",
        label: "Center-point",
        tooltip: "Center then end point (symmetric)",
        icon: CenterPointLineIcon as LucideIcon,
      },
      {
        id: "line-polygon",
        label: "Polygon line",
        tooltip:
          "Chain into polyline — double-click or Enter to finish open; click start to close",
        icon: PolylineIcon as LucideIcon,
      },
    ],
  },
  {
    id: "rect",
    group: "draw",
    label: "Rectangle",
    tooltip: "Axis-aligned rectangle by two corners",
    icon: Square,
    iconRationale: "Square = rectangle",
  },
  {
    id: "circle",
    group: "draw",
    label: "Circle",
    tooltip: "Circle, ellipse, or pill. Subtools on hover.",
    icon: Circle,
    iconRationale: "Circle",
    defaultSubtool: "circle-center",
    subtools: [
      {
        id: "circle-center",
        label: "Circle",
        tooltip: "Center + radius",
        icon: Circle,
      },
      {
        id: "circle-ellipse",
        label: "Ellipse",
        tooltip: "Center + corner (axis-aligned)",
        icon: Ellipse,
      },
      {
        id: "circle-pill",
        label: "Pill",
        tooltip: "Stadium / pill by two corners",
        icon: PillIcon as LucideIcon,
      },
    ],
  },
  {
    id: "arc",
    group: "draw",
    label: "Arc",
    tooltip: "Three-point circular arc",
    icon: ArcIcon as LucideIcon,
    iconRationale: "Open circular arc with 3 defining points",
  },
  {
    id: "polyline",
    group: "draw",
    label: "Polyline",
    tooltip:
      "Multi-segment polyline — double-click or Enter to finish open; click start to close",
    icon: PolygonIcon as LucideIcon,
    iconRationale: "Closed polygon with vertices (not open zigzag)",
  },
  {
    id: "spline",
    group: "draw",
    label: "Spline",
    tooltip: "Spline. Subtools: fit (Enter) or 3-point.",
    icon: SplineFitIcon as LucideIcon,
    iconRationale: "Curve through control points",
    defaultSubtool: "spline-fit",
    subtools: [
      {
        id: "spline-fit",
        label: "Fit",
        tooltip: "Multi control points — Enter to finish (min 2)",
        icon: SplineFitIcon as LucideIcon,
      },
      {
        id: "spline-3pt",
        label: "3-point",
        tooltip: "Three control points — commits on third click",
        icon: Spline3PointIcon as LucideIcon,
      },
    ],
  },
  {
    id: "text",
    group: "draw",
    label: "Text",
    tooltip: "Place drafting text (height in mm)",
    icon: Type,
    iconRationale: "Type = text",
  },
  {
    id: "dimension",
    group: "draw",
    label: "Dimension",
    tooltip: "Linear dimension (DIN EN ISO 129-1 style)",
    icon: RulerDimensionLine,
    iconRationale: "Dimension line (not plain ruler)",
  },
  {
    id: "gdtFrame",
    group: "draw",
    label: "GD&T",
    tooltip: "Feature control frame (ISO 1101 / ASME Y14.5)",
    icon: Frame,
    iconRationale: "Compartmented frame",
  },
  {
    id: "datumTag",
    group: "draw",
    label: "Datum",
    tooltip: "Datum feature tag (e.g. [A])",
    icon: Triangle,
    iconRationale: "Datum triangle",
  },
  {
    id: "move",
    group: "modify",
    label: "Move",
    tooltip: "Move selection by two points",
    icon: Move,
    iconRationale: "Move",
  },
  {
    id: "copy",
    group: "modify",
    label: "Copy",
    tooltip: "Copy selection by two points",
    icon: Copy,
    iconRationale: "Copy",
  },
  {
    id: "rotate",
    group: "modify",
    label: "Rotate",
    tooltip: "Rotate selection about a point",
    icon: RotateCw,
    iconRationale: "Rotate",
  },
  {
    id: "mirror",
    group: "modify",
    label: "Mirror",
    tooltip: "Mirror selection across a two-point axis",
    icon: FlipHorizontal2,
    iconRationale: "Flip across axis = mirror",
  },
  {
    id: "offset",
    group: "modify",
    label: "Offset",
    tooltip: "Offset closed profiles / edges",
    icon: OffsetIcon as LucideIcon,
    iconRationale: "Outer solid + inner dashed parallel (not rectangle handles)",
  },
  {
    id: "trim",
    group: "modify",
    label: "Trim",
    tooltip:
      "Power trim: drag a dashed stroke over curves. Closed shapes and splines explode to segments first.",
    icon: Scissors,
    iconRationale: "Scissors = trim",
  },
  {
    id: "extend",
    group: "modify",
    label: "Extend",
    tooltip:
      "Drag a line end — dashed preview follows the cursor; release to set. Click alone extends to the next boundary.",
    icon: ExtendIcon as LucideIcon,
    iconRationale: "Solid line + dashed tip to boundary (not center-line)",
  },
  {
    id: "group",
    group: "modify",
    label: "Group",
    tooltip: "Group selected entities (select 2+)",
    icon: Group,
    iconRationale: "Lucide Group",
  },
  {
    id: "ungroup",
    group: "modify",
    label: "Ungroup",
    tooltip: "Ungroup selected entities",
    icon: Ungroup,
    iconRationale: "Lucide Ungroup",
  },
  {
    id: "array",
    group: "modify",
    label: "Array",
    tooltip:
      "Rectangular array — enter cols rows, then two points for column spacing",
    icon: ArrayIcon as LucideIcon,
    iconRationale: "Spaced cell copies + axes (not window Grid2x2)",
  },
  {
    id: "extrude",
    group: "solid",
    label: "Extrude",
    tooltip: "Extrude selected closed profile(s) into a solid",
    icon: SolidExtrudeIcon as LucideIcon,
    iconRationale: "Isometric box + pull arrow",
  },
  {
    id: "revolve",
    group: "solid",
    label: "Revolve",
    tooltip:
      "Revolve selected closed profile(s) about a sketch line (rotation axis)",
    icon: SolidRevolveIcon as LucideIcon,
    iconRationale: "Axis + sweep arc",
  },
  {
    id: "fillet",
    group: "solid",
    label: "Fillet",
    tooltip: "Fillet edges on the active solid feature",
    icon: SolidFilletIcon as LucideIcon,
    iconRationale: "Isometric corner with round",
  },
  {
    id: "chamfer",
    group: "solid",
    label: "Chamfer",
    tooltip: "Chamfer edges on the active solid feature",
    icon: SolidChamferIcon as LucideIcon,
    iconRationale: "Isometric corner with bevel",
  },
  {
    id: "pattern",
    group: "solid",
    label: "Pattern",
    tooltip: "Rectangular linear pattern of the active solid feature",
    icon: ArrayIcon as LucideIcon,
    iconRationale: "Spaced solid copies",
  },
  {
    id: "loft",
    group: "solid",
    label: "Loft",
    tooltip: "Loft through 2+ sketch features (select sketches in Features)",
    icon: Layers as LucideIcon,
    iconRationale: "Stacked profiles",
  },
  {
    id: "sweep",
    group: "solid",
    label: "Sweep",
    tooltip: "Sweep active profile sketch along selected path entities",
    icon: Spline as LucideIcon,
    iconRationale: "Profile along path",
  },
  {
    id: "pipe",
    group: "solid",
    label: "Pipe",
    tooltip: "Circular pipe along selected path entities",
    icon: Cylinder as LucideIcon,
    iconRationale: "Tube along path",
  },
  {
    id: "featureMirror",
    group: "solid",
    label: "Mirror",
    tooltip: "Mirror the active solid across Top/Front/Side",
    icon: FlipHorizontal2 as LucideIcon,
    iconRationale: "Mirrored solid",
  },
  {
    id: "shell",
    group: "solid",
    label: "Shell",
    tooltip:
      "Hollow the active solid with a wall thickness; click faces to open",
    icon: SolidShellIcon as LucideIcon,
    iconRationale: "Isometric hollow box",
  },
  {
    id: "thicken",
    group: "solid",
    label: "Thicken",
    tooltip: "Offset / thicken the active solid",
    icon: BoxSelect as LucideIcon,
    iconRationale: "Offset solid",
  },
  {
    id: "draft",
    group: "solid",
    label: "Draft",
    tooltip: "Draft faces of the active solid",
    icon: DraftingCompass as LucideIcon,
    iconRationale: "Draft angle",
  },
  {
    id: "hole",
    group: "solid",
    label: "Hole",
    tooltip: "Cut a cylindrical hole in the active solid",
    icon: CircleDot as LucideIcon,
    iconRationale: "Hole cut",
  },
  {
    id: "faceOffset",
    group: "solid",
    label: "Face offset",
    tooltip:
      "Offset a face along its normal (planar or freeform; pick face → distance mm)",
    icon: Move3d as LucideIcon,
    iconRationale: "Push/pull face along normal",
  },
  {
    id: "edgeMove",
    group: "solid",
    label: "Edge move",
    tooltip: "Move a solid edge by dx dy dz (mm); adjacent faces update",
    icon: Move as LucideIcon,
    iconRationale: "Translate edge",
  },
  {
    id: "imprint",
    group: "solid",
    label: "Imprint",
    tooltip:
      "Imprint a sketch onto a planar face and pad/pocket (pick face → sketch → distance)",
    icon: Layers as LucideIcon,
    iconRationale: "Sketch region on face",
  },
  {
    id: "surface",
    group: "solid",
    label: "Surface",
    tooltip:
      "Create a ruled/loft surface from sketches; optional thickness. CV edit = edit source sketches.",
    icon: Spline as LucideIcon,
    iconRationale: "Open surface / shell",
  },
  {
    id: "fuseAll",
    group: "solid",
    label: "Fuse all",
    tooltip: "Fuse all independent solid bodies into one",
    icon: Merge as LucideIcon,
    iconRationale: "Merge bodies",
  },
  {
    id: "cut",
    group: "solid",
    label: "Cut",
    tooltip: "Boolean cut of the last two solid features",
    icon: SolidCutIcon as LucideIcon,
    iconRationale: "Isometric A minus B",
  },
  {
    id: "fuse",
    group: "solid",
    label: "Fuse",
    tooltip: "Boolean fuse (union) of the last two solid features",
    icon: SolidFuseIcon as LucideIcon,
    iconRationale: "Two isometric solids joined",
  },
  {
    id: "common",
    group: "solid",
    label: "Common",
    tooltip: "Boolean common (intersection) of the last two solid features",
    icon: SolidCommonIcon as LucideIcon,
    iconRationale: "Overlapping isometric solids",
  },
  {
    id: "union",
    group: "boolean",
    label: "Union",
    tooltip: "Boolean union of selected closed profiles",
    icon: BooleanUnionIcon as LucideIcon,
    iconRationale: "Venn A ∪ B (overlapping disks)",
  },
  {
    id: "difference",
    group: "boolean",
    label: "Difference",
    tooltip: "Boolean difference (first minus rest)",
    icon: BooleanDifferenceIcon as LucideIcon,
    iconRationale: "Venn A − B (crescent + clip outline)",
  },
  {
    id: "intersect",
    group: "boolean",
    label: "Intersect",
    tooltip: "Boolean intersection",
    icon: BooleanIntersectIcon as LucideIcon,
    iconRationale: "Venn A ∩ B (lens filled)",
  },
  {
    id: "xor",
    group: "boolean",
    label: "XOR",
    tooltip: "Boolean exclusive or",
    icon: BooleanXorIcon as LucideIcon,
    iconRationale: "Venn A △ B (crescents, empty overlap)",
  },
  {
    id: "coincident",
    group: "constraint",
    label: "Coincident",
    tooltip: "Constraint: make two points coincident",
    icon: Link2,
    iconRationale: "Link points",
  },
  {
    id: "distance",
    group: "constraint",
    label: "Distance",
    tooltip: "Constraint: fixed distance between points",
    icon: Ruler,
    iconRationale: "Distance measure",
  },
  {
    id: "horizontal",
    group: "constraint",
    label: "Horizontal",
    tooltip: "Constraint: line horizontal",
    icon: LevelHorizontalIcon as LucideIcon,
    iconRationale: "Spirit level (not MoveHorizontal arrows)",
  },
  {
    id: "vertical",
    group: "constraint",
    label: "Vertical",
    tooltip: "Constraint: line vertical",
    icon: LevelVerticalIcon as LucideIcon,
    iconRationale: "Upright spirit level (not MoveVertical arrows)",
  },
  {
    id: "parallel",
    group: "constraint",
    label: "Parallel",
    tooltip: "Constraint: two lines parallel",
    icon: ParallelIcon as LucideIcon,
    iconRationale: "Two slanted parallel strokes (∥), not Columns2 layout",
  },
  {
    id: "equal",
    group: "constraint",
    label: "Equal",
    tooltip: "Constraint: equal length",
    icon: Equal,
    iconRationale: "Equal",
  },
  {
    id: "angle",
    group: "constraint",
    label: "Angle",
    tooltip: "Constraint: angle between lines",
    icon: DraftingCompass,
    iconRationale: "Angle",
  },
  {
    id: "tangent",
    group: "constraint",
    label: "Tangent",
    tooltip: "Constraint: line tangent to circle",
    icon: TangentIcon as LucideIcon,
    iconRationale: "Line touching circle at one point (not Radius spoke)",
  },
];

export function toolDef(id: ToolId): ToolDef | undefined {
  return TOOL_CATALOG.find((t) => t.id === id);
}
