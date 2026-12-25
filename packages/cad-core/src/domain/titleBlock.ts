import {
  DEFAULT_TITLE_BLOCK,
  type TitleBlock,
  type TitleBlockStyle,
} from "./types";

/** DIN 6771-1 Schriftfeld outer size (mm). */
export const DIN6771_W_MM = 180;
export const DIN6771_H_MM = 27;

/**
 * ISO 7200 title-block width, mm. Same block on every sheet size so it fits
 * the A4 drawing space (210 − 20 − 10).
 * https://isogram.design/guides/iso-5457-sheet-borders/
 * https://mechpilot.agentflowbind.com/standards/iso-7200-title-block/
 */
export const ISO7200_W_MM = 180;

/**
 * ISO 7200 cell heights (mm) — UNVERIFIED.
 * ISO 7200 specifies field names / character counts, not millimetre cell
 * sizes. 7 mm / 14 mm rows are configurable defaults used by many teaching
 * templates; they are not copied from the standard.
 */
export const ISO7200_ROW_MM = 7;
export const ISO7200_ROW_TALL_MM = 14;
export const ISO7200_H_MM = ISO7200_ROW_TALL_MM * 2 + ISO7200_ROW_MM * 3;

export type TitleBlockFieldGroup =
  | "identifying"
  | "descriptive"
  | "administrative"
  | "din6771";

export type TitleBlockFieldDef = {
  key: keyof TitleBlock;
  group: TitleBlockFieldGroup;
  required: boolean;
  /**
   * Recommended character count from IS 11665:2010 (identical with ISO 7200:2004
   * Tables 1–3). null = unspecified.
   * https://law.resource.org/pub/in/bis/S01/is.11665.2010.pdf
   * https://en.wikipedia.org/wiki/ISO_7200
   */
  recommendedChars: number | null;
  label: string;
};

/** Local cell in title-block space: origin top-left of the block, +Y down (mm). */
export type TitleBlockCell = {
  key: keyof TitleBlock;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
};

export function normalizeTitleBlockStyle(raw: unknown): TitleBlockStyle {
  return raw === "iso7200" ? "iso7200" : "din6771";
}

/**
 * DIN 6771-1 fields used by the empty-field check and the inspector.
 * Labels match the printed block.
 */
export const DIN6771_FIELDS: TitleBlockFieldDef[] = [
  { key: "title", group: "din6771", required: true, recommendedChars: null, label: "title (Benennung)" },
  { key: "drawingNo", group: "din6771", required: true, recommendedChars: null, label: "drawing number" },
  { key: "bearb", group: "din6771", required: true, recommendedChars: null, label: "drawn by (Bearb.)" },
  { key: "gepr", group: "din6771", required: true, recommendedChars: null, label: "checked by (Gepr.)" },
  { key: "company", group: "din6771", required: true, recommendedChars: null, label: "company" },
  { key: "scale", group: "din6771", required: true, recommendedChars: null, label: "scale" },
  { key: "surface", group: "din6771", required: true, recommendedChars: null, label: "surface" },
  { key: "zulAbw", group: "din6771", required: true, recommendedChars: null, label: "permissible deviations" },
];

/**
 * ISO 7200 field set (identifying / descriptive / administrative).
 * Mandatory vs optional and character counts: IS 11665:2010 Tables 1–3
 * (public identical adoption of ISO 7200:2004).
 * https://law.resource.org/pub/in/bis/S01/is.11665.2010.pdf
 * https://mechpilot.agentflowbind.com/standards/iso-7200-title-block/
 */
export const ISO7200_FIELDS: TitleBlockFieldDef[] = [
  { key: "legalOwner", group: "identifying", required: true, recommendedChars: null, label: "legal owner" },
  { key: "identificationNumber", group: "identifying", required: true, recommendedChars: 16, label: "identification / drawing number" },
  { key: "revisionIndex", group: "identifying", required: false, recommendedChars: 2, label: "revision index" },
  { key: "dateOfIssue", group: "identifying", required: true, recommendedChars: 10, label: "date of issue" },
  { key: "sheetNumber", group: "identifying", required: true, recommendedChars: 4, label: "sheet number" },
  { key: "title", group: "descriptive", required: true, recommendedChars: 25, label: "title" },
  { key: "supplementaryTitle", group: "descriptive", required: false, recommendedChars: 50, label: "supplementary title" },
  { key: "responsibleDepartment", group: "administrative", required: false, recommendedChars: 10, label: "responsible department" },
  { key: "technicalReference", group: "administrative", required: false, recommendedChars: 20, label: "technical reference" },
  { key: "documentType", group: "administrative", required: true, recommendedChars: 30, label: "document type" },
  { key: "approvalPerson", group: "administrative", required: true, recommendedChars: 20, label: "approval person" },
  { key: "creator", group: "administrative", required: true, recommendedChars: 20, label: "creator" },
  { key: "classification", group: "administrative", required: false, recommendedChars: null, label: "classification / keywords" },
  { key: "documentStatus", group: "administrative", required: false, recommendedChars: 20, label: "document status" },
  { key: "pageCount", group: "administrative", required: false, recommendedChars: 4, label: "page count" },
  { key: "language", group: "identifying", required: false, recommendedChars: 4, label: "language" },
];

export function titleBlockFieldsForStyle(
  style: TitleBlockStyle,
): TitleBlockFieldDef[] {
  return style === "iso7200" ? ISO7200_FIELDS : DIN6771_FIELDS;
}

export function requiredTitleBlockFields(
  style: TitleBlockStyle,
): TitleBlockFieldDef[] {
  return titleBlockFieldsForStyle(style).filter((f) => f.required);
}

export type TitleBlockEditorGroup = {
  id: string;
  headingKey: string;
  fields: Array<{ key: keyof TitleBlock; label: string }>;
};

export function titleBlockEditorGroups(
  style: TitleBlockStyle,
): TitleBlockEditorGroup[] {
  if (style === "iso7200") {
    const groups: TitleBlockFieldGroup[] = [
      "identifying",
      "descriptive",
      "administrative",
    ];
    return groups.map((id) => ({
      id,
      headingKey: id,
      fields: ISO7200_FIELDS.filter((f) => f.group === id).map((f) => ({
        key: f.key,
        label: f.label,
      })),
    }));
  }
  return [
    {
      id: "top",
      headingKey: "topStrip",
      fields: [
        { key: "zulAbw", label: "Zul. Abw." },
        { key: "surface", label: "Oberfl." },
        { key: "scale", label: "Maßstab" },
      ],
    },
    {
      id: "signatures",
      headingKey: "signatures",
      fields: [
        { key: "bearb", label: "Bearb." },
        { key: "bearbDate", label: "Bearb. date" },
        { key: "gepr", label: "Gepr." },
        { key: "geprDate", label: "Gepr. date" },
        { key: "norm", label: "Norm" },
        { key: "normDate", label: "Norm date" },
      ],
    },
    {
      id: "identification",
      headingKey: "identification",
      fields: [
        { key: "title", label: "Benennung" },
        { key: "drawingNo", label: "Zeichnungsnummer" },
        { key: "replaces", label: "Ersatz für" },
        { key: "replacedBy", label: "Ersetzt durch" },
        { key: "revision", label: "Rev" },
        { key: "sheet", label: "Blatt" },
        { key: "company", label: "Company" },
      ],
    },
  ];
}

/**
 * ISO 7200 cells in local block coords (top-left origin, +Y down).
 * Width 180 mm is sourced (see ISO7200_W_MM). Row heights are UNVERIFIED
 * configurable defaults (ISO7200_ROW_MM / ISO7200_ROW_TALL_MM).
 */
export function iso7200FieldLayout(): {
  width: number;
  height: number;
  cells: TitleBlockCell[];
} {
  const W = ISO7200_W_MM;
  const tall = ISO7200_ROW_TALL_MM;
  const row = ISO7200_ROW_MM;
  const y0 = 0;
  const y1 = tall;
  const y2 = tall * 2;
  const y3 = y2 + row;
  const y4 = y3 + row;
  const byKey = (key: keyof TitleBlock) =>
    ISO7200_FIELDS.find((f) => f.key === key)?.label ?? String(key);
  const cell = (
    key: keyof TitleBlock,
    x: number,
    y: number,
    w: number,
    h: number,
  ): TitleBlockCell => ({ key, x, y, w, h, label: byKey(key) });
  const cells: TitleBlockCell[] = [
    cell("legalOwner", 0, y0, W, tall),
    cell("title", 0, y1, 90, tall),
    cell("supplementaryTitle", 90, y1, 90, tall),
    cell("identificationNumber", 0, y2, 70, row),
    cell("revisionIndex", 70, y2, 20, row),
    cell("dateOfIssue", 90, y2, 40, row),
    cell("sheetNumber", 130, y2, 25, row),
    cell("pageCount", 155, y2, 25, row),
    cell("creator", 0, y3, 45, row),
    cell("approvalPerson", 45, y3, 45, row),
    cell("responsibleDepartment", 90, y3, 45, row),
    cell("technicalReference", 135, y3, 45, row),
    cell("documentType", 0, y4, 50, row),
    cell("documentStatus", 50, y4, 40, row),
    cell("classification", 90, y4, 50, row),
    cell("language", 140, y4, 40, row),
  ];
  return { width: W, height: ISO7200_H_MM, cells };
}

export function titleBlockSize(style: TitleBlockStyle): {
  w: number;
  h: number;
} {
  if (style === "iso7200") return { w: ISO7200_W_MM, h: ISO7200_H_MM };
  return { w: DIN6771_W_MM, h: DIN6771_H_MM };
}

function firstNonEmpty(...values: Array<string | undefined>): string {
  for (const v of values) {
    if (v != null && v !== "") return v;
  }
  return "";
}

/** Normalize partial / legacy title-block data to the current field set. */
export function normalizeTitleBlock(
  raw: Partial<TitleBlock> | undefined | null,
): TitleBlock {
  const d = DEFAULT_TITLE_BLOCK();
  if (!raw) return d;
  const surface = raw.surface || raw.material || d.surface;
  const bearb = raw.bearb || raw.drawnBy || d.bearb;
  const bearbDate = raw.bearbDate || raw.date || d.bearbDate;
  const company = raw.company || raw.legalOwner || d.company;
  const drawingNo = raw.drawingNo || raw.identificationNumber || d.drawingNo;
  const revision = raw.revision || raw.revisionIndex || d.revision;
  const sheet = raw.sheet || raw.sheetNumber || d.sheet;
  const gepr = raw.gepr || raw.approvalPerson || d.gepr;
  const legalOwner = firstNonEmpty(raw.legalOwner, raw.company, d.legalOwner);
  const identificationNumber = firstNonEmpty(
    raw.identificationNumber,
    raw.drawingNo,
    d.identificationNumber,
  );
  const revisionIndex = firstNonEmpty(
    raw.revisionIndex,
    raw.revision,
    d.revisionIndex,
  );
  const dateOfIssue = firstNonEmpty(
    raw.dateOfIssue,
    raw.date,
    raw.bearbDate,
    d.dateOfIssue,
  );
  const sheetNumber = firstNonEmpty(raw.sheetNumber, raw.sheet, d.sheetNumber);
  const creator = firstNonEmpty(raw.creator, raw.bearb, raw.drawnBy, d.creator);
  const approvalPerson = firstNonEmpty(
    raw.approvalPerson,
    raw.gepr,
    d.approvalPerson,
  );
  return {
    ...d,
    ...raw,
    surface,
    bearb,
    bearbDate,
    material: raw.material ?? surface,
    drawnBy: raw.drawnBy ?? bearb,
    date: raw.date ?? bearbDate,
    company,
    drawingNo,
    revision,
    sheet,
    gepr,
    legalOwner,
    identificationNumber,
    revisionIndex,
    dateOfIssue,
    sheetNumber,
    creator,
    approvalPerson,
    supplementaryTitle: raw.supplementaryTitle ?? d.supplementaryTitle,
    responsibleDepartment:
      raw.responsibleDepartment ?? d.responsibleDepartment,
    technicalReference: raw.technicalReference ?? d.technicalReference,
    documentType: raw.documentType ?? d.documentType,
    classification: raw.classification ?? d.classification,
    documentStatus: raw.documentStatus ?? d.documentStatus,
    pageCount: raw.pageCount ?? d.pageCount,
    language: raw.language ?? d.language,
  };
}
