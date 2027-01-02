import { api } from "@jive-sh/server-client";
import { Equal, Option, pipe } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FunctionReturnType } from "./convex/functions";
import { ignore } from "./ignore";
import { dataOf, useLiveQuery, whenSignedIn } from "./liveQueries";
import { preferenceStorage, withLegacyMigration } from "./preferenceStorage";
import { readPreferences, withDefaults, type PreferenceChange, type Preferences, type StoredPreferences } from "./preferences";
import { formatFailure, isSessionEnded } from "./problem";
import { server } from "./server";
import type { Session } from "./session";
import { sessionIsCurrent } from "./sessionState";
import { useStableMaybe } from "./stableMaybe";

let migrating = Promise.resolve();

type Answer = FunctionReturnType<typeof api.accounts.preferences>;

const readAnswer = (answer: Answer): StoredPreferences => ({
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
  readonly answer: Answer;
}

/** One choice, shown over the server's answer while it is being saved, and once saved until the next answer. */
interface Choice {
  readonly token: string;
  readonly change: PreferenceChange;
  readonly isSaved: boolean;
}
/** The last choice of each preference. */
const lastOf = (choices: ReadonlyArray<Choice>) => choices.reduce<Answer>((last, { change }) => ({ ...last, ...change }), {});

/** Beside the other mutations, so a stuck save holds up no other change, such as signing out. `Saves` keeps the saves in order. */
const AT_ONCE = { skipQueue: true };

/** A session's saves. One is made at a time, and what is chosen meanwhile goes together in the next, so no earlier choice lands on a later one. */
interface Saves {
  readonly token: string;
  isSaving: boolean;
  sent: ReadonlyArray<Choice>;
  waiting: ReadonlyArray<Choice>;
  /** Whether the server's answer already held what was sent. One after it may hold what another device chose since. */
  wasAnswered: boolean;
}

export interface AccountPreferences {
  /** False while a signed-in account's own preferences aren't known. */
  readonly ready: boolean;
  readonly values: Preferences;
  readonly maybeProblem: Option.Option<string>;
  readonly choose: (change: PreferenceChange) => void;
}

export function useAccountPreferences(maybeSession: Option.Option<Session>): AccountPreferences {
  const maybeToken = useStableMaybe(Option.map(maybeSession, ({ token }) => token));
  const maybeOwner = useStableMaybe(Option.map(maybeSession, ({ account }) => JSON.stringify([account.createdAt, account.username])));
  const query = useLiveQuery(
    api.accounts.preferences,
    whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken })),
  );
  const maybeAnswer = useStableMaybe(dataOf(query));
  const [maybeConfirmed, setConfirmed] = useState(Option.none<Confirmed>());
  const [maybeUnsaved, setUnsaved] = useState(Option.none<{ readonly token: string; readonly message: string }>());
  const [chosen, setChosen] = useState<ReadonlyArray<Choice>>([]);
  const maybeSaves = useRef(Option.none<Saves>());
  /** The session that is open now, for a save that ends after another was opened. */
  const maybeOpen = useRef(maybeToken);
  maybeOpen.current = maybeToken;
  /** The session and account whose older preferences were already looked for. */
  const migrated = useRef("");

  useEffect(() => {
    if (Option.isNone(maybeToken) || Option.isNone(maybeOwner) || Option.isNone(maybeAnswer)) return;
    const token = maybeToken.value;
    const owner = maybeOwner.value;
    const answer = maybeAnswer.value;
    setConfirmed(Option.some({ token, owner, answer }));
    const migrating = JSON.stringify([token, owner]);
    if (migrated.current !== migrating) {
      migrated.current = migrating;
      migrateOnce(async () => {
        if (await sessionIsCurrent(token)) await carryOver(token, readAnswer(answer));
      }).catch((cause) => {
        if (!isSessionEnded(cause)) setUnsaved(Option.some({ token, message: formatFailure(cause, "Couldn’t carry over your saved preferences.") }));
      });
    }
  }, [maybeToken, maybeOwner, maybeAnswer]);

  useEffect(() => {
    if (Option.isNone(maybeAnswer)) return;
    const answer = maybeAnswer.value;
    if (Option.isSome(maybeSaves.current)) {
      const saves = maybeSaves.current.value;
      if (Equal.equals({ ...answer, ...lastOf(saves.sent) }, answer)) saves.wasAnswered = true;
    }
    setChosen((choices) => choices.filter(({ isSaved }) => !isSaved));
  }, [maybeAnswer]);

  const choose = useMemo(() => {
    const isOpen = (token: string) => Option.contains(maybeOpen.current, token);
    const saveWaiting = async (saves: Saves) => {
      const { token } = saves;
      saves.isSaving = true;
      while (saves.waiting.length > 0 && isOpen(token)) {
        const sent = saves.waiting;
        saves.sent = sent;
        saves.waiting = [];
        saves.wasAnswered = false;
        // The live answer may come after the save's own, so a saved choice stays shown until then.
        const staysShown = await server.mutation(api.accounts.setPreferences, { sessionToken: token, ...lastOf(sent) }, AT_ONCE).then(
          () => !saves.wasAnswered,
          (cause) => {
            if (isOpen(token) && !isSessionEnded(cause)) setUnsaved(Option.some({ token, message: formatFailure(cause, "Couldn’t save your preferences.") }));
            return false;
          },
        );
        setChosen((choices) =>
          choices.flatMap((choice) => {
            if (!sent.includes(choice)) return [choice];
            return staysShown ? [{ ...choice, isSaved: true }] : [];
          }),
        );
      }
      // What still waits is never sent: its session isn't open any more, and the next may have chosen anew for the same account.
      const dropped = saves.waiting;
      saves.waiting = [];
      saves.isSaving = false;
      setChosen((choices) => choices.filter((choice) => !dropped.includes(choice)));
    };
    return Option.match(maybeToken, {
      onNone: () => ignore,
      onSome: (token) => (change: PreferenceChange) => {
        const choice: Choice = { token, change, isSaved: false };
        const saves = pipe(
          maybeSaves.current,
          Option.filter((kept) => kept.token === token),
          Option.getOrElse((): Saves => ({ token, isSaving: false, sent: [], waiting: [], wasAnswered: false })),
        );
        maybeSaves.current = Option.some(saves);
        saves.waiting = [...saves.waiting, choice];
        setUnsaved(Option.none());
        setChosen((choices) => [...choices, choice]);
        if (!saves.isSaving) saveWaiting(saves).catch(ignore);
      },
    });
  }, [maybeToken]);

  const maybePrevious = pipe(
    maybeConfirmed,
    Option.filter(({ token, owner }) => Option.contains(maybeToken, token) && Option.contains(maybeOwner, owner)),
    Option.map(({ answer }) => answer),
  );
  const maybeShown = Option.orElse(maybeAnswer, () => maybePrevious);
  const maybeProblem = useStableMaybe(
    pipe(
      maybeUnsaved,
      Option.filter(({ token }) => Option.contains(maybeToken, token)),
      Option.map(({ message }) => message),
      Option.orElse(() =>
        query._tag === "Failed" && !isSessionEnded(query.error) ? Option.some(formatFailure(query.error, "Couldn’t load your preferences.")) : Option.none(),
      ),
    ),
  );
  const shown: Answer = {
    ...Option.getOrElse(maybeShown, () => ({})),
    ...lastOf(chosen.filter(({ token }) => Option.contains(maybeToken, token))),
  };
  return {
    ready: Option.isNone(maybeToken) || Option.isSome(maybeShown) || query._tag === "Failed",
    values: withDefaults(readPreferences(readAnswer(shown))),
    maybeProblem,
    choose,
  };
}
