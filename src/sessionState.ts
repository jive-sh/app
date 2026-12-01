import { deviceCredentials } from "./device";

const listeners = new Set<() => void>();
let changing = Promise.resolve();

function change<A>(task: () => Promise<A>): Promise<A> {
  const next = changing.then(task);
  changing = next.then(() => undefined, () => undefined);
  return next;
}

export const readSessionToken = () => changing.then(() => deviceCredentials.readStoredToken());
export const rememberSession = (token: string) => change(() => deviceCredentials.storeToken(token));

export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A late reply for an earlier session must never clear a newly signed-in account. */
export function endSession(token: string): Promise<void> {
  return change(async () => {
    if (await deviceCredentials.readStoredToken() !== token) return;
    for (const listener of listeners) listener();
    await deviceCredentials.forgetToken();
  });
}
