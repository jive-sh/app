import { Effect, Option } from "effect";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import { finishedChecks } from "../appUpdate/finishedChecks";
import { isAppActive } from "../foreground";
import { ignore } from "../ignore";
import { readJson } from "../readJson";
import { createTimer } from "../timer";
import { createBuildUpdater, type BuildSource, type RequiredBuild } from "./buildUpdater";
import type { BuildUpdate } from "./interface";
import { INSTALL_LINKS_URL } from "./newerBuild";

export * from "./interface";

/** The build this phone last opened by itself, so each new build opens once without being asked. */
const OPENED_KEY = "jive.buildUpdate.fetched";
/** Long enough after the app comes to the front for a link or notification it came with to open its page first. */
const SETTLE_MS = 1500;

const source: BuildSource = {
  maybeRunningRuntime: Option.fromNullishOr(Updates.runtimeVersion),
  async readInstallLinks() {
    const { status, maybeBody } = await Effect.runPromise(readJson({ url: INSTALL_LINKS_URL, cache: "no-store" }));
    return Option.getOrThrowWith(maybeBody, () => new Error(`${INSTALL_LINKS_URL} answered ${status}`));
  },
  getOpenedBuildId: async () => Option.fromNullOr(await SecureStore.getItemAsync(OPENED_KEY)),
  saveOpenedBuildId: (buildId) => SecureStore.setItemAsync(OPENED_KEY, buildId),
  // The browser downloads the APK and opens its download page, where installing it is one tap.
  openInBrowser: (url) => Linking.openURL(url),
  recordOpened: () => finishedChecks.record("newBuildFetched"),
};

/**
 * On launch and each time the app comes to the front, reads which build jive.sh names. When it runs a newer runtime
 * than the installed APK, the app shows only the page asking to update, and hands the build's APK to the browser once
 * by itself (`buildUpdater.ts`). Used once, by the screen every page is drawn in.
 */
export function useBuildUpdate(): BuildUpdate {
  const [state, setState] = useState<RequiredBuild>({ kind: "none" });
  const [updater] = useState(() => createBuildUpdater({ source, onState: setState }));

  useEffect(() => {
    const settling = createTimer();
    const cameToFront = () =>
      settling.start(() => {
        updater.check().catch(ignore);
      }, SETTLE_MS);
    if (isAppActive()) cameToFront();
    const listening = AppState.addEventListener("change", (next) => {
      if (next === "active") cameToFront();
      else settling.stop();
    });
    return () => {
      settling.stop();
      listening.remove();
    };
  }, [updater]);

  if (state.kind === "none") return { kind: "none" };
  const { build, maybeDownloadProblem } = state;
  return {
    kind: "required",
    runtimeVersion: build.runtimeVersion,
    maybeDownloadProblem,
    download: () => {
      updater.download(build).catch(ignore);
    },
  };
}
