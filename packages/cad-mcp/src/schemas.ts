import { z } from "zod";
import type { EntityDraft, ExportFormat } from "./session.js";

export const vec2 = z.object({ x: z.number(), y: z.number() });
export const lineStyle = z.enum(["solid", "dashed", "center"]).optional();

const finite = z.number().finite();

export const dimensionTolerance = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }),
    z.object({ kind: z.literal("symmetric"), value: finite }),
    z.object({ kind: z.literal("deviation"), upper: finite, lower: finite }),
    z.object({ kind: z.literal("limits"), upper: finite, lower: finite }),
    z.object({
      kind: z.literal("fit"),
      designation: z.string(),
      upper: finite.optional(),
      lower: finite.optional(),
    }),
  ])
  .superRefine((val, ctx) => {
    if (val.kind === "symmetric" && val.value < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "symmetric value must be ≥ 0",
        path: ["value"],
      });
    }
    if (
      (val.kind === "deviation" || val.kind === "limits") &&
      val.lower > val.upper
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "upper must be ≥ lower",
        path: ["upper"],
      });
    }
    if (
      val.kind === "fit" &&
      val.upper !== undefined &&
      val.lower !== undefined &&
      val.lower > val.upper
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "upper must be ≥ lower",
        path: ["upper"],
      });
    }
  });

export const gdtCharacteristic = z.enum([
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
]);
export const gdtMaterialCondition = z.enum(["mmc", "lmc"]);
export const gdtDatumRef = z.object({
  letter: z.string().min(1),
  materialCondition: gdtMaterialCondition.optional(),
});

export const entityDraft = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("line"),
    start: vec2,
    end: vec2,
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("circle"),
    center: vec2,
    radius: z.number(),
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("arc"),
    center: vec2,
    radius: z.number(),
    startAngle: z.number(),
    endAngle: z.number(),
    ccw: z.boolean().optional(),
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("polyline"),
    vertices: z.array(vec2).min(2),
    closed: z.boolean().optional(),
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("spline"),
    controlPoints: z.array(vec2).min(2),
    closed: z.boolean().optional(),
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("text"),
    origin: vec2,
    content: z.string(),
    heightMm: z.number().optional(),
    rotationDeg: z.number().optional(),
    layer: z.string().optional(),
  }),
  z.object({
    type: z.literal("dimension"),
    from: vec2,
    to: vec2,
    offset: z.number().optional(),
    shownText: z.string().optional(),
    tolerance: dimensionTolerance.optional(),
    layer: z.string().optional(),
  }),
  z.object({
    type: z.literal("rect"),
    origin: vec2,
    width: z.number(),
    height: z.number(),
    layer: z.string().optional(),
    lineStyle,
  }),
  z.object({
    type: z.literal("gdtFrame"),
    origin: vec2,
    characteristic: gdtCharacteristic,
    value: z.number().positive(),
    diameter: z.boolean().optional(),
    materialCondition: gdtMaterialCondition.optional(),
    primary: gdtDatumRef.optional(),
    secondary: gdtDatumRef.optional(),
    tertiary: gdtDatumRef.optional(),
    rotationDeg: z.number().optional(),
    heightMm: z.number().positive().optional(),
    layer: z.string().optional(),
  }),
  z.object({
    type: z.literal("datumTag"),
    origin: vec2,
    letter: z.string().min(1),
    rotationDeg: z.number().optional(),
    heightMm: z.number().positive().optional(),
    filled: z.boolean().optional(),
    layer: z.string().optional(),
  }),
]);

export const createDrawingSchema = { name: z.string().optional() };
export const addEntitiesSchema = { entities: z.array(entityDraft).min(1) };
export const listEntitiesSchema = {};
export const setTitleBlockSchema = {
  title: z.string().optional(),
  drawingNo: z.string().optional(),
  bearb: z.string().optional(),
  gepr: z.string().optional(),
  company: z.string().optional(),
  scale: z.string().optional(),
  surface: z.string().optional(),
  zulAbw: z.string().optional(),
  sheet: z.string().optional(),
  revision: z.string().optional(),
};
export const runChecksSchema = {};
export const exportDrawingSchema = {
  format: z.enum(["json", "dxf", "svg"]),
};
export const helpSchema = {};

export type CreateDrawingArgs = z.infer<z.ZodObject<typeof createDrawingSchema>>;
export type AddEntitiesArgs = {
  entities: EntityDraft[];
};
export type SetTitleBlockArgs = z.infer<z.ZodObject<typeof setTitleBlockSchema>>;
export type ExportDrawingArgs = { format: ExportFormat };
