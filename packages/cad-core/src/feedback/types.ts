export const FEEDBACK_CATEGORIES = [
  "broken",
  "missing",
  "confusing",
  "crash",
  "idea",
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export type FeedbackViewport = {
  width: number;
  height: number;
};

export type FeedbackContext = {
  url: string;
  userAgent: string;
  viewport: FeedbackViewport;
  appVersion?: string;
  timestamp: string;
};

export type FeedbackErrorInfo = {
  message: string;
  stack: string;
  source: string;
};

export type FeedbackReport = {
  category: FeedbackCategory;
  comment: string;
  screenshot: Blob | null;
  includeScreenshot: boolean;
  context: FeedbackContext;
  error?: FeedbackErrorInfo;
};

export type FeedbackPrefill = {
  category?: FeedbackCategory;
  comment?: string;
  error?: FeedbackErrorInfo;
};

export type FeedbackLabels = {
  button: string;
  title: string;
  lead: string;
  categories: Record<FeedbackCategory, string>;
  commentLabel: string;
  commentPlaceholder: string;
  includeScreenshot: string;
  send: string;
  cancel: string;
  success: string;
  error: string;
  close: string;
  sending: string;
};

export type CreateFeedbackOptions = {
  container: HTMLElement;
  submit: (report: FeedbackReport) => Promise<void>;
  captureTarget?: HTMLElement;
  locale?: string;
  labels?: Partial<FeedbackLabels> & {
    categories?: Partial<Record<FeedbackCategory, string>>;
  };
};

export type FeedbackHandle = {
  open: (prefill?: FeedbackPrefill) => void;
  destroy: () => void;
};
