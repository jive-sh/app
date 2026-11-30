import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { PALETTES, type ThemeName } from "../theme/palettes";
import { holds } from "./holds";
import type { UpdateStatus } from "./interface";
import { createUpdater, type UpdateSource } from "./updater";

export * from "./interface";

const RESTARTED_KEY = "jive.update.restarted";
/** Long enough after the app comes to the front for a link or notification it came with to open its page, which holds. */
const SETTLE_MS = 1000;

const source = (themeName: () => ThemeName): UpdateSource => ({
  runningUpdateId: Updates.updateId ?? undefined,
  async check() {
    const result = await Updates.checkForUpdateAsync();
    // A rollback to the built-in code has no update id to restart into once; the next launch applies it.
    return result.isAvailable && result.manifest !== undefined && "id" in result.manifest && typeof result.manifest.id === "string"
      ? { available: true, updateId: result.manifest.id.toLowerCase() }
      : { available: false };
  },
  async fetch() {
    return { downloaded: (await Updates.fetchUpdateAsync()).isNew };
  },
  async reload() {
    const { background, color } = PALETTES[themeName()];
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
export function useAppUpdate(themeName: ThemeName): UpdateStatus {
  const [status, setStatus] = useState<UpdateStatus>({ kind: "notChecked" });
  const [theme] = useState({ name: themeName });
  theme.name = themeName;

  useEffect(() => {
    if (!Updates.isEnabled) return;
    const updater = createUpdater({ source: source(() => theme.name), holds, onStatus: setStatus });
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
  }, [theme]);

  return status;
}
