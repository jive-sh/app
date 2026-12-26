import { Option, pipe } from "effect";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import { useStableOption } from "../stableOption";
import type { CurrentVisit, Visit } from "./interface";
import { getSignInRequestOfNotificationData } from "./parse";
import { getVisitOfUrl } from "./visitOfUrl";

/**
 * In the app, a visit arrives two ways: Android opens a `https://jive.sh/login?request=<id>` or
 * `https://jive.sh/add-phone?…` link in the app (App Links, which the build configures for jive.sh), or the person
 * taps a sign-in notification. The newest one wins, so tapping a second notification moves to that request. Going
 * home drops the visit, so the account page shows.
 */
export function useVisit(): CurrentVisit {
  const [maybeVisit, setMaybeVisit] = useState(Option.none<Visit>());
  const maybeUrl = useStableOption(Option.fromNullOr(Linking.useLinkingURL()));
  const maybeResponse = useStableOption(Option.fromNullishOr(Notifications.useLastNotificationResponse()));

  useEffect(() => {
    const maybeOpened = Option.flatMap(maybeUrl, getVisitOfUrl);
    if (Option.isSome(maybeOpened)) setMaybeVisit(maybeOpened);
  }, [maybeUrl]);

  useEffect(() => {
    const maybeOpened = pipe(
      maybeResponse,
      Option.flatMap((response) => Option.fromUndefinedOr(response.notification.request.content.data)),
      Option.flatMap(getSignInRequestOfNotificationData),
      Option.map((requestId): Visit => ({ kind: "approve", requestId, openedFrom: "notification", maybeApprovalLinkSecret: Option.none() })),
    );
    if (Option.isSome(maybeOpened)) setMaybeVisit(maybeOpened);
  }, [maybeResponse]);

  const goHome = useCallback(() => setMaybeVisit(Option.none()), []);
  return { maybeVisit, goHome };
}
