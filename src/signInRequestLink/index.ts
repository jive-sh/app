import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useState } from "react";
import type { CurrentVisit, Visit } from "./interface";
import { phoneLinkOfUrl, signInRequestOfNotificationData, signInRequestOfUrl } from "./parse";

/**
 * In the app, a visit arrives two ways: Android opens a `https://jive.sh/login?request=<id>` or
 * `https://jive.sh/add-phone?…` link in the app (App Links, which the build configures for jive.sh), or the person
 * taps a sign-in notification. The newest one wins, so tapping a second notification moves to that request. Going
 * home drops the visit, so the account page shows.
 */
export function useVisit(): CurrentVisit {
  const [visit, setVisit] = useState<Visit | undefined>(undefined);
  const url = Linking.useLinkingURL();
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (url === null) return;
    const requestId = signInRequestOfUrl(url);
    if (requestId !== undefined) return setVisit({ kind: "approve", requestId, openedFrom: "link" });
    const link = phoneLinkOfUrl(url);
    if (link !== undefined) setVisit({ kind: "addPhone", link });
  }, [url]);

  useEffect(() => {
    const requestId = response === null || response === undefined
      ? undefined
      : signInRequestOfNotificationData(response.notification.request.content.data);
    if (requestId !== undefined) setVisit({ kind: "approve", requestId, openedFrom: "notification" });
  }, [response]);

  const goHome = useCallback(() => setVisit(undefined), []);
  return { visit, goHome };
}
