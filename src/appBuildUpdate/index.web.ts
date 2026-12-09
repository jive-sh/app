import type { BuildUpdate } from "./interface";

export * from "./interface";

/** The website runs what it was served, so there is no build to install. */
export const useBuildUpdate = (): BuildUpdate => ({ kind: "none" });
