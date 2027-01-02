import { Option, pipe } from "effect";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { isAppActive } from "../foreground";
import type { Palette } from "../theme/palettes";
import { createAppUpdate } from "./appUpdate";
import { holds } from "./holds";
import type { UpdateStatus } from "./interface";
import { finishedChecks } from "./finishedChecks";
import type { NotOffered, UpdateSource } from "./updater";

export * from "./interface";

const RESTARTED_KEY = "jive.update.restarted";
/**
 * Long enough after the app comes to the front for a link or notification it came with to open its page, which holds. Android
 * can hand over a tapped notification only once the app is there, and a restart before its page is open would lose it.
 */
const SETTLE_MS = 1000;

/** expo-updates' reasons a check takes nothing; only `noUpdateAvailableOnServer` means nothing newer exists for this build. */
const NOT_OFFERED: Readonly<Record<Updates.UpdateCheckResultNotAvailableReason, NotOffered>> = {
  [Updates.UpdateCheckResultNotAvailableReason.NO_UPDATE_AVAILABLE_ON_SERVER]: "nothingNewer",
  [Updates.UpdateCheckResultNotAvailableReason.UPDATE_PREVIOUSLY_FAILED]: "failedHereBefore",
  [Updates.UpdateCheckResultNotAvailableReason.UPDATE_REJECTED_BY_SELECTION_POLICY]: "refusedByThisBuild",
  [Updates.UpdateCheckResultNotAvailableReason.ROLLBACK_REJECTED_BY_SELECTION_POLICY]: "refusedByThisBuild",
  [Updates.UpdateCheckResultNotAvailableReason.ROLLBACK_NO_EMBEDDED]: "refusedByThisBuild",
};

const source = (getPalette: () => Palette): UpdateSource => ({
  maybeRunningUpdateId: Option.fromNullOr(Updates.updateId),
  async check() {
    const result = await Updates.checkForUpdateAsync();
    // A rollback to the built-in code has no update id to restart into once; the next launch applies it.
    if (result.isRollBackToEmbedded) return { available: false, why: "rollBack" };
    if (!result.isAvailable) return { available: false, why: NOT_OFFERED[result.reason] };
    if (!("id" in result.manifest) || typeof result.manifest.id !== "string") throw new Error("the update server sent a manifest without an id");
    return { available: true, updateId: result.manifest.id.toLowerCase() };
  },
  async fetch() {
    return { downloaded: (await Updates.fetchUpdateAsync()).isNew };
  },
  async reload() {
    const { background, color } = getPalette();
    await Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: background, fade: true, spinner: { enabled: true, color } } });
  },
  async readRestarted() {
    return pipe(
      Option.fromNullOr(await SecureStore.getItemAsync(RESTARTED_KEY)),
      Option.filter((saved) => saved !== ""),
      Option.match({ onNone: () => [], onSome: (saved) => saved.split(",") }),
    );
  },
  saveRestarted: (updateIds) => SecureStore.setItemAsync(RESTARTED_KEY, updateIds.join(",")),
});

const appUpdate = createAppUpdate({
  source,
  isEnabled: Updates.isEnabled,
  holds,
  isAppActive,
  onAppState: (listener) => AppState.addEventListener("change", listener),
  onFinished: finishedChecks.record,
  settleMs: SETTLE_MS,
  now: Date.now,
});

/**
 * Keeps the app on its newest version by itself: on launch, and each time it comes to the front, it checks and downloads
 * what it finds. It restarts into that as someone returns after a long absence, by the rules in `updater.ts`, and the next
 * fresh start runs it otherwise. Answers what it is doing now.
 */
export function useAppUpdate(palette: Palette): UpdateStatus {
  useEffect(() => appUpdate.drawnIn(palette), [palette]);
  return useSyncExternalStore(appUpdate.onChange, appUpdate.getStatus);
}
