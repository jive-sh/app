import { Option, Result } from "effect";
import { Platform } from "react-native";
import { deriveOrgMasterKey } from "./convex/orgSessionToken";
import { deviceCredentials } from "./device";
import type { DeviceCredentials } from "./device/interface";
import { ignore } from "./ignore";
import { passkeyProviderBridge } from "./passkeyProvider";
import { forgetLastPlace } from "./place/storage";
import { preferenceStorage } from "./preferenceStorage";
import { Problem } from "./problem";
import { createStorageQueue } from "./storageQueue";

/**
 * How long one storage call may take: as long as Android lets an app leave a tap unanswered before it reports the app as
 * not responding (https://developer.android.com/topic/performance/vitals/anr). Android's keystore logs a call of its own
 * as overdue after half a second.
 */
const STORAGE_LIMIT_MS = 5_000;
/** How often a deletion is tried at once. After that it is tried again when somebody asks, at the next start and at the next sign-in. */
const DELETION_TRIES = 3;

/** Something an ended or replaced session left here may still be here. No other session is stored until it is deleted. */
export class CleanupUnfinished extends Problem {
  constructor() {
    super({
      why: "Some of the last account’s data couldn’t be deleted from this device.",
      recoveryAction:
        Platform.OS === "web"
          ? "Try again. If that doesn’t work, close this tab and open Jive in a new one."
          : "Try again. If that doesn’t work, restart your device, or uninstall Jive and install it again.",
    });
  }
}

/** The stored session. Its changes and reads are made one after another, and fail when the storage doesn't answer (`storageQueue.ts`). */
export interface SessionState {
  /** The stored session's token, once every change to it asked for before this has been made. None signed out. */
  getSessionToken(): Promise<Option.Option<string>>;
  /** Stores a session. Fails with `CleanupUnfinished`, and stores nothing, while another session's data may still be here. */
  rememberSession(token: string, expiresAt: number): Promise<void>;
  sessionIsCurrent(token: string): Promise<boolean>;
  writeSessionExpiry(token: string, expiresAt: number): Promise<void>;
  /**
   * Serialize the token check and the cache operation together with sign-out and session replacement. None when `token` is
   * not the stored session's any more, and then `run` doesn't run. `run` has as long as one storage call.
   */
  runForSession<A>(input: { readonly token: string; readonly run: () => Promise<A> }): Promise<Option.Option<A>>;
  /** The same for a `run` that only reads. One that is never answered holds off no restart and no later call. */
  readForSession<A>(input: { readonly token: string; readonly run: () => Promise<A> }): Promise<Option.Option<A>>;
  /** Signed out, deletes what an earlier session may have left. Fails with `CleanupUnfinished` when some of it may still be here. */
  forgetCachesIfSignedOut(): Promise<void>;
  /** Hears once the session's token is deleted, with what is left when not everything else could be, and nothing when the token couldn't be. */
  onSessionEnded(listener: (maybeUnfinished: Option.Option<CleanupUnfinished>) => void): () => void;
  /**
   * Hears as the stored session ends, before it is replaced by another, or once it is found missing, to delete what it
   * left here. A listener that couldn't delete all of it throws.
   */
  onSessionChanged(listener: () => void): () => void;
  /**
   * Deletes the token first, so nothing else that can't be deleted keeps anyone signed in. Fails with `CleanupUnfinished`
   * when only the token is surely gone. A late reply for an earlier session must never clear a newly signed-in account.
   */
  endSession(token: string): Promise<void>;
}

const listenWith =
  <Listener>(listeners: Set<Listener>) =>
  (listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

async function tryDeleting(deletion: () => Promise<void>): Promise<void> {
  for (let tries = 1; tries < DELETION_TRIES; tries++) {
    try {
      return await deletion();
    } catch {
      // Tried again.
    }
  }
  return await deletion();
}

const failIfUnfinished = (maybeUnfinished: Option.Option<CleanupUnfinished>) => {
  if (Option.isSome(maybeUnfinished)) throw maybeUnfinished.value;
};

export function createSessionState({ limitMs, credentials }: { readonly limitMs: number; readonly credentials: DeviceCredentials }): SessionState {
  const endListeners = new Set<(maybeUnfinished: Option.Option<CleanupUnfinished>) => void>();
  const changeListeners = new Set<() => void>();
  const { run: change, read, write } = createStorageQueue({ limitMs });

  const getStoredToken = () => read(() => credentials.getStoredToken());
  const isStored = async (token: string) => Option.contains(await getStoredToken(), token);

  /** Deletes all that a session leaves here but its token. One deletion that fails or is never answered keeps no other from being asked for. */
  async function forgetSessionCaches(): Promise<Option.Option<CleanupUnfinished>> {
    const heard = [...changeListeners].map((listener) => Result.try(listener));
    const deletions = [
      () => preferenceStorage.forgetOldCache(),
      () => forgetLastPlace(),
      () => passkeyProviderBridge.clearAll(),
      () => credentials.forgetSessionExpiry(),
    ];
    const areDeleted = await write(async () => {
      const outcomes = await Promise.allSettled(deletions.map(tryDeleting));
      return outcomes.every(({ status }) => status === "fulfilled");
    }).catch(() => false);
    return areDeleted && heard.every((outcome) => Result.isSuccess(outcome)) ? Option.none() : Option.some(new CleanupUnfinished());
  }

  return {
    getSessionToken: () => change(getStoredToken),
    rememberSession: (token, expiresAt) =>
      change(async () => {
        if (!(await isStored(token))) failIfUnfinished(await forgetSessionCaches());
        await write(() => credentials.storeToken(token));
        await write(() => credentials.storeSessionExpiry(expiresAt));
        await write(() => passkeyProviderBridge.syncOrgMasterKey(deriveOrgMasterKey(token))).catch(ignore);
      }),
    sessionIsCurrent: (token) => change(() => isStored(token)),
    writeSessionExpiry: (token, expiresAt) =>
      change(async () => {
        if (await isStored(token)) await write(() => credentials.storeSessionExpiry(expiresAt));
      }),
    runForSession: ({ token, run }) => change(async () => ((await isStored(token)) ? Option.some(await write(run)) : Option.none())),
    readForSession: ({ token, run }) => change(async () => ((await isStored(token)) ? Option.some(await read(run)) : Option.none())),
    forgetCachesIfSignedOut: () =>
      change(async () => {
        if (Option.isNone(await getStoredToken())) failIfUnfinished(await forgetSessionCaches());
      }),
    onSessionEnded: listenWith(endListeners),
    onSessionChanged: listenWith(changeListeners),
    endSession: (token) =>
      change(async () => {
        if (!(await isStored(token))) return;
        const [tokenDeletion] = await Promise.allSettled([write(() => tryDeleting(() => credentials.forgetToken()))]);
        // Also when the token is still here: the session is over, so what it left is of no more use.
        const maybeUnfinished = await forgetSessionCaches();
        if (tokenDeletion.status === "rejected") throw tokenDeletion.reason;
        for (const listener of endListeners) listener(maybeUnfinished);
        failIfUnfinished(maybeUnfinished);
      }),
  };
}

export const {
  getSessionToken,
  rememberSession,
  sessionIsCurrent,
  writeSessionExpiry,
  runForSession,
  readForSession,
  forgetCachesIfSignedOut,
  onSessionEnded,
  onSessionChanged,
  endSession,
} = createSessionState({ limitMs: STORAGE_LIMIT_MS, credentials: deviceCredentials });
