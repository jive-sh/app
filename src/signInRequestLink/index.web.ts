import type { Visit } from "./interface";
import { phoneLinkOfUrl, signInRequestOfUrl } from "./parse";

/** On the website the visit is the page's own URL, which stays the same for the page's life. */
export function useVisit(): Visit | undefined {
  if (typeof window === "undefined") return undefined;
  const requestId = signInRequestOfUrl(window.location.href);
  if (requestId !== undefined) return { kind: "approve", requestId, openedFrom: "link" };
  const link = phoneLinkOfUrl(window.location.href);
  return link === undefined ? undefined : { kind: "addPhone", link };
}
