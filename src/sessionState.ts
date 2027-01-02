import { Option } from "effect";
import { deriveOrgMasterKey } from "./convex/orgSessionToken";
import { deviceCredentials } from "./device";
import { passkeyProviderBridge } from "./passkeyProvider";
import { forgetLastPlace } from "./place/storage";
import { preferenceStorage } from "./preferenceStorage";
import { createStorageQueue } from "./storageQueue";

/**
 * How long one storage call may take: as long as Android lets an app leave a tap unanswered before it reports the app as
 * not responding (https://developer.android.com/topic/performance/vitals/anr). Android's keystore logs a call of its own
 * as overdue after half a second.
 */
const STORAGE_LIMIT_MS = 5_000;

const ignore = () => {};

/** The stored session. Its changes and reads are made one after another, and fail when the storage doesn't answer (`storageQueue.ts`). */
export interface SessionState {
  /** The stored session's token, once every change to it asked for before this has been made. None signed out. */
  getSessionToken(): Promise<Option.Option<string>>;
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
  forgetCachesIfSignedOut(): Promise<void>;
  /** Hears once the session's token is deleted, and nothing when it couldn't be. */
  onSessionEnded(listener: () => void): () => void;
  /** Hears before the stored session ends, is replaced by another, or is found missing, to delete what it left here. */
  onSessionChanged(listener: () => void): () => void;
  /** A late reply for an earlier session must never clear a newly signed-in account. */
  endSession(token: string): Promise<void>;
}

const listenWith = (listeners: Set<() => void>) => (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function createSessionState({ limitMs }: { readonly limitMs: number }): SessionState {
  const endListeners = new Set<() => void>();
  const changeListeners = new Set<() => void>();
  const { run: change, read, write } = createStorageQueue({ limitMs });

  const getStoredToken = () => read(() => deviceCredentials.getStoredToken());
  const isStored = async (token: string) => Option.contains(await getStoredToken(), token);

  async function forgetSessionCaches() {
    for (const listener of changeListeners) listener();
    await write(() =>
      Promise.all([preferenceStorage.forgetOldCache().catch(ignore), forgetLastPlace().catch(ignore), passkeyProviderBridge.clearAll().catch(ignore)]),
    );
  }

  return {
    getSessionToken: () => change(getStoredToken),
    rememberSession: (token, expiresAt) =>
      change(async () => {
        if (!(await isStored(token))) await forgetSessionCaches();
        await write(() => deviceCredentials.storeToken(token));
        await write(() => deviceCredentials.storeSessionExpiry(expiresAt));
        await write(() => passkeyProviderBridge.syncOrgMasterKey(deriveOrgMasterKey(token))).catch(ignore);
      }),
    sessionIsCurrent: (token) => change(() => isStored(token)),
    writeSessionExpiry: (token, expiresAt) =>
      change(async () => {
        if (await isStored(token)) await write(() => deviceCredentials.storeSessionExpiry(expiresAt));
      }),
    runForSession: ({ token, run }) => change(async () => ((await isStored(token)) ? Option.some(await write(run)) : Option.none())),
    readForSession: ({ token, run }) => change(async () => ((await isStored(token)) ? Option.some(await read(run)) : Option.none())),
    forgetCachesIfSignedOut: () =>
      change(async () => {
        if (Option.isSome(await getStoredToken())) return;
        await forgetSessionCaches();
        await write(() => deviceCredentials.forgetSessionExpiry()).catch(ignore);
      }),
    onSessionEnded: listenWith(endListeners),
    onSessionChanged: listenWith(changeListeners),
    endSession: (token) =>
      change(async () => {
        if (!(await isStored(token))) return;
        await forgetSessionCaches();
        await write(() => deviceCredentials.forgetToken());
        for (const listener of endListeners) listener();
        await write(() => deviceCredentials.forgetSessionExpiry()).catch(ignore);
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
} = createSessionState({ limitMs: STORAGE_LIMIT_MS });
