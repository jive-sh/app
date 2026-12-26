import { Option, pipe } from "effect";
import type { Visit } from "./interface";
import { getPhoneLinkOfUrl, getSignInRequestOfUrl } from "./parse";

/** The visit a link opens, on the website and in the app. None for a link to any other page. */
export const getVisitOfUrl = (href: string): Option.Option<Visit> =>
  pipe(
    getSignInRequestOfUrl(href),
    Option.map((request): Visit => ({ kind: "approve", ...request, openedFrom: "link" })),
    Option.orElse(() => Option.map(getPhoneLinkOfUrl(href), (link): Visit => ({ kind: "addPhone", link }))),
  );
