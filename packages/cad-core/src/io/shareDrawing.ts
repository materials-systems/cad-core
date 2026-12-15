import type { CadDocument } from "../domain/types";
import { documentToSvg, downloadSvg as defaultDownloadSvg } from "./svg";

export type ShareDrawingResult = "shared" | "downloaded" | "cancelled";

export type ShareDrawingDeps = {
  canShareFiles?: (files: File[]) => boolean;
  share?: (data: ShareData) => Promise<void>;
  downloadSvg?: (doc: CadDocument) => void;
};

export function svgShareFilename(name: string): string {
  return `${name.replace(/[^\w.-]+/g, "_") || "drawing"}.svg`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/**
 * Web Share the drawing SVG when the user agent can share files.
 * Otherwise download the same SVG. Never opens the cloud drawer —
 * hosts expose cloud as an explicit command-palette item when
 * `hasCloudDrawer()` is true.
 */
export async function shareOrDownloadSvg(
  doc: CadDocument,
  deps: ShareDrawingDeps = {},
): Promise<ShareDrawingResult> {
  const file = new File([documentToSvg(doc)], svgShareFilename(doc.name), {
    type: "image/svg+xml",
  });
  const canShareFiles =
    deps.canShareFiles ??
    ((files: File[]) => navigator.canShare?.({ files }) === true);
  const share =
    deps.share ??
    (async (data: ShareData) => {
      await navigator.share(data);
    });
  const download = deps.downloadSvg ?? defaultDownloadSvg;

  try {
    if (canShareFiles([file])) {
      await share({
        files: [file],
        title: doc.name,
        text: `${doc.name} — CAD drawing`,
      });
      return "shared";
    }
  } catch (err) {
    if (isAbortError(err)) return "cancelled";
  }

  download(doc);
  return "downloaded";
}
