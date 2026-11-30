import type { Holds } from "./holds";

/** What the app is doing about its own version, for the line at the bottom of every page. */
export type UpdateStatus =
  | { readonly kind: "notChecked" }
  | { readonly kind: "checking" }
  | { readonly kind: "downloading" }
  /** Downloaded; something must not be interrupted, so the restart waits for it. */
  | { readonly kind: "waiting" }
  | { readonly kind: "restarting" }
  | { readonly kind: "upToDate" }
  /** Downloaded, and a restart into it was already made once: the next launch decides. */
  | { readonly kind: "triedBefore" }
  | { readonly kind: "failed"; readonly step: UpdateStep; readonly noConnection: boolean };

/** What was being done when it failed. */
export type UpdateStep = "check" | "download" | "restart";

const FAILED: Readonly<Record<UpdateStep, string>> = {
  check: "couldn't check for a new version",
  download: "couldn't download the new version",
  restart: "couldn't restart into the new version",
};

export function updateStatusText(status: UpdateStatus): string | undefined {
  switch (status.kind) {
    case "notChecked": return undefined;
    case "checking": return "checking for a new version";
    case "downloading": return "downloading a new version";
    case "waiting": return "a new version is ready, restarting into it when you leave this page";
    case "restarting": return "restarting into the new version";
    case "upToDate": return "up to date";
    case "triedBefore": return "a newer version did not start, so this one stays";
    case "failed": return status.noConnection ? `${FAILED[status.step]}: no connection` : FAILED[status.step];
  }
}

/** expo-updates, as far as the rules below need it, and where the restarts already made are kept. */
export interface UpdateSource {
  readonly runningUpdateId: string | undefined;
  check(): Promise<{ readonly available: false } | { readonly available: true; readonly updateId: string }>;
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
        if (ready === undefined) onStatus({ kind: "upToDate" });
        else await restartWhenFree();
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
