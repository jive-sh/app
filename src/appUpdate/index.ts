import { Option, pipe } from "effect";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { isAppActive } from "../foreground";
import type { Palette } from "../theme/palettes";
import { createTimer } from "../timer";
import { holds } from "./holds";
import type { UpdateStatus } from "./interface";
import { finishedChecks } from "./finishedChecks";
import { createUpdater, getFinishedCheck, type NotOffered, type UpdateSource } from "./updater";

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
    const { background, color } = palette();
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

/**
 * Keeps the app on its newest version by itself: on launch, and each time it comes to the front, it checks, downloads
 * and restarts into what it finds, by the rules in `updater.ts`. Used once, by the screen every page is drawn in.
 */
export function useAppUpdate(palette: Palette): UpdateStatus {
  const [status, setStatus] = useState<UpdateStatus>({ kind: "notChecked" });
  const [drawn] = useState({ palette });
  drawn.palette = palette;

  useEffect(() => {
    if (!Updates.isEnabled) return () => {};
    const onStatus = (next: UpdateStatus) => {
      setStatus(next);
      const maybeFinished = getFinishedCheck(next);
      if (Option.isSome(maybeFinished)) finishedChecks.record(maybeFinished.value);
    };
    const updater = createUpdater({ source: source(() => drawn.palette), holds, onStatus });
    let maybeInBackground = Option.some(holds.take());
    const settling = createTimer();
    const cameToFront = () =>
      settling.start(() => {
        if (Option.isSome(maybeInBackground)) maybeInBackground.value.release();
        maybeInBackground = Option.none();
        updater.run();
      }, SETTLE_MS);
    if (isAppActive()) cameToFront();
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") return cameToFront();
      settling.stop();
      if (Option.isNone(maybeInBackground)) maybeInBackground = Option.some(holds.take());
    });
    return () => {
      settling.stop();
      listening.remove();
    };
  }, [drawn]);

  return status;
}
