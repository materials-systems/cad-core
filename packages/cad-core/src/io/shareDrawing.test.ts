import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultDocument } from "../domain/document";
import { shareOrDownloadSvg } from "./shareDrawing";

describe("shareOrDownloadSvg", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses navigator.share with the SVG file when canShare({files}) is true", async () => {
    const doc = createDefaultDocument("My Drawing");
    const downloaded: string[] = [];
    const shared: ShareData[] = [];

    const result = await shareOrDownloadSvg(doc, {
      canShareFiles: () => true,
      share: async (data) => {
        shared.push(data);
      },
      downloadSvg: () => {
        downloaded.push("yes");
      },
    });

    expect(result).toBe("shared");
    expect(shared).toHaveLength(1);
    const files = shared[0]?.files ?? [];
    expect(files).toHaveLength(1);
    expect(files[0]?.name).toBe("My_Drawing.svg");
    expect(files[0]?.type).toBe("image/svg+xml");
    expect(shared[0]?.title).toBe("My Drawing");
    expect(downloaded).toEqual([]);
  });

  it("downloads the same SVG when file share is unavailable", async () => {
    const doc = createDefaultDocument("Part A");
    const downloaded: string[] = [];
    const shared: ShareData[] = [];

    const result = await shareOrDownloadSvg(doc, {
      canShareFiles: () => false,
      share: async (data) => {
        shared.push(data);
      },
      downloadSvg: (d) => {
        downloaded.push(d.name);
      },
    });

    expect(result).toBe("downloaded");
    expect(shared).toEqual([]);
    expect(downloaded).toEqual(["Part A"]);
  });

  it("does not download when the user cancels Web Share", async () => {
    const doc = createDefaultDocument("Cancel me");
    const downloaded: string[] = [];

    const result = await shareOrDownloadSvg(doc, {
      canShareFiles: () => true,
      share: async () => {
        throw new DOMException("AbortError", "AbortError");
      },
      downloadSvg: () => {
        downloaded.push("yes");
      },
    });

    expect(result).toBe("cancelled");
    expect(downloaded).toEqual([]);
  });

  it("downloads when Web Share throws a non-abort error", async () => {
    const doc = createDefaultDocument("Fail share");
    const downloaded: string[] = [];

    const result = await shareOrDownloadSvg(doc, {
      canShareFiles: () => true,
      share: async () => {
        throw new TypeError("share failed");
      },
      downloadSvg: (d) => {
        downloaded.push(d.name);
      },
    });

    expect(result).toBe("downloaded");
    expect(downloaded).toEqual(["Fail share"]);
  });
});
