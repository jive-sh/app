import { Option } from "effect";
import { RELEASE, type RunningVersion } from "./interface";

export * from "./interface";

/** The website runs what the last deploy exported, so it has no runtime or update to name. */
export const runningVersion: RunningVersion = { release: RELEASE, maybeApp: Option.none() };
