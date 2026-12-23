import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { getCoreConfig } from "../core/config";
import {
  resolveMaterialLibrary,
  type MaterialLibraryConfig,
  type ResolvedMaterialLibrary,
} from "../domain/materials";

const MaterialLibraryContext = createContext<MaterialLibraryConfig | null>(
  null,
);

/**
 * Optional host override for the material catalog / browse link.
 * Falls back to `setCoreConfig({ materialLibrary })`, then the built-in catalog.
 */
export function MaterialProvider({
  value,
  children,
}: {
  value?: MaterialLibraryConfig | null;
  children: ReactNode;
}) {
  return (
    <MaterialLibraryContext.Provider value={value ?? null}>
      {children}
    </MaterialLibraryContext.Provider>
  );
}

export function useMaterialLibrary(): ResolvedMaterialLibrary {
  const ctx = useContext(MaterialLibraryContext);
  const fromConfig = getCoreConfig().materialLibrary;
  return useMemo(
    () => resolveMaterialLibrary(ctx ?? fromConfig),
    [ctx, fromConfig],
  );
}
