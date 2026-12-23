/**
 * Runtime-configurable core defaults.
 * Product code calls setCoreConfig() before the store or UI boot.
 * Neutral defaults (empty company, no cookie domain, generic theme key)
 * keep the extractable core free of product branding.
 */

import type { MaterialLibraryConfig } from "../domain/types";

export type LocaleCookieDomainFn = (hostname: string) => string;

export type CoreConfig = {
  /** Default title-block company for new documents. */
  titleBlockCompany: string;
  /**
   * Return a cookie Domain attribute value (e.g. ".example.com") for the
   * current hostname, or "" for a host-only cookie.
   */
  localeCookieDomain: LocaleCookieDomainFn;
  /**
   * Cookie, localStorage, and custom-event name for the UI locale.
   * Core default is `cad-locale`. Hosts override via setCoreConfig().
   */
  localeStorageKey: string;
  /** localStorage key for the light/dark theme preference. */
  themeStorageKey: string;
  /** Generic app name shown in the core-only header and launch screen. */
  appTitle: string;
  /** Core-only launch: start a blank document. */
  onNewProject?: () => void;
  /** Core-only launch: load a JSON or ASCII DXF document string. */
  onOpenProjectJson?: (text: string, filename?: string) => void;
  /**
   * Optional host material library (catalog, search, browse URL).
   * When omitted, cad-core uses the built-in generic catalog.
   */
  materialLibrary?: MaterialLibraryConfig;
};

const DEFAULT_CONFIG: CoreConfig = {
  titleBlockCompany: "",
  localeCookieDomain: () => "",
  localeStorageKey: "cad-locale",
  themeStorageKey: "cad-theme",
  appTitle: "CAD",
};

let config: CoreConfig = { ...DEFAULT_CONFIG };

export function setCoreConfig(partial: Partial<CoreConfig>): void {
  config = { ...config, ...partial };
}

export function getCoreConfig(): CoreConfig {
  return config;
}

/** Test-only: restore factory defaults. */
export function resetCoreConfig(): void {
  config = { ...DEFAULT_CONFIG };
}
