import type { UpdateStatus } from "./interface";

export * from "./interface";

/** The website runs what it was served, so it checks nothing. */
export const useAppUpdate = (): UpdateStatus => ({ kind: "notChecked" });
