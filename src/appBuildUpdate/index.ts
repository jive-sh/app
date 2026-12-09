import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import { finishedChecks } from "../appUpdate/finishedChecks";
import { holds } from "../appUpdate/holds";
import type { BuildUpdate } from "./interface";
import { INSTALL_LINKS_URL, newerBuildOf, type NewerBuild } from "./newerBuild";

export * from "./interface";

/** The build this phone last fetched by itself, so each new build is fetched once without being asked. */
const FETCHED_KEY = "jive.buildUpdate.fetched";
/** Long enough after the app comes to the front for a link or notification it came with to open its page, which holds. */
const SETTLE_MS = 1500;

/**
 * The app's own installer (`modules/app-installer`), in builds that carry it: it downloads the APK and hands it to
 * Android's package installer, which asks for one tap. Builds before it lack it, and hand the APK to the browser.
 */
interface AppInstaller {
  install(url: string): Promise<void>;
}
const installer = requireOptionalNativeModule<AppInstaller>("JiveAppInstaller");

async function fetchBuild(build: NewerBuild): Promise<void> {
  if (installer !== null) await installer.install(build.artifactUrl);
  else await Linking.openURL(build.artifactUrl);
}

async function readNewerBuild(): Promise<NewerBuild | undefined> {
  const running = Updates.runtimeVersion;
  if (running === null) return undefined;
  const response = await fetch(INSTALL_LINKS_URL, { cache: "no-store" });
  if (!response.ok) return undefined;
  const found = newerBuildOf({ installLinks: await response.json() as unknown, runningRuntime: running });
  return found._tag === "Some" ? found.value : undefined;
}

/**
 * Keeps the installed app on its newest build by itself: on launch and each time it comes to the front, it reads which
 * build jive.sh names, and when that build runs a newer runtime it fetches it once, never while a sign-in request, a
 * passkey prompt or a form with text is open. The device's check-in reports `newBuildFetched`, so the server sees it.
 */
export function useBuildUpdate(): BuildUpdate {
  const [newer, setNewer] = useState<NewerBuild | undefined>(undefined);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const build = await readNewerBuild();
      setNewer(build);
      if (build === undefined || holds.held()) return;
      if (await SecureStore.getItemAsync(FETCHED_KEY) === build.buildId) return;
      await SecureStore.setItemAsync(FETCHED_KEY, build.buildId);
      finishedChecks.record("newBuildFetched");
      await fetchBuild(build);
    };
    const cameToFront = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { check().catch(() => undefined); }, SETTLE_MS);
    };
    if (AppState.currentState === "active") cameToFront();
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") cameToFront();
      else clearTimeout(timer);
    });
    return () => {
      clearTimeout(timer);
      listening.remove();
    };
  }, []);

  return newer === undefined ? { kind: "none" } : {
    kind: "available",
    runtimeVersion: newer.runtimeVersion,
    install: () => { fetchBuild(newer).catch(() => undefined); },
  };
}
