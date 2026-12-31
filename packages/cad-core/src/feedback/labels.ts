import type { FeedbackLabels } from "./types";

export const DEFAULT_FEEDBACK_LABELS: FeedbackLabels = {
  button: "Feedback",
  title: "Send feedback",
  lead: "What is going on?",
  categories: {
    broken: "Doesn't work",
    missing: "Something's missing",
    confusing: "I don't understand",
    crash: "It crashed",
    idea: "Idea",
  },
  commentLabel: "Comment (optional)",
  commentPlaceholder: "Tell us a bit more…",
  includeScreenshot: "Include screenshot",
  send: "Send",
  cancel: "Cancel",
  success: "Thanks — we got your report.",
  error: "Couldn't send. Try again.",
  close: "Close",
  sending: "Sending…",
};

export function mergeFeedbackLabels(
  overrides?: CreateLabelsOverride,
): FeedbackLabels {
  return {
    ...DEFAULT_FEEDBACK_LABELS,
    ...overrides,
    categories: {
      ...DEFAULT_FEEDBACK_LABELS.categories,
      ...overrides?.categories,
    },
  };
}

type CreateLabelsOverride = Partial<FeedbackLabels> & {
  categories?: Partial<FeedbackLabels["categories"]>;
};
