import { convexUrl } from "@jive-sh/server-client";
import { deviceCredentials } from "./device";
import { passkeyProviderBridge } from "./passkeyProvider";
import { forgetLastPlace } from "./place/storage";
import { preferenceStorage } from "./preferenceStorage";

const listeners = new Set<() => void>();
let changing = Promise.resolve();

function change<A>(task: () => Promise<A>): Promise<A> {
  const next = changing.then(task);
  changing = next.then(() => undefined, () => undefined);
  return next;
}

async function forgetSessionCaches() {
  await Promise.all([
    preferenceStorage.forgetCache().catch(() => undefined),
    forgetLastPlace().catch(() => undefined),
    passkeyProviderBridge.clearAll().catch(() => undefined),
  ]);
}

export const readSessionToken = () => changing.then(() => deviceCredentials.readStoredToken());
export const rememberSession = (token: string, expiresAt: number) => change(async () => {
  if (await deviceCredentials.readStoredToken() !== token) await forgetSessionCaches();
  await deviceCredentials.storeToken(token);
  await deviceCredentials.storeSessionExpiry(expiresAt);
  await passkeyProviderBridge.syncSession({ sessionToken: token, serverUrl: convexUrl }).catch(() => undefined);
});

export const sessionIsCurrent = (token: string) => change(async () => await deviceCredentials.readStoredToken() === token);

export const writeSessionExpiry = (token: string, expiresAt: number) => change(async () => {
  if (await deviceCredentials.readStoredToken() === token) await deviceCredentials.storeSessionExpiry(expiresAt);
});

/** Serialize the token check and the cache operation together with sign-out and session replacement. */
export const withCurrentSession = <A>({ token, run }: { readonly token: string; readonly run: () => Promise<A> }) =>
  change(async () => await deviceCredentials.readStoredToken() === token ? await run() : undefined);

export const readSessionPreferences = (token: string) =>
  withCurrentSession({ token, run: () => preferenceStorage.readCache() });

export const writeSessionPreferences = (token: string, snapshot: string) =>
  withCurrentSession({ token, run: () => preferenceStorage.writeCache(snapshot) });

export const clearPreferencesIfSignedOut = () => change(async () => {
  if (await deviceCredentials.readStoredToken() !== undefined) return;
  await forgetSessionCaches();
  await deviceCredentials.storeSessionExpiry(undefined).catch(() => undefined);
});

export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A late reply for an earlier session must never clear a newly signed-in account. */
export function endSession(token: string): Promise<void> {
  return change(async () => {
    if (await deviceCredentials.readStoredToken() !== token) return;
    for (const listener of listeners) listener();
    await forgetSessionCaches();
    await deviceCredentials.forgetToken();
    await deviceCredentials.storeSessionExpiry(undefined).catch(() => undefined);
  });
}
