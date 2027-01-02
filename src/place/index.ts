import { Option } from "effect";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
import { withoutRestart } from "../appUpdate/holds";
import { ignore } from "../ignore";
import { useSessionToken } from "../liveQueries";
import type { Account } from "../session";
import { readForSession, runForSession } from "../sessionState";
import type { CurrentPlace, Place } from "./interface";
import { encodeLastPlace, getLinkedPlace, restoreLastPlace } from "./lastPlace";
import { getLastPlace, saveLastPlace } from "./storage";

export * from "./interface";
export { isAccountPlace, isCommunityPlace } from "./parse";

/** The place a session has open. */
interface OpenPlace {
  readonly token: string;
  readonly place: Place;
  readonly restored: boolean;
}

export function usePlace({ username, createdAt }: Account): Option.Option<CurrentPlace> {
  const maybeToken = useSessionToken();
  const [maybeOpen, setOpen] = useState(Option.none<OpenPlace>());
  const go = useCallback(
    (place: Place) => {
      if (Option.isNone(maybeToken)) return;
      const token = maybeToken.value;
      setOpen(Option.some({ token, place, restored: false }));
      // Android can kill the process without a background event. Save on navigation and let an OTA restart wait.
      withoutRestart("place", () =>
        runForSession({
          token,
          run: () => saveLastPlace(encodeLastPlace({ account: { username, createdAt }, place })),
        }),
      ).catch(ignore);
    },
    [maybeToken, username, createdAt],
  );

  const maybeShown = Option.filter(maybeOpen, ({ token }) => Option.contains(maybeToken, token));
  const isOpen = Option.isSome(maybeShown);
  useEffect(() => {
    if (Option.isNone(maybeToken)) return () => {};
    const token = maybeToken.value;
    let restoring = true;
    const openLink = (url: string) => {
      const maybePlace = getLinkedPlace(url);
      if (Option.isNone(maybePlace)) return;
      restoring = false;
      Linking.clearInitialURL();
      go(maybePlace.value);
    };
    const subscription = Linking.addEventListener("url", ({ url }) => openLink(url));
    const maybeUrl = Option.fromNullishOr(Linking.getLinkingURL());
    if (Option.isSome(maybeUrl)) openLink(maybeUrl.value);
    if (restoring && !isOpen) {
      readForSession({ token, run: getLastPlace })
        .then(Option.flatten)
        .catch(() => Option.none<string>())
        .then((maybeSaved) => {
          if (!restoring) return;
          const place = restoreLastPlace({ account: { username, createdAt }, maybeSaved });
          setOpen(Option.some({ token, place, restored: true }));
        })
        .catch(ignore);
    }
    return () => {
      restoring = false;
      subscription.remove();
    };
  }, [maybeToken, username, createdAt, isOpen, go]);

  return Option.map(maybeShown, ({ place, restored }) => ({ place, restored, go }));
}
