import {
  FEEDBACK_CATEGORIES,
  type FeedbackCategory,
  type FeedbackContext,
  type FeedbackErrorInfo,
  type FeedbackReport,
} from "./types";

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return (
    typeof value === "string" &&
    (FEEDBACK_CATEGORIES as readonly string[]).includes(value)
  );
}

export function collectFeedbackContext(
  now: Date = new Date(),
  appVersion?: string,
): FeedbackContext {
  const viewport =
    typeof window === "undefined"
      ? { width: 0, height: 0 }
      : { width: window.innerWidth, height: window.innerHeight };
  const context: FeedbackContext = {
    url: typeof location === "undefined" ? "" : location.href,
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    viewport,
    timestamp: now.toISOString(),
  };
  if (appVersion) context.appVersion = appVersion;
  return context;
}

export function errorFromErrorEvent(event: ErrorEvent): FeedbackErrorInfo {
  const err = event.error instanceof Error ? event.error : null;
  return {
    message: err?.message || event.message || "Unknown error",
    stack: err?.stack || "",
    source: event.filename || "error",
  };
}

export function errorFromRejectionReason(reason: unknown): FeedbackErrorInfo {
  if (reason instanceof Error) {
    return {
      message: reason.message || "Unhandled rejection",
      stack: reason.stack || "",
      source: "unhandledrejection",
    };
  }
  return {
    message: typeof reason === "string" ? reason : "Unhandled rejection",
    stack: "",
    source: "unhandledrejection",
  };
}

export type ShapeFeedbackReportInput = {
  category: FeedbackCategory;
  comment: string;
  screenshot: Blob | null;
  includeScreenshot: boolean;
  context?: Partial<FeedbackContext>;
  error?: FeedbackErrorInfo;
  now?: Date;
};

/** Build the host-facing report. Screenshot is omitted when the user unticks it. */
export function shapeFeedbackReport(
  input: ShapeFeedbackReportInput,
): FeedbackReport {
  const context = collectFeedbackContext(input.now);
  const report: FeedbackReport = {
    category: input.category,
    comment: input.comment.trim(),
    includeScreenshot: input.includeScreenshot,
    screenshot: input.includeScreenshot ? input.screenshot : null,
    context: {
      ...context,
      ...input.context,
      viewport: input.context?.viewport ?? context.viewport,
    },
  };
  if (input.error) report.error = input.error;
  return report;
}
