import { convexUrl } from "@jive-sh/server-client";
import { Option } from "effect";
import { deviceCredentials } from "./device";
import { passkeyProviderBridge } from "./passkeyProvider";
import { forgetLastPlace } from "./place/storage";
import { preferenceStorage } from "./preferenceStorage";

const listeners = new Set<() => void>();
const changeListeners = new Set<() => void>();
let changing = Promise.resolve();
const ignore = () => {};

function change<A>(task: () => Promise<A>): Promise<A> {
  const next = changing.then(task);
  changing = next.then(ignore, ignore);
  return next;
}

const isStored = async (token: string) => Option.contains(await deviceCredentials.getStoredToken(), token);

async function forgetSessionCaches() {
  for (const listener of changeListeners) listener();
  await Promise.all([preferenceStorage.forgetOldCache().catch(ignore), forgetLastPlace().catch(ignore), passkeyProviderBridge.clearAll().catch(ignore)]);
}

/** The stored session's token, once every change to it asked for before this has been made. None signed out. */
export const getSessionToken = (): Promise<Option.Option<string>> => changing.then(() => deviceCredentials.getStoredToken());
export const rememberSession = (token: string, expiresAt: number) =>
  change(async () => {
    if (!(await isStored(token))) await forgetSessionCaches();
    await deviceCredentials.storeToken(token);
    await deviceCredentials.storeSessionExpiry(expiresAt);
    await passkeyProviderBridge.syncSession({ sessionToken: token, serverUrl: convexUrl }).catch(ignore);
  });

export const sessionIsCurrent = (token: string) => change(() => isStored(token));

export const writeSessionExpiry = (token: string, expiresAt: number) =>
  change(async () => {
    if (await isStored(token)) await deviceCredentials.storeSessionExpiry(expiresAt);
  });

/**
 * Serialize the token check and the cache operation together with sign-out and session replacement. None when `token` is
 * not the stored session's any more, and then `run` doesn't run.
 */
export const runForSession = <A>({ token, run }: { readonly token: string; readonly run: () => Promise<A> }): Promise<Option.Option<A>> =>
  change(async () => ((await isStored(token)) ? Option.some(await run()) : Option.none()));

export const forgetCachesIfSignedOut = () =>
  change(async () => {
    if (Option.isSome(await deviceCredentials.getStoredToken())) return;
    await forgetSessionCaches();
    await deviceCredentials.forgetSessionExpiry().catch(ignore);
  });

export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hears before the stored session ends, is replaced by another, or is found missing, to delete what it left here. */
export function onSessionChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** A late reply for an earlier session must never clear a newly signed-in account. */
export function endSession(token: string): Promise<void> {
  return change(async () => {
    if (!(await isStored(token))) return;
    for (const listener of listeners) listener();
    await forgetSessionCaches();
    await deviceCredentials.forgetToken();
    await deviceCredentials.forgetSessionExpiry().catch(ignore);
  });
}
