import { Option, pipe } from "effect";
import * as Updates from "expo-updates";
import { RELEASE, type RunningVersion } from "./interface";

export * from "./interface";

/** In the app, from expo-updates: the update the app launched, or `built-in` when it launched its APK's own code. */
export const runningVersion: RunningVersion = {
  release: RELEASE,
  maybeApp: Option.some({
    runtime: Option.getOrElse(Option.fromNullOr(Updates.runtimeVersion), () => "unknown"),
    maybeChannel: Option.fromNullOr(Updates.channel),
    update: pipe(
      Option.all({ updateId: Option.fromNullOr(Updates.updateId), publishedAt: Option.fromNullOr(Updates.createdAt) }),
      Option.filter(() => !Updates.isEmbeddedLaunch),
      Option.match({ onNone: () => ({ kind: "built-in" }), onSome: (update) => ({ kind: "update", ...update }) }),
    ),
  }),
};
