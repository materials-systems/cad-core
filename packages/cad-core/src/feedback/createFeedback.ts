import { captureAppScreenshot } from "./capture";
import { mergeFeedbackLabels } from "./labels";
import { isFeedbackCategory, shapeFeedbackReport } from "./report";
import type {
  CreateFeedbackOptions,
  FeedbackCategory,
  FeedbackErrorInfo,
  FeedbackHandle,
  FeedbackLabels,
  FeedbackPrefill,
} from "./types";
import { FEEDBACK_CATEGORIES } from "./types";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type SheetStatus = "form" | "sending" | "success" | "error";

type SheetState = {
  open: boolean;
  status: SheetStatus;
  category: FeedbackCategory | null;
  comment: string;
  includeScreenshot: boolean;
  screenshot: Blob | null;
  previewUrl: string | null;
  error: FeedbackErrorInfo | undefined;
};

function emptyState(): SheetState {
  return {
    open: false,
    status: "form",
    category: null,
    comment: "",
    includeScreenshot: true,
    screenshot: null,
    previewUrl: null,
    error: undefined,
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (value === true) {
      node.setAttribute(key, "");
      continue;
    }
    if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) {
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

export function createFeedback(options: CreateFeedbackOptions): FeedbackHandle {
  const labels = mergeFeedbackLabels(options.labels);
  const root = el("div", {
    class: "cad-feedback-root",
    "data-cad-feedback-root": "",
    lang: options.locale ?? "en",
  });
  options.container.append(root);

  let destroyed = false;
  let submitGen = 0;
  let state = emptyState();
  let lastFocus: HTMLElement | null = null;

  const fab = el(
    "button",
    {
      type: "button",
      class: "cad-feedback-fab",
      "data-testid": "cad-feedback-fab",
      "aria-label": labels.button,
    },
    [labels.button],
  );
  root.append(fab);

  const overlay = el("div", {
    class: "cad-feedback-overlay",
    "data-testid": "cad-feedback-overlay",
    hidden: true,
  });
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay && state.status !== "sending") close();
  });
  const sheetHost = el("div");
  overlay.append(sheetHost);
  root.append(overlay);

  const setBusy = (busy: boolean) => {
    if (busy) root.setAttribute("data-cad-feedback-busy", "");
    else root.removeAttribute("data-cad-feedback-busy");
  };

  const revokePreview = () => {
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = null;
    }
  };

  const paint = () => {
    overlay.hidden = !state.open;
    fab.hidden = state.open;
    if (!state.open) {
      sheetHost.replaceChildren();
      return;
    }
    sheetHost.replaceChildren(renderSheet(state, labels, handlers));
    const dialog = sheetHost.querySelector<HTMLElement>("[data-cad-feedback-sheet]");
    dialog?.focus();
  };

  const handlers = {
    selectCategory: (category: FeedbackCategory) => {
      if (state.status !== "form") return;
      state = { ...state, category };
      paint();
    },
    comment: (value: string) => {
      state = { ...state, comment: value };
    },
    toggleScreenshot: (on: boolean) => {
      if (state.status !== "form") return;
      state = { ...state, includeScreenshot: on };
      paint();
    },
    cancel: () => {
      if (state.status === "sending") return;
      close();
    },
    close,
    send,
  };

  function close() {
    if (destroyed) return;
    submitGen += 1;
    revokePreview();
    state = emptyState();
    setBusy(false);
    paint();
    (lastFocus ?? fab).focus();
    lastFocus = null;
  }

  async function send() {
    const category = state.category;
    if (destroyed || !category) return;
    if (state.status !== "form" && state.status !== "error") return;
    const my = ++submitGen;
    state = { ...state, status: "sending" };
    paint();
    const report = shapeFeedbackReport({
      category,
      comment: state.comment,
      screenshot: state.screenshot,
      includeScreenshot: state.includeScreenshot,
      error: state.error,
    });
    try {
      await options.submit(report);
      if (destroyed || my !== submitGen) return;
      state = { ...state, status: "success" };
      paint();
    } catch {
      if (destroyed || my !== submitGen) return;
      state = { ...state, status: "error" };
      paint();
    }
  }

  async function openAsync(prefill?: FeedbackPrefill) {
    if (destroyed) return;
    if (state.open) {
      if (prefill) applyPrefill(prefill);
      paint();
      return;
    }
    lastFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : fab;
    setBusy(true);
    let screenshot: Blob | null = null;
    try {
      const target = options.captureTarget ?? document.body;
      screenshot = await captureAppScreenshot(target);
    } catch {
      screenshot = null;
    }
    if (destroyed) {
      setBusy(false);
      return;
    }
    revokePreview();
    const previewUrl = screenshot ? URL.createObjectURL(screenshot) : null;
    const next = emptyState();
    next.open = true;
    next.screenshot = screenshot;
    next.previewUrl = previewUrl;
    next.includeScreenshot = screenshot !== null;
    state = next;
    if (prefill) applyPrefill(prefill);
    setBusy(false);
    paint();
  }

  function applyPrefill(prefill: FeedbackPrefill) {
    if (prefill.category && isFeedbackCategory(prefill.category)) {
      state.category = prefill.category;
    }
    if (typeof prefill.comment === "string") state.comment = prefill.comment;
    if (prefill.error) state.error = prefill.error;
  }

  const onKey = (event: KeyboardEvent) => {
    if (!state.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handlers.cancel();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = sheetHost.querySelector<HTMLElement>("[data-cad-feedback-sheet]");
    if (!dialog) return;
    const nodes = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (n) => n.offsetParent !== null || n === dialog,
    );
    if (nodes.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  fab.addEventListener("click", () => {
    void openAsync();
  });
  window.addEventListener("keydown", onKey, true);

  return {
    open: (prefill?: FeedbackPrefill) => {
      void openAsync(prefill);
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      submitGen += 1;
      window.removeEventListener("keydown", onKey, true);
      revokePreview();
      root.remove();
    },
  };
}

function renderSheet(
  state: SheetState,
  labels: FeedbackLabels,
  handlers: {
    selectCategory: (category: FeedbackCategory) => void;
    comment: (value: string) => void;
    toggleScreenshot: (on: boolean) => void;
    cancel: () => void;
    close: () => void;
    send: () => void;
  },
): HTMLElement {
  const titleId = "cad-feedback-title";
  const dialog = el("div", {
    class: "cad-feedback-sheet",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": titleId,
    "data-cad-feedback-sheet": "",
    "data-testid": "cad-feedback-sheet",
    tabindex: "-1",
  });

  const handle = el("div", { class: "cad-feedback-sheet-handle", "aria-hidden": "true" });
  const header = el("header", { class: "cad-feedback-sheet-header" }, [
    el("h2", { id: titleId, class: "cad-feedback-sheet-title" }, [labels.title]),
  ]);

  if (state.status === "success") {
    dialog.append(
      handle,
      header,
      el("p", { class: "cad-feedback-status", role: "status" }, [labels.success]),
      actionRow([
        primaryButton(labels.close, handlers.close, { testid: "cad-feedback-close" }),
      ]),
    );
    return dialog;
  }

  if (state.status === "error") {
    dialog.append(
      handle,
      header,
      el("p", { class: "cad-feedback-status cad-feedback-status-error", role: "alert" }, [
        labels.error,
      ]),
      actionRow([
        secondaryButton(labels.cancel, handlers.cancel),
        primaryButton(labels.send, () => {
          void handlers.send();
        }),
      ]),
    );
    return dialog;
  }

  const busy = state.status === "sending";
  const lead = el("p", { class: "cad-feedback-lead" }, [labels.lead]);
  const group = el("div", {
    class: "cad-feedback-categories",
    role: "radiogroup",
    "aria-label": labels.lead,
  });
  for (const category of FEEDBACK_CATEGORIES) {
    const selected = state.category === category;
    const btn = el(
      "button",
      {
        type: "button",
        class: "cad-feedback-category",
        role: "radio",
        "aria-checked": selected ? "true" : "false",
        "data-category": category,
        "data-selected": selected ? "true" : "false",
        disabled: busy ? true : undefined,
      },
      [labels.categories[category]],
    );
    btn.addEventListener("click", () => handlers.selectCategory(category));
    group.append(btn);
  }

  const commentId = "cad-feedback-comment";
  const commentLabel = el("label", {
    class: "cad-feedback-comment-label",
    for: commentId,
  }, [labels.commentLabel]);
  const textarea = el("textarea", {
    id: commentId,
    class: "cad-feedback-comment",
    rows: "3",
    placeholder: labels.commentPlaceholder,
    disabled: busy ? true : undefined,
  });
  textarea.value = state.comment;
  textarea.addEventListener("input", () => handlers.comment(textarea.value));

  dialog.append(handle, header, lead, group, commentLabel, textarea);

  if (state.screenshot) {
    const shot = el("div", { class: "cad-feedback-shot" });
    const checkId = "cad-feedback-include-screenshot";
    const check = el("input", {
      type: "checkbox",
      id: checkId,
      class: "cad-feedback-shot-check",
      "data-testid": "cad-feedback-include-screenshot",
      disabled: busy ? true : undefined,
    }) as HTMLInputElement;
    check.checked = state.includeScreenshot;
    check.addEventListener("change", () => handlers.toggleScreenshot(check.checked));
    const checkLabel = el("label", { class: "cad-feedback-shot-label", for: checkId }, [
      check,
      labels.includeScreenshot,
    ]);
    shot.append(checkLabel);
    if (state.previewUrl) {
      const img = el("img", {
        class: state.includeScreenshot
          ? "cad-feedback-shot-preview"
          : "cad-feedback-shot-preview cad-feedback-shot-preview-off",
        alt: labels.includeScreenshot,
        "data-testid": "cad-feedback-screenshot",
      }) as HTMLImageElement;
      img.src = state.previewUrl;
      shot.append(img);
    }
    dialog.append(shot);
  }

  const sendBtn = primaryButton(
    busy ? labels.sending : labels.send,
    () => {
      void handlers.send();
    },
    {
      testid: "cad-feedback-send",
      disabled: busy || !state.category,
    },
  );
  dialog.append(
    actionRow([
      secondaryButton(labels.cancel, handlers.cancel, {
        disabled: busy,
        testid: "cad-feedback-cancel",
      }),
      sendBtn,
    ]),
  );
  return dialog;
}

function actionRow(children: HTMLElement[]): HTMLElement {
  return el("div", { class: "cad-feedback-actions" }, children);
}

function primaryButton(
  label: string,
  onClick: () => void,
  opts: { disabled?: boolean; testid?: string } = {},
): HTMLButtonElement {
  const btn = el("button", {
    type: "button",
    class: "cad-feedback-btn cad-feedback-btn-primary",
    disabled: opts.disabled ? true : undefined,
    "data-testid": opts.testid,
  }, [label]);
  btn.addEventListener("click", onClick);
  return btn;
}

function secondaryButton(
  label: string,
  onClick: () => void,
  opts: { disabled?: boolean; testid?: string } = {},
): HTMLButtonElement {
  const btn = el("button", {
    type: "button",
    class: "cad-feedback-btn cad-feedback-btn-secondary",
    disabled: opts.disabled ? true : undefined,
    "data-testid": opts.testid,
  }, [label]);
  btn.addEventListener("click", onClick);
  return btn;
}
