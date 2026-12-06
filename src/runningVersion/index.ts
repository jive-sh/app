import * as Updates from "expo-updates";
import { RELEASE, type RunningVersion } from "./interface";

export * from "./interface";

/** In the app, from expo-updates: the update the app launched, or `built-in` when it launched its APK's own code. */
export const runningVersion: RunningVersion = {
  release: RELEASE,
  app: {
    runtime: Updates.runtimeVersion === null ? "unknown" : Updates.runtimeVersion,
    channel: Updates.channel === null ? undefined : Updates.channel,
    update: !Updates.isEmbeddedLaunch && Updates.updateId !== null && Updates.createdAt !== null
      ? { kind: "update", updateId: Updates.updateId, publishedAt: Updates.createdAt }
      : { kind: "built-in" },
  },
};
