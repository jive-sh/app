import { Option } from "effect";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useState } from "react";
import { withoutRestart } from "../appUpdate/holds";
import { useLiveSession } from "../liveQueries";
import type { Account } from "../session";
import { runForSession } from "../sessionState";
import type { CurrentPlace, Place } from "./interface";
import { encodeLastPlace, linkedPlace, restoreLastPlace } from "./lastPlace";
import { readLastPlace, saveLastPlace } from "./storage";

export * from "./interface";
export { isAccountPlace, isCommunityPlace } from "./parse";

export function usePlace({ username, createdAt }: Account): CurrentPlace | undefined {
  const token = useLiveSession();
  const [current, setCurrent] = useState<{ token: string; place: Place; restored: boolean }>();
  const go = useCallback((place: Place) => {
    if (token === undefined) return;
    setCurrent({ token, place, restored: false });
    // Android can kill the process without a background event. Save on navigation and let an OTA restart wait.
    void withoutRestart(() => runForSession({
      token, run: () => saveLastPlace(encodeLastPlace({ account: { username, createdAt }, place })),
    })).catch(() => undefined);
  }, [token, username, createdAt]);

  useEffect(() => {
    if (token === undefined) return;
    let restoring = true;
    const openLink = (url: string | null) => {
      const maybePlace = linkedPlace(url);
      if (Option.isNone(maybePlace)) return;
      restoring = false;
      Linking.clearInitialURL();
      go(maybePlace.value);
    };
    const subscription = Linking.addEventListener("url", ({ url }) => openLink(url));
    openLink(Linking.getLinkingURL());
    if (restoring && current?.token !== token) {
      void runForSession({ token, run: readLastPlace }).catch(() => Option.none()).then((maybeSaved) => {
        if (!restoring) return;
        const place = restoreLastPlace({ account: { username, createdAt }, saved: Option.getOrNull(maybeSaved) });
        setCurrent({ token, place, restored: true });
      });
    }
    return () => { restoring = false; subscription.remove(); };
  }, [token, username, createdAt, current?.token, go]);

  return current !== undefined && current.token === token ? { place: current.place, restored: current.restored, go } : undefined;
}
