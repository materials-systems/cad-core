export { captureAppScreenshot, FEEDBACK_SCREENSHOT_MAX_WIDTH } from "./capture";
export { createFeedback } from "./createFeedback";
export { CRASH_DEBOUNCE_MS, installCrashHandler } from "./crashHandler";
export { DEFAULT_FEEDBACK_LABELS, mergeFeedbackLabels } from "./labels";
export {
  collectFeedbackContext,
  errorFromErrorEvent,
  errorFromRejectionReason,
  isFeedbackCategory,
  shapeFeedbackReport,
} from "./report";
export { FEEDBACK_CATEGORIES } from "./types";
export type {
  CreateFeedbackOptions,
  FeedbackCategory,
  FeedbackContext,
  FeedbackErrorInfo,
  FeedbackHandle,
  FeedbackLabels,
  FeedbackPrefill,
  FeedbackReport,
  FeedbackViewport,
} from "./types";
