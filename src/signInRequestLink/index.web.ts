import { useCallback, useState } from "react";
import { pathOfPlace, placeOfUrl } from "../place/parse";
import type { CurrentVisit } from "./interface";
import { phoneLinkOfUrl, signInRequestOfUrl } from "./parse";

/**
 * On the website the visit is the page's own URL. Going home replaces it in place (no reload, so the session
 * this tab just stored stays) with the page it names, which is `/` for a sign-in link, so the back button does not return
 * to a used one and an address that is a page of its own stays.
 */
export function useVisit(): CurrentVisit {
  const [href, setHref] = useState(() => typeof window === "undefined" ? undefined : window.location.href);
  const goHome = useCallback(() => {
    window.history.replaceState(null, "", pathOfPlace(placeOfUrl(window.location.href)));
    setHref(window.location.href);
  }, []);
  if (href === undefined) return { visit: undefined, goHome };
  const requestId = signInRequestOfUrl(href);
  if (requestId !== undefined) return { visit: { kind: "approve", requestId, openedFrom: "link" }, goHome };
  const link = phoneLinkOfUrl(href);
  return { visit: link === undefined ? undefined : { kind: "addPhone", link }, goHome };
}
