import { api } from "@jive-sh/server-client";
import { Option, pipe } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { mutateShowing } from "./convex/coreServer";
import type { FunctionReturnType } from "./convex/functions";
import { dataOf, useLiveQuery, whenSignedIn } from "./liveQueries";
import { preferenceStorage, withLegacyMigration } from "./preferenceStorage";
import { DEFAULT_PREFERENCES, readPreferences, withDefaults, type PreferenceChange, type Preferences, type StoredPreferences } from "./preferences";
import { formatFailure, isSessionEnded } from "./problem";
import { server } from "./server";
import type { Session } from "./session";
import { endSession, sessionIsCurrent } from "./sessionState";
import { useStableOption } from "./stableOption";

const ignore = () => {};
let migrating = Promise.resolve();

const readAnswer = (answer: FunctionReturnType<typeof api.accounts.preferences>): StoredPreferences => ({
  maybeAppearance: Option.fromUndefinedOr(answer.appearance),
  maybeTheme: Option.fromUndefinedOr(answer.theme),
  maybeTabStyle: Option.fromUndefinedOr(answer.tabStyle),
});

/** What an earlier version kept, for a preference the account has none of. */
const missing = <Choice>(maybeSaved: Option.Option<string>, maybeLegacy: Option.Option<Choice>) => (Option.isSome(maybeSaved) ? Option.none() : maybeLegacy);

async function carryOver(sessionToken: string, saved: StoredPreferences): Promise<void> {
  const kept = await preferenceStorage.getLegacy();
  if (Object.values(kept).every(Option.isNone)) return;
  const legacy = readPreferences(kept);
  const changes = {
    ...Option.match(missing(saved.maybeAppearance, legacy.maybeAppearance), { onNone: () => ({}), onSome: (appearance) => ({ appearance }) }),
    ...Option.match(missing(saved.maybeTheme, legacy.maybeTheme), { onNone: () => ({}), onSome: (theme) => ({ theme }) }),
    ...Option.match(missing(saved.maybeTabStyle, legacy.maybeTabStyle), { onNone: () => ({}), onSome: (tabStyle) => ({ tabStyle }) }),
  };
  if (!(await sessionIsCurrent(sessionToken))) return;
  if (Object.keys(changes).length !== 0) await server.mutation(api.accounts.setPreferences, { sessionToken, ...changes });
  await preferenceStorage.forgetLegacy();
}

function migrateOnce(read: () => Promise<void>): Promise<void> {
  const next = migrating.then(() => withLegacyMigration(read));
  migrating = next.then(ignore, ignore);
  return next;
}

interface Confirmed {
  readonly token: string;
  readonly owner: string;
  readonly saved: StoredPreferences;
}
/** The changes a session is still saving. */
interface Pending {
  readonly token: string;
  readonly count: number;
}
const countFor = (maybePending: Option.Option<Pending>, token: string) =>
  pipe(
    maybePending,
    Option.filter((pending) => pending.token === token),
    Option.match({ onNone: () => 0, onSome: ({ count }) => count }),
  );

export interface AccountPreferences {
  /** False while a signed-in account's own preferences aren't known. */
  readonly ready: boolean;
  readonly values: Preferences;
  readonly maybeProblem: Option.Option<string>;
  readonly choose: (change: PreferenceChange) => void;
}

export function useAccountPreferences(maybeSession: Option.Option<Session>): AccountPreferences {
  const maybeToken = useStableOption(Option.map(maybeSession, ({ token }) => token));
  const maybeOwner = useStableOption(Option.map(maybeSession, ({ account }) => JSON.stringify([account.createdAt, account.username])));
  const query = useLiveQuery(
    api.accounts.preferences,
    whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken })),
  );
  const maybeAnswer = useStableOption(dataOf(query));
  const maybeSaved = useMemo(() => Option.map(maybeAnswer, readAnswer), [maybeAnswer]);
  const [maybeConfirmed, setConfirmed] = useState(Option.none<Confirmed>());
  const [maybeUnsaved, setUnsaved] = useState(Option.none<{ readonly token: string; readonly message: string }>());
  const [maybePending, setPending] = useState(Option.none<Pending>());
  const hasPendingWrites = Option.exists(maybeToken, (token) => countFor(maybePending, token) > 0);
  /** The session and account whose older preferences were already looked for. */
  const migrated = useRef("");

  useEffect(() => {
    if (Option.isNone(maybeToken) || Option.isNone(maybeOwner) || Option.isNone(maybeSaved) || hasPendingWrites) return;
    const token = maybeToken.value;
    const owner = maybeOwner.value;
    const saved = maybeSaved.value;
    setConfirmed(Option.some({ token, owner, saved }));
    const migrating = JSON.stringify([token, owner]);
    if (migrated.current !== migrating) {
      migrated.current = migrating;
      migrateOnce(async () => {
        if (await sessionIsCurrent(token)) await carryOver(token, saved);
      }).catch((cause) => {
        if (!isSessionEnded(cause)) setUnsaved(Option.some({ token, message: formatFailure(cause, "Couldn’t carry over your saved preferences.") }));
      });
    }
  }, [maybeToken, maybeOwner, maybeSaved, hasPendingWrites]);

  const choose = useMemo(
    () =>
      Option.match(maybeToken, {
        onNone: () => ignore,
        onSome: (token) => (change: PreferenceChange) => {
          setUnsaved(Option.none());
          setPending((maybeCurrent) => Option.some({ token, count: countFor(maybeCurrent, token) + 1 }));
          const input = { sessionToken: token };
          mutateShowing({
            mutation: api.accounts.setPreferences,
            args: { ...input, ...change },
            query: api.accounts.preferences,
            queryArgs: input,
            change: (shown) => ({ ...shown, ...change }),
          })
            .catch((cause) => {
              if (isSessionEnded(cause)) endSession(token);
              else setUnsaved(Option.some({ token, message: formatFailure(cause, "Couldn’t save your preferences.") }));
            })
            .finally(() => setPending(Option.map((pending) => (pending.token === token ? { token, count: pending.count - 1 } : pending))));
        },
      }),
    [maybeToken],
  );

  const maybePrevious = pipe(
    maybeConfirmed,
    Option.filter(({ token, owner }) => Option.contains(maybeToken, token) && Option.contains(maybeOwner, owner)),
    Option.map(({ saved }) => saved),
  );
  const maybeShown = Option.orElse(maybeSaved, () => maybePrevious);
  const maybeProblem = useStableOption(
    pipe(
      maybeUnsaved,
      Option.filter(({ token }) => Option.contains(maybeToken, token)),
      Option.map(({ message }) => message),
      Option.orElse(() =>
        query._tag === "Failed" && !isSessionEnded(query.error) ? Option.some(formatFailure(query.error, "Couldn’t load your preferences.")) : Option.none(),
      ),
    ),
  );
  return {
    ready: Option.isNone(maybeToken) || Option.isSome(maybeShown) || query._tag === "Failed",
    values: Option.match(maybeShown, { onNone: () => DEFAULT_PREFERENCES, onSome: (saved) => withDefaults(readPreferences(saved)) }),
    maybeProblem,
    choose,
  };
}
