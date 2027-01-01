import {
  errorFromErrorEvent,
  errorFromRejectionReason,
} from "./report";
import type { FeedbackHandle, FeedbackPrefill } from "./types";

export const CRASH_DEBOUNCE_MS = 30_000;

function feedbackIsBusy(): boolean {
  return Boolean(
    document.querySelector(
      "[data-cad-feedback-busy], [data-cad-feedback-sheet]",
    ),
  );
}

/**
 * Open the feedback sheet on `window` `error` / `unhandledrejection`.
 * Debounced to at most once per 30s. Never re-opens while the sheet is
 * visible or capturing, so a fault inside the widget cannot loop.
 */
export function installCrashHandler(feedback: FeedbackHandle): () => void {
  let lastOpenAt = 0;
  let latched = false;

  const openCrash = (prefill: FeedbackPrefill) => {
    if (latched) return;
    if (feedbackIsBusy()) return;
    const now = Date.now();
    if (now - lastOpenAt < CRASH_DEBOUNCE_MS) return;
    lastOpenAt = now;
    try {
      feedback.open(prefill);
    } catch {
      latched = true;
    }
  };

  const onError = (event: ErrorEvent) => {
    const err = errorFromErrorEvent(event);
    openCrash({
      category: "crash",
      comment: err.message,
      error: err,
    });
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    const err = errorFromRejectionReason(event.reason);
    openCrash({
      category: "crash",
      comment: err.message,
      error: err,
    });
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
