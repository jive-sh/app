import { useCallback, useState } from "react";
import type { CurrentVisit } from "./interface";
import { phoneLinkOfUrl, signInRequestOfUrl } from "./parse";

/**
 * On the website the visit is the page's own URL. Going home replaces it with `/` in place (no reload, so the
 * session this tab just stored stays), and the back button does not return to a used sign-in link.
 */
export function useVisit(): CurrentVisit {
  const [href, setHref] = useState(() => typeof window === "undefined" ? undefined : window.location.href);
  const goHome = useCallback(() => {
    window.history.replaceState(null, "", "/");
    setHref(window.location.href);
  }, []);
  if (href === undefined) return { visit: undefined, goHome };
  const requestId = signInRequestOfUrl(href);
  if (requestId !== undefined) return { visit: { kind: "approve", requestId, openedFrom: "link" }, goHome };
  const link = phoneLinkOfUrl(href);
  return { visit: link === undefined ? undefined : { kind: "addPhone", link }, goHome };
}
