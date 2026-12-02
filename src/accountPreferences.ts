import { api } from "@jive-sh/server-client";
import { useEffect, useMemo, useState } from "react";
import { liveClient, useLiveQuery } from "./liveQueries";
import { preferenceStorage, withLegacyMigration } from "./preferenceStorage";
import { preferenceValues, type Preferences } from "./preferences";
import { failureOf, isSessionEnded } from "./problem";
import { server } from "./server";
import type { Session } from "./session";
import { endSession, readSessionPreferences, sessionIsCurrent, writeSessionPreferences } from "./sessionState";

const signedOut = { ready: true, values: {} };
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

async function carryOver(sessionToken: string, saved: Preferences): Promise<void> {
  const raw = await preferenceStorage.readLegacy();
  if (Object.values(raw).every((value) => value === null)) return;
  const legacy = preferenceValues(raw);
  const changes = {
    ...(saved.appearance === undefined && legacy.appearance !== undefined ? { appearance: legacy.appearance } : {}),
    ...(saved.theme === undefined && legacy.theme !== undefined ? { theme: legacy.theme } : {}),
    ...(saved.tabStyle === undefined && legacy.tabStyle !== undefined ? { tabStyle: legacy.tabStyle } : {}),
  };
  if (!await sessionIsCurrent(sessionToken)) return;
  if (Object.keys(changes).length !== 0) await server.mutation(api.accounts.setPreferences, { sessionToken, ...changes });
  await preferenceStorage.forgetLegacy();
}

function migrateOnce(read: () => Promise<void>): Promise<void> {
  const next = migrating.then(() => withLegacyMigration(read));
  migrating = next.then(ignore, ignore);
  return next;
}

type PreferenceSnapshot = { token: string; owner: string; values: Preferences };

export function useAccountPreferences(session: Session | undefined) {
  const token = session?.token;
  const owner = session === undefined ? undefined : JSON.stringify([session.account.createdAt, session.account.username]);
  const args = token === undefined ? "skip" : { sessionToken: token };
  const query = useLiveQuery(api.accounts.preferences, args);
  const saved = query.status === "success" ? query.data : undefined;
  const [cache, setCache] = useState<PreferenceSnapshot>();
  const [confirmed, setConfirmed] = useState<PreferenceSnapshot>();
  const [problem, setProblem] = useState<{ token: string; message?: string }>();
  const [pending, setPending] = useState<{ token: string; count: number }>();
  const hasPendingWrites = pending !== undefined && pending.token === token && pending.count > 0;
  const migration = useMemo(() => ({ started: false }), [token, owner]);

  useEffect(() => {
    if (token === undefined || owner === undefined) return;
    let current = true;
    void readSessionPreferences(token).then((contents) => {
      const values = cachedValues(contents, owner);
      if (current && values !== undefined) setCache({ token, owner, values });
    }).catch(ignore);
    return () => { current = false; };
  }, [token, owner]);

  useEffect(() => {
    if (token === undefined || owner === undefined || saved === undefined || hasPendingWrites) return;
    setConfirmed({ token, owner, values: saved });
    void writeSessionPreferences(token, JSON.stringify({ owner, values: saved })).catch(ignore);
    if (!migration.started) {
      migration.started = true;
      void migrateOnce(async () => {
        if (await sessionIsCurrent(token)) await carryOver(token, saved);
      }).catch((cause) => {
        if (!isSessionEnded(cause)) setProblem({ token, message: failureOf(cause) });
      });
    }
  }, [token, owner, saved, hasPendingWrites, migration]);

  const choose = useMemo(() => {
    if (token === undefined) return ignore;
    return (changes: Preferences) => {
      setProblem({ token });
      setPending((current) => ({ token, count: current?.token === token ? current.count + 1 : 1 }));
      const input = { sessionToken: token };
      void liveClient.mutation(api.accounts.setPreferences, { ...input, ...changes }, {
        optimisticUpdate(store) {
          const previous = store.getQuery(api.accounts.preferences, input);
          if (previous !== undefined) store.setQuery(api.accounts.preferences, input, { ...previous, ...changes });
        },
      }).catch((cause) => {
        if (isSessionEnded(cause)) void endSession(token);
        else setProblem({ token, message: "Preferences not saved" });
      }).finally(() => setPending((current) => current?.token === token ? { token, count: current.count - 1 } : current));
    };
  }, [token]);

  if (token === undefined) return { ...signedOut, choose };
  const snapshot = confirmed?.token === token && confirmed.owner === owner ? confirmed : cache;
  const previousValues = snapshot?.token === token && snapshot.owner === owner ? snapshot.values : undefined;
  return {
    ready: saved !== undefined || previousValues !== undefined || query.status === "error",
    values: saved ?? previousValues ?? {},
    problem: (problem?.token === token ? problem.message : undefined)
      ?? (query.status === "error" && !isSessionEnded(query.error) ? failureOf(query.error) : undefined),
    choose,
  };
}
