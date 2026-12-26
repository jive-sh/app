import { Option } from "effect";
import { useCallback, useMemo, useState } from "react";
import { pathOfPlace, placeOfUrl } from "../place/parse";
import type { CurrentVisit } from "./interface";
import { getVisitOfUrl } from "./visitOfUrl";

/** None where there is no page, as when Expo draws the website's first HTML. */
const getPageUrl = (): Option.Option<string> => ("window" in globalThis ? Option.some(window.location.href) : Option.none());

/**
 * On the website the visit is the page's own URL. Going home replaces it in place (no reload, so the session
 * this tab just stored stays) with the page it names, which is `/` for a sign-in link, so the back button does not return
 * to a used one and an address that is a page of its own stays.
 */
export function useVisit(): CurrentVisit {
  const [maybeHref, setMaybeHref] = useState(getPageUrl);
  const goHome = useCallback(() => {
    window.history.replaceState({}, "", pathOfPlace(placeOfUrl(window.location.href)));
    setMaybeHref(getPageUrl);
  }, []);
  const maybeVisit = useMemo(() => Option.flatMap(maybeHref, getVisitOfUrl), [maybeHref]);
  return { maybeVisit, goHome };
}
