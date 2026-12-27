import {
  normalizeTitleBlock,
  normalizeTitleBlockStyle,
  titleBlockSize,
} from "./titleBlock";
import { normalizeSheetFrameStyle } from "./sheetFrame";
import {
  normalizeProjectionAngle,
  normalizeSheetSize,
} from "./sheetFormats";
import type {
  SheetOrientation,
  SheetSettings,
  SheetSize,
  TitleBlock,
  TitleBlockStyle,
} from "./types";
import { SHEET_SIZE_MM } from "./types";

/** Portrait catalog size, or swapped for landscape. */
export function sheetExtentMm(
  size: SheetSize,
  orientation: SheetOrientation = "portrait",
): {
  width: number;
  height: number;
} {
  const base = SHEET_SIZE_MM[size];
  if (orientation === "landscape") {
    return { width: base.height, height: base.width };
  }
  return { width: base.width, height: base.height };
}

/**
 * Bottom-right title block in sheet coords
 * (origin bottom-left of sheet, +Y up).
 * DIN 6771-1 is 180×27 mm; ISO 7200 is 180 mm wide with unverified height.
 * Right and bottom margins stay 10 mm (ISO 5457 other-edge margin).
 */
export function titleBlockRect(
  size: SheetSize,
  orientation: SheetOrientation = "portrait",
  style: TitleBlockStyle = "din6771",
): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const { width } = sheetExtentMm(size, orientation);
  const margin = 10;
  const { w, h } = titleBlockSize(style);
  return {
    x: Math.max(margin, width - w - margin),
    y: margin,
    w,
    h,
  };
}

export type SheetPatch = Partial<Omit<SheetSettings, "titleBlock">> & {
  titleBlock?: Partial<TitleBlock>;
};

export function patchSheet(sheet: SheetSettings, patch: SheetPatch): SheetSettings {
  const nextBlock = patch.titleBlock
    ? normalizeTitleBlock({ ...sheet.titleBlock, ...patch.titleBlock })
    : normalizeTitleBlock(sheet.titleBlock);
  const merged: SheetSettings = {
    ...sheet,
    orientation: sheet.orientation ?? "portrait",
    ...patch,
    titleBlock: nextBlock,
  };
  return {
    ...merged,
    size: normalizeSheetSize(merged.size),
    titleBlockStyle: normalizeTitleBlockStyle(
      patch.titleBlockStyle ?? sheet.titleBlockStyle,
    ),
    sheetFrame: normalizeSheetFrameStyle(patch.sheetFrame ?? sheet.sheetFrame),
    projection: normalizeProjectionAngle(
      patch.projection ?? sheet.projection,
    ),
  };
}
