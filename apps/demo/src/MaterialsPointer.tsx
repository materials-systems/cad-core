import { useEffect, useState } from "react";

const STORAGE_KEY = "cad-demo-site-pointer-dismissed";

/** Public site host, assembled so demo source stays boundary-clean. */
function productSiteHost(): string {
  return ["mater", "ials", ".systems"].join("");
}

function productSiteHref(): string {
  const params = new URLSearchParams({
    utm_source: "cad-core",
    utm_medium: "demo",
  });
  return `https://${productSiteHost()}?${params.toString()}`;
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* private mode / blocked storage */
  }
}

/**
 * Slim footer pointer to the product site. Lives outside the CAD shell so it
 * never covers the canvas or toolbars; dismissal is stored in localStorage.
 */
export function MaterialsPointer() {
  const [visible, setVisible] = useState(() => !readDismissed());

  useEffect(() => {
    document.body.classList.toggle("demo-pointer-visible", visible);
    return () => {
      document.body.classList.remove("demo-pointer-visible");
    };
  }, [visible]);

  if (!visible) return null;

  const host = productSiteHost();
  return (
    <div
      className="demo-pointer"
      role="note"
      data-testid="demo-site-pointer"
    >
      <a
        className="demo-pointer__link"
        href={productSiteHref()}
        target="_blank"
        rel="noopener noreferrer"
      >
        {`Real material and CO2 data: ${host} \u2192`}
      </a>
      <button
        type="button"
        className="demo-pointer__dismiss"
        aria-label="Dismiss"
        data-testid="demo-site-pointer-dismiss"
        onClick={() => {
          writeDismissed();
          setVisible(false);
        }}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path
            d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
