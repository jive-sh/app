/**
 * Whether a build of the app newer than the installed one exists: one that runs a newer runtime, so it brings native
 * code an over-the-air update can't. The app fetches it by itself (`index.ts`); `install` fetches it again.
 */
export type BuildUpdate =
  | { readonly kind: "none" }
  | { readonly kind: "available"; readonly runtimeVersion: string; readonly install: () => void };

/** What the line at the bottom of every page adds while a newer build waits to be installed. */
export function buildUpdateText(update: BuildUpdate): string | undefined {
  return update.kind === "available" ? `New app build ${update.runtimeVersion}` : undefined;
}
