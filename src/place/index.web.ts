import { Option } from "effect";
import { useCallback, useEffect, useState } from "react";
import type { CurrentPlace, Place } from "./interface";
import { pathOfPlace, placeOfUrl } from "./parse";

export * from "./interface";
export { isAccountPlace, isCommunityPlace } from "./parse";

/**
 * On the website the place is the page's address: opening a link to `/organizations?name=jive-sh` opens that
 * organization, choosing a tab or an organization pushes its address without a reload, and Back returns to the last.
 */
export function usePlace(): Option.Option<CurrentPlace> {
  const [place, setPlace] = useState<Place>(() => placeOfUrl(window.location.href));

  useEffect(() => {
    const onPopState = () => setPlace(placeOfUrl(window.location.href));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const go = useCallback((next: Place) => {
    window.history.pushState({}, "", pathOfPlace(next));
    setPlace(next);
  }, []);

  return Option.some({ place, restored: false, go });
}
