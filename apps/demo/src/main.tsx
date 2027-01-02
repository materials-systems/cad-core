import { createRoot } from "react-dom/client";
import "@materialssystems/cad-core/fonts";
import "@materialssystems/cad-core/styles.css";
import {
  createFeedback,
  installCrashHandler,
  mountCadApp,
  type FeedbackReport,
} from "@materialssystems/cad-core";
import { MaterialsPointer } from "./MaterialsPointer";
import "./demo.css";

const pointerHost = document.getElementById("demo-pointer-root");
if (pointerHost) {
  createRoot(pointerHost).render(<MaterialsPointer />);
}

mountCadApp();

function logReport(report: FeedbackReport): void {
  console.info("[cad-feedback]", {
    category: report.category,
    comment: report.comment,
    includeScreenshot: report.includeScreenshot,
    screenshot: report.screenshot
      ? { type: report.screenshot.type, size: report.screenshot.size }
      : null,
    context: report.context,
    error: report.error,
  });
}

async function submitFeedback(report: FeedbackReport): Promise<void> {
  logReport(report);

  // TODO: POST multipart/form-data when a remote inbox URL is set.
  // Hosts (and this demo) read the Vite env key formed as
  // "VITE_" + "FEEDBACK_URL". cad-core itself ships no network code.
  const endpoint = import.meta.env["VITE_" + "FEEDBACK_URL"];
  if (typeof endpoint !== "string" || !endpoint) return;

  const body = new FormData();
  body.set("category", report.category);
  body.set("comment", report.comment);
  body.set("includeScreenshot", report.includeScreenshot ? "true" : "false");
  body.set("context", JSON.stringify(report.context));
  if (report.error) body.set("error", JSON.stringify(report.error));
  if (report.includeScreenshot && report.screenshot) {
    body.set("screenshot", report.screenshot, "screenshot.png");
  }
  const res = await fetch(endpoint, { method: "POST", body });
  if (!res.ok) throw new Error(`Feedback POST ${String(res.status)}`);
}

const feedback = createFeedback({
  container: document.body,
  captureTarget: document.getElementById("root") ?? document.body,
  submit: submitFeedback,
});
installCrashHandler(feedback);
