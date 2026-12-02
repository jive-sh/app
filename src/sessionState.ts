import { deviceCredentials } from "./device";
import { preferenceStorage } from "./preferenceStorage";

const listeners = new Set<() => void>();
let changing = Promise.resolve();

function change<A>(task: () => Promise<A>): Promise<A> {
  const next = changing.then(task);
  changing = next.then(() => undefined, () => undefined);
  return next;
}

export const readSessionToken = () => changing.then(() => deviceCredentials.readStoredToken());
export const rememberSession = (token: string, expiresAt: number) => change(async () => {
  if (await deviceCredentials.readStoredToken() !== token) await preferenceStorage.forgetCache().catch(() => undefined);
  await deviceCredentials.storeToken(token);
  await deviceCredentials.storeSessionExpiry(expiresAt);
});

export const sessionIsCurrent = (token: string) => change(async () => await deviceCredentials.readStoredToken() === token);

export const writeSessionExpiry = (token: string, expiresAt: number) => change(async () => {
  if (await deviceCredentials.readStoredToken() === token) await deviceCredentials.storeSessionExpiry(expiresAt);
});

export const readSessionPreferences = (token: string) => change(async () =>
  await deviceCredentials.readStoredToken() === token ? await preferenceStorage.readCache() : undefined);

export const writeSessionPreferences = (token: string, snapshot: string) => change(async () => {
  if (await deviceCredentials.readStoredToken() === token) await preferenceStorage.writeCache(snapshot);
});

export const clearPreferencesIfSignedOut = () => change(async () => {
  if (await deviceCredentials.readStoredToken() !== undefined) return;
  await preferenceStorage.forgetCache().catch(() => undefined);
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
    await preferenceStorage.forgetCache().catch(() => undefined);
    await deviceCredentials.forgetToken();
    await deviceCredentials.storeSessionExpiry(undefined).catch(() => undefined);
  });
}
