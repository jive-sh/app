import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { Palette } from "../theme/palettes";
import { holds } from "./holds";
import type { UpdateStatus } from "./interface";
import { finishedChecks } from "./finishedChecks";
import { createUpdater, finishedCheckOf, type NotOffered, type UpdateSource } from "./updater";

export * from "./interface";

const RESTARTED_KEY = "jive.update.restarted";
/** Long enough after the app comes to the front for a link or notification it came with to open its page, which holds. */
const SETTLE_MS = 1000;

/** expo-updates' reasons a check takes nothing; only `noUpdateAvailableOnServer` means nothing newer exists for this build. */
const NOT_OFFERED: Readonly<Record<Updates.UpdateCheckResultNotAvailableReason, NotOffered>> = {
  [Updates.UpdateCheckResultNotAvailableReason.NO_UPDATE_AVAILABLE_ON_SERVER]: "nothingNewer",
  [Updates.UpdateCheckResultNotAvailableReason.UPDATE_PREVIOUSLY_FAILED]: "failedHereBefore",
  [Updates.UpdateCheckResultNotAvailableReason.UPDATE_REJECTED_BY_SELECTION_POLICY]: "refusedByThisBuild",
  [Updates.UpdateCheckResultNotAvailableReason.ROLLBACK_REJECTED_BY_SELECTION_POLICY]: "refusedByThisBuild",
  [Updates.UpdateCheckResultNotAvailableReason.ROLLBACK_NO_EMBEDDED]: "refusedByThisBuild",
};

const source = (palette: () => Palette): UpdateSource => ({
  runningUpdateId: Updates.updateId ?? undefined,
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
    const { background, color } = palette();
    await Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: background, fade: true, spinner: { enabled: true, color } } });
  },
  async readRestarted() {
    const saved = await SecureStore.getItemAsync(RESTARTED_KEY);
    return saved === null || saved === "" ? [] : saved.split(",");
  },
  saveRestarted: (updateIds) => SecureStore.setItemAsync(RESTARTED_KEY, updateIds.join(",")),
});

/**
 * Keeps the app on its newest version by itself: on launch, and each time it comes to the front, it checks, downloads
 * and restarts into what it finds, by the rules in `updater.ts`. Used once, by the screen every page is drawn in.
 */
export function useAppUpdate(palette: Palette): UpdateStatus {
  const [status, setStatus] = useState<UpdateStatus>({ kind: "notChecked" });
  const [drawn] = useState({ palette });
  drawn.palette = palette;

  useEffect(() => {
    if (!Updates.isEnabled) return;
    const onStatus = (next: UpdateStatus) => {
      setStatus(next);
      const finished = finishedCheckOf(next);
      if (finished !== undefined) finishedChecks.record(finished);
    };
    const updater = createUpdater({ source: source(() => drawn.palette), holds, onStatus });
    let inBackground: { release(): void } | undefined = holds.take();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cameToFront = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        inBackground?.release();
        inBackground = undefined;
        void updater.run();
      }, SETTLE_MS);
    };
    if (AppState.currentState === "active") cameToFront();
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") return cameToFront();
      clearTimeout(timer);
      inBackground ??= holds.take();
    });
    return () => {
      clearTimeout(timer);
      listening.remove();
    };
  }, [drawn]);

  return status;
}
