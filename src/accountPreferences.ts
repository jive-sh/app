import { api } from "@jive-sh/server-client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { preferenceStorage, withLegacyMigration } from "./preferenceStorage";
import { preferenceValues, type Preferences } from "./preferences";
import { failureOf, isSessionEnded } from "./problem";
import { server } from "./server";
import type { Session } from "./session";
import { readSessionPreferences, sessionIsCurrent, writeSessionPreferences } from "./sessionState";

interface View {
  readonly ready: boolean;
  readonly values: Preferences;
  readonly problem?: string | undefined;
}

const signedOut: View = { ready: true, values: {} };
const emptySubscription = () => () => {};
const signedOutView = () => signedOut;
const ignore = () => {};
let migrating = Promise.resolve();

function cachedValues(contents: string | undefined, owner: string): Preferences | undefined {
  if (contents === undefined) return undefined;
  try {
    const cached: unknown = JSON.parse(contents);
    if (cached === null || typeof cached !== "object" || !("owner" in cached) || cached.owner !== owner
      || !("values" in cached) || cached.values === null || typeof cached.values !== "object") return undefined;
    return preferenceValues(cached.values);
  } catch {
    return undefined;
  }
}

async function carryOver(sessionToken: string, saved: Preferences): Promise<Preferences> {
  const raw = await preferenceStorage.readLegacy();
  if (Object.values(raw).every((value) => value === null)) return saved;
  const legacy = preferenceValues(raw);
  const changes = {
    ...(saved.appearance === undefined && legacy.appearance !== undefined ? { appearance: legacy.appearance } : {}),
    ...(saved.theme === undefined && legacy.theme !== undefined ? { theme: legacy.theme } : {}),
    ...(saved.tabStyle === undefined && legacy.tabStyle !== undefined ? { tabStyle: legacy.tabStyle } : {}),
  };
  if (!await sessionIsCurrent(sessionToken)) return saved;
  const values = Object.keys(changes).length === 0 ? saved : await server.mutation(api.accounts.setPreferences, { sessionToken, ...changes });
  await preferenceStorage.forgetLegacy();
  return values;
}

function migrateOnce(read: () => Promise<void>): Promise<void> {
  const next = migrating.then(() => withLegacyMigration(read));
  migrating = next.then(ignore, ignore);
  return next;
}

/** Owns one session's confirmed values and optimistic edits. Reads and writes are processed in their requested order. */
function preferenceSession(sessionToken: string, owner: string) {
  let view: View = { ready: false, values: {} };
  let saved: Preferences = {};
  let problem: string | undefined;
  let ready = false;
  let migrated = false;
  let refreshQueued = false;
  let pending = Promise.resolve();
  const edits = new Set<Preferences>();
  const listeners = new Set<() => void>();

  const publish = () => {
    const values = Object.assign({}, saved, ...edits);
    view = { ready, values, problem };
    for (const listener of listeners) listener();
  };
  const cache = async () => {
    await writeSessionPreferences(sessionToken, JSON.stringify({ owner, values: saved })).catch(ignore);
  };

  function refresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    pending = pending.then(async () => {
      try {
        if (!ready) {
          const cached = cachedValues(await readSessionPreferences(sessionToken).catch(() => undefined), owner);
          if (cached !== undefined) {
            saved = cached;
            ready = true;
            publish();
          }
        }
        const read = async () => {
          if (!await sessionIsCurrent(sessionToken)) return;
          saved = await server.query(api.accounts.preferences, { sessionToken });
          if (!migrated) {
            saved = await carryOver(sessionToken, saved);
            migrated = true;
          }
        };
        if (migrated) await read(); else await migrateOnce(read);
        problem = undefined;
        await cache();
      } catch (cause) {
        if (!isSessionEnded(cause)) problem = failureOf(cause);
      } finally {
        ready = true;
        refreshQueued = false;
        publish();
      }
    });
  }

  function choose(changes: Preferences) {
    edits.add(changes);
    problem = undefined;
    publish();
    pending = pending.then(async () => {
      try {
        if (!await sessionIsCurrent(sessionToken)) return;
        saved = await server.mutation(api.accounts.setPreferences, { sessionToken, ...changes });
        problem = undefined;
        await cache();
      } catch (cause) {
        if (!isSessionEnded(cause)) problem = "Preferences not saved";
      } finally {
        edits.delete(changes);
        publish();
      }
    });
  }

  return {
    refresh, choose, snapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function useAccountPreferences(session: Session | undefined, checked: number) {
  const token = session?.token;
  const owner = session === undefined ? undefined : JSON.stringify([session.account.createdAt, session.account.username]);
  const controller = useMemo(() => token === undefined || owner === undefined ? undefined : preferenceSession(token, owner), [token, owner]);
  const view = useSyncExternalStore(controller?.subscribe ?? emptySubscription, controller?.snapshot ?? signedOutView);
  useEffect(() => { controller?.refresh(); }, [controller, checked]);
  return { ...view, choose: controller?.choose ?? ignore };
}
