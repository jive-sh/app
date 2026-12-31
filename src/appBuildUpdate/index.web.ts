import { Option } from "effect";
import type { BuildUpdate } from "./interface";

export * from "./interface";

/**
 * For the screen capture only, on a branch that is never merged: the website has no build to install, so it can't reach
 * the app's update-required page by itself. The capture asks for it with this key.
 */
const CAPTURE_KEY = "jive.capture.updateRequired";

export const useBuildUpdate = (): BuildUpdate =>
  Option.isSome(Option.fromNullOr(sessionStorage.getItem(CAPTURE_KEY)))
    ? { kind: "required", runtimeVersion: "capture", maybeDownloadProblem: Option.none(), download: () => {} }
    : { kind: "none" };
