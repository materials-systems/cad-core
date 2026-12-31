import { toBlob } from "html-to-image";

export const FEEDBACK_SCREENSHOT_MAX_WIDTH = 1600;

const FEEDBACK_ROOT_SELECTOR = "[data-cad-feedback-root]";

function isFeedbackChrome(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return Boolean(node.closest(FEEDBACK_ROOT_SELECTOR));
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      if (typeof canvas.toBlob === "function") {
        canvas.toBlob((blob) => resolve(blob), "image/png");
        return;
      }
      const url = canvas.toDataURL("image/png");
      fetch(url)
        .then((r) => r.blob())
        .then(resolve, () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      resolve();
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export async function downscalePngBlob(
  blob: Blob,
  maxWidth = FEEDBACK_SCREENSHOT_MAX_WIDTH,
): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return blob;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return blob;
  }
  try {
    if (bitmap.width <= maxWidth) return blob;
    const height = Math.max(
      1,
      Math.round((bitmap.height * maxWidth) / bitmap.width),
    );
    const canvas = document.createElement("canvas");
    canvas.width = maxWidth;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0, maxWidth, height);
    return (await canvasToPngBlob(canvas)) ?? blob;
  } finally {
    bitmap.close();
  }
}

/**
 * Snapshot WebGL / 2D canvases onto a composite with the DOM UI.
 * Call this *before* the feedback sheet opens. WebGL hosts should set
 * `preserveDrawingBuffer` (or render one frame then capture) so the
 * drawing buffer is still readable.
 */
export async function captureAppScreenshot(
  target: HTMLElement,
): Promise<Blob | null> {
  await nextFrame();
  const rect = target.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  if (width < 2 && height < 2) return null;

  const dpr = Math.min(
    typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    2,
  );
  const composite = document.createElement("canvas");
  composite.width = Math.max(1, Math.round(width * dpr));
  composite.height = Math.max(1, Math.round(height * dpr));
  const ctx = composite.getContext("2d");
  if (!ctx) return null;
  ctx.scale(dpr, dpr);

  try {
    const domBlob = await toBlob(target, {
      cacheBust: true,
      pixelRatio: dpr,
      filter: (node) => {
        if (isFeedbackChrome(node)) return false;
        if (node instanceof HTMLCanvasElement) return false;
        return true;
      },
    });
    if (domBlob) {
      const url = URL.createObjectURL(domBlob);
      try {
        const img = await loadImage(url);
        ctx.drawImage(img, 0, 0, width, height);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  } catch {
    // DOM clone can fail (cross-origin fonts, test DOM). Canvas overlay still runs.
  }

  for (const canvas of target.querySelectorAll("canvas")) {
    if (isFeedbackChrome(canvas)) continue;
    const r = canvas.getBoundingClientRect();
    const dx = r.left - rect.left;
    const dy = r.top - rect.top;
    if (r.width < 1 || r.height < 1) continue;
    try {
      ctx.drawImage(canvas, dx, dy, r.width, r.height);
    } catch {
      try {
        const url = canvas.toDataURL("image/png");
        const img = await loadImage(url);
        ctx.drawImage(img, dx, dy, r.width, r.height);
      } catch {
        // tainted or empty buffer — skip this canvas
      }
    }
  }

  const raw = await canvasToPngBlob(composite);
  if (!raw) return null;
  return downscalePngBlob(raw);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}
