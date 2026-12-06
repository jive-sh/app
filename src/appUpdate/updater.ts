import type { Holds } from "./holds";

/** What the app is doing about its own version, for the line at the bottom of every page. */
export type UpdateStatus =
  | { readonly kind: "notChecked" }
  | { readonly kind: "checking" }
  | { readonly kind: "downloading" }
  /** Downloaded; something must not be interrupted, so the restart waits for it. */
  | { readonly kind: "waiting" }
  | { readonly kind: "restarting" }
  /** The update server has nothing newer for this build than what it runs. */
  | { readonly kind: "upToDate" }
  /** Downloaded, and a restart into it was already made once: the next launch decides. */
  | { readonly kind: "triedBefore" }
  /** The update server offered a version this build won't take, for the reason given. */
  | { readonly kind: "notTaken"; readonly why: Exclude<NotOffered, "nothingNewer"> }
  | { readonly kind: "failed"; readonly step: UpdateStep; readonly noConnection: boolean };

/**
 * Why a check found no version to take, from expo-updates' reason: the server has nothing newer for this build; the
 * newest one already failed to start here; this build refuses what the server sent; or the server asks this build to go
 * back to the code its APK was built with, which expo-updates does on the next launch.
 */
export type NotOffered = "nothingNewer" | "failedHereBefore" | "refusedByThisBuild" | "rollBack";

const NOT_TAKEN: Readonly<Record<Exclude<NotOffered, "nothingNewer">, string>> = {
  failedHereBefore: "Update failed",
  refusedByThisBuild: "Update refused",
  rollBack: "Rollback ready",
};

/** What was being done when it failed. */
export type UpdateStep = "check" | "download" | "restart";

const FAILED: Readonly<Record<UpdateStep, string>> = {
  check: "Check failed",
  download: "Download failed",
  restart: "Restart failed",
};

export function updateStatusText(status: UpdateStatus): string | undefined {
  switch (status.kind) {
    case "notChecked": return undefined;
    case "checking": return "Checking";
    case "downloading": return "Downloading";
    case "waiting": return "Update ready";
    case "restarting": return "Restarting";
    case "upToDate": return "Up to date";
    case "triedBefore": return "Update failed";
    case "notTaken": return NOT_TAKEN[status.why];
    case "failed": return status.noConnection ? "Offline" : FAILED[status.step];
  }
}

/**
 * What a check ended in, for the device's check-in, so the server records what the line said; undefined while it is
 * still going (checking, downloading, restarting) or has not started.
 */
export function finishedCheckOf(status: UpdateStatus): string | undefined {
  switch (status.kind) {
    case "notChecked": case "checking": case "downloading": case "restarting": return undefined;
    case "notTaken": return status.why;
    case "failed": return status.noConnection ? "offline" : `${status.step}Failed`;
    case "waiting": case "upToDate": case "triedBefore": return status.kind;
  }
}

/** expo-updates, as far as the rules below need it, and where the restarts already made are kept. */
export interface UpdateSource {
  readonly runningUpdateId: string | undefined;
  check(): Promise<{ readonly available: false; readonly why: NotOffered } | { readonly available: true; readonly updateId: string }>;
  fetch(): Promise<{ readonly downloaded: boolean }>;
  reload(): Promise<void>;
  /** The update ids a restart was made into, kept across restarts. */
  readRestarted(): Promise<ReadonlyArray<string>>;
  saveRestarted(updateIds: ReadonlyArray<string>): Promise<void>;
}

const KEPT = 20;

/**
 * Whether a failure says the device has no connection, as Android and iOS word it. A timeout or a server's own refusal
 * doesn't say that, so it isn't called one. The whole error stays in expo-updates' own log.
 */
export const saysNoConnection = (cause: unknown): boolean =>
  /unable to resolve host|no address associated with hostname|network is unreachable|ENETUNREACH|software caused connection abort|internet connection appears to be offline/i
    .test(cause instanceof Error ? cause.message : String(cause));

export interface Updater {
  /** Checks, downloads what is newer, and restarts into it once nothing holds it. One at a time: a call made meanwhile joins the running one. */
  run(): Promise<void>;
}

/**
 * The rules of a restart into a downloaded version: never while something holds it, never twice into the same update
 * (so an update that fails to launch is left to expo-updates' own fallback, and nothing loops), and never when that
 * restart can't first be written down. A check or download that fails changes nothing but the line.
 */
export function createUpdater(input: { readonly source: UpdateSource; readonly holds: Holds; readonly onStatus: (status: UpdateStatus) => void }): Updater {
  const { source, holds, onStatus } = input;
  let running: Promise<void> | undefined;
  let ready: string | undefined;
  /** The update whose restart this run of the app wrote down, so waiting for a hold after that doesn't forbid it. */
  let writtenDown: string | undefined;
  let deciding = false;
  let restarting = false;

  const restartWhenFree = async (): Promise<void> => {
    if (ready === undefined || deciding || restarting) return;
    deciding = true;
    try {
      const updateId = ready;
      if (writtenDown !== updateId) {
        const restarted = await source.readRestarted();
        if (restarted.includes(updateId)) {
          ready = undefined;
          onStatus({ kind: "triedBefore" });
          return;
        }
        if (holds.held()) {
          onStatus({ kind: "waiting" });
          return;
        }
        await source.saveRestarted([updateId, ...restarted].slice(0, KEPT));
        writtenDown = updateId;
      }
      // Asked again after the writes above, with nothing awaited between this and the restart.
      if (holds.held()) {
        onStatus({ kind: "waiting" });
        return;
      }
      restarting = true;
      onStatus({ kind: "restarting" });
      await source.reload();
    } catch (cause) {
      // Not tried again: the downloaded version is what the next launch runs.
      restarting = false;
      writtenDown = undefined;
      ready = undefined;
      onStatus({ kind: "failed", step: "restart", noConnection: saysNoConnection(cause) });
    } finally {
      deciding = false;
    }
  };

  const checkOnce = async (): Promise<void> => {
    if (restarting) return;
    let step: UpdateStep = "check";
    try {
      onStatus({ kind: "checking" });
      const found = await source.check();
      if (!found.available || found.updateId === source.runningUpdateId) {
        if (ready !== undefined) await restartWhenFree();
        else if (found.available || found.why === "nothingNewer") onStatus({ kind: "upToDate" });
        else onStatus({ kind: "notTaken", why: found.why });
        return;
      }
      if (found.updateId !== ready) {
        step = "download";
        onStatus({ kind: "downloading" });
        const { downloaded } = await source.fetch();
        if (!downloaded) {
          onStatus({ kind: "failed", step, noConnection: false });
          return;
        }
        ready = found.updateId;
      }
      await restartWhenFree();
    } catch (cause) {
      onStatus({ kind: "failed", step, noConnection: saysNoConnection(cause) });
    }
  };

  holds.onFree(() => { void restartWhenFree(); });
  return {
    run() {
      if (running === undefined) running = checkOnce().finally(() => { running = undefined; });
      return running;
    },
  };
}
