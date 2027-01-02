import { Option } from "effect";
import type { HoldKind, Holds } from "./holds";

/** What the app is doing about its own version, for the line at the bottom of every page. */
export type UpdateStatus =
  | { readonly kind: "notChecked" }
  | { readonly kind: "checking" }
  | { readonly kind: "downloading" }
  /** Downloaded; it waits for a return after a long absence, or for the next fresh start. What holds now must not be interrupted. */
  | { readonly kind: "waiting"; readonly holding: ReadonlyArray<HoldKind> }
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

/** What the version line says beside the version, none before anything is checked. */
export function getUpdateText(status: UpdateStatus): Option.Option<string> {
  switch (status.kind) {
    case "notChecked":
      return Option.none();
    case "checking":
      return Option.some("Checking");
    case "downloading":
      return Option.some("Downloading");
    case "waiting":
      return Option.some("Update ready");
    case "restarting":
      return Option.some("Restarting");
    case "upToDate":
      return Option.some("Up to date");
    case "triedBefore":
      return Option.some("Update failed");
    case "notTaken":
      return Option.some(NOT_TAKEN[status.why]);
    case "failed":
      return Option.some(status.noConnection ? "Offline" : FAILED[status.step]);
  }
}

/**
 * What a check ended in, for the device's check-in, so the server records what the line said; none while it is
 * still going (checking, downloading, restarting) or has not started. An update that waits is named with what holds it,
 * `waiting:form,passkey`, or else with the long absence it waits for, `waiting:longAbsence`. The server keeps the first 80
 * characters, which every kind together fits in.
 */
export function getFinishedCheck(status: UpdateStatus): Option.Option<string> {
  switch (status.kind) {
    case "notChecked":
    case "checking":
    case "downloading":
    case "restarting":
      return Option.none();
    case "notTaken":
      return Option.some(status.why);
    case "failed":
      return Option.some(status.noConnection ? "offline" : `${status.step}Failed`);
    case "waiting":
      return Option.some(`waiting:${status.holding.length > 0 ? status.holding.join(",") : "longAbsence"}`);
    case "upToDate":
    case "triedBefore":
      return Option.some(status.kind);
  }
}

/** expo-updates, as far as the rules below need it, and where the restarts already made are kept. */
export interface UpdateSource {
  /** None while the app runs the code its APK was built with. */
  readonly maybeRunningUpdateId: Option.Option<string>;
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
  /unable to resolve host|no address associated with hostname|network is unreachable|ENETUNREACH|software caused connection abort|internet connection appears to be offline/i.test(
    cause instanceof Error ? cause.message : String(cause),
  );

export interface Updater {
  /** Checks, and downloads what is newer, which then waits. One at a time: a call made meanwhile joins the running one. */
  run(): Promise<void>;
  /**
   * For someone who is back after a long absence: restarts into a version downloaded before, without checking first. When
   * there is none, or something holds it now, this does what `run` does, and the version waits for the next such return.
   */
  runAfterAbsence(): Promise<void>;
}

/**
 * The rules of a restart into a downloaded version: only as someone returns after a long absence, never while something
 * holds it, never twice into the same update (so an update that fails to launch is left to expo-updates' own fallback, and
 * nothing loops), and never when that restart can't first be written down. A download that ends or a hold that is released
 * while someone uses the app restarts nothing. The version then waits for the next such return, or for the next fresh start
 * of the app, where expo-updates runs it by itself. A check or download that fails changes nothing but the line.
 */
export function createUpdater(input: { readonly source: UpdateSource; readonly holds: Holds; readonly onStatus: (status: UpdateStatus) => void }): Updater {
  const { source, holds, onStatus } = input;
  let maybeRunning = Option.none<Promise<void>>();
  let maybeReady = Option.none<string>();
  /** The update whose restart this run of the app wrote down, so a hold that stopped it after that doesn't forbid it. */
  let maybeWrittenDown = Option.none<string>();
  let deciding = false;
  let restarting = false;

  const wait = () => onStatus({ kind: "waiting", holding: holds.getHolding() });

  /** Says what becomes of the downloaded version, and with `mayRestart` restarts into it unless something holds it. */
  const decide = async ({ mayRestart }: { readonly mayRestart: boolean }): Promise<void> => {
    if (Option.isNone(maybeReady) || deciding || restarting) return;
    deciding = true;
    try {
      const updateId = maybeReady.value;
      if (!Option.contains(maybeWrittenDown, updateId)) {
        const restarted = await source.readRestarted();
        if (restarted.includes(updateId)) {
          maybeReady = Option.none();
          onStatus({ kind: "triedBefore" });
          return;
        }
        if (!mayRestart || holds.held()) return wait();
        await source.saveRestarted([updateId, ...restarted].slice(0, KEPT));
        maybeWrittenDown = Option.some(updateId);
      }
      // Asked again after the writes above, with nothing awaited between this and the restart.
      if (!mayRestart || holds.held()) return wait();
      restarting = true;
      onStatus({ kind: "restarting" });
      await source.reload();
    } catch (cause) {
      // Only the restarts already made couldn't be read, and they are read again before a restart.
      if (!mayRestart) return wait();
      // Not tried again: the downloaded version is what the next launch runs.
      restarting = false;
      maybeWrittenDown = Option.none();
      maybeReady = Option.none();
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
      if (!found.available || Option.contains(source.maybeRunningUpdateId, found.updateId)) {
        if (Option.isSome(maybeReady)) await decide({ mayRestart: false });
        else if (found.available || found.why === "nothingNewer") onStatus({ kind: "upToDate" });
        else onStatus({ kind: "notTaken", why: found.why });
        return;
      }
      if (!Option.contains(maybeReady, found.updateId)) {
        step = "download";
        onStatus({ kind: "downloading" });
        const { downloaded } = await source.fetch();
        if (!downloaded) {
          onStatus({ kind: "failed", step, noConnection: false });
          return;
        }
        maybeReady = Option.some(found.updateId);
      }
      await decide({ mayRestart: false });
    } catch (cause) {
      onStatus({ kind: "failed", step, noConnection: saysNoConnection(cause) });
    }
  };

  const run = (): Promise<void> => {
    if (Option.isSome(maybeRunning)) return maybeRunning.value;
    const running = checkOnce().finally(() => {
      maybeRunning = Option.none();
    });
    maybeRunning = Option.some(running);
    return running;
  };

  return {
    run,
    async runAfterAbsence() {
      if (Option.isNone(maybeReady) || holds.held()) return run();
      await decide({ mayRestart: true });
      // Nothing is left ready when the restart failed, and the line goes on saying so until the next check.
      if (!restarting && Option.isSome(maybeReady)) await run();
    },
  };
}
