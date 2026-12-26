import { Function, Option, pipe, Schema } from "effect";

/** A program on this person's machine waiting to be signed in, named by a `https://jive.sh/login?request=<id>` link. */
export const SignInRequestId = pipe(Schema.NonEmptyString, Schema.brand("SignInRequestId"));
export type SignInRequestId = typeof SignInRequestId.Type;

/** The request a link names, and the secret that lets whoever holds the link approve it by signing in. */
export interface LinkedSignInRequest {
  readonly requestId: SignInRequestId;
  readonly maybeApprovalLinkSecret: Option.Option<string>;
}

/**
 * What an "Add a phone" QR code on jive.sh carries: a sign-in request the computer's passkey already approved, and
 * its claim secret, so the app on the phone claims that session (`/add-phone?request=<id>&claim=<secret>`).
 */
export interface PhoneLink {
  readonly requestId: SignInRequestId;
  readonly claimSecret: string;
}

/** One `name=value` of a query, decoded. A name alone has an empty value. */
const readPair = (pair: string): readonly [name: string, value: string] => {
  const equals = pair.indexOf("=");
  return equals === -1 ? [decodeURIComponent(pair), ""] : [decodeURIComponent(pair.slice(0, equals)), decodeURIComponent(pair.slice(equals + 1))];
};
/** A query whose percent-encoding is broken is no link of ours. */
const readQuery = Option.liftThrowable((query: string): ReadonlyMap<string, string> => new Map(query.split("&").map(readPair)));

/**
 * The query parameters of a link to `path` on any host, and none for another path. Parsed by hand: React
 * Native's `URL` lacks parts of `searchParams` on some versions.
 */
const getQuery = (href: string, path: string): Option.Option<ReadonlyMap<string, string>> =>
  pipe(
    Option.fromNullOr(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)\?([^#]*)/i.exec(href)),
    Option.filter(([, linkPath = ""]) => linkPath === path),
    Option.flatMap(([, , query = ""]) => readQuery(query)),
  );

/** A parameter that is there and isn't empty. */
const getParameter = (query: ReadonlyMap<string, string>, name: string): Option.Option<string> =>
  Option.filter(Option.fromUndefinedOr(query.get(name)), (value) => value !== "");
const getRequestId = (query: ReadonlyMap<string, string>): Option.Option<SignInRequestId> =>
  Option.map(getParameter(query, "request"), (requestId) => SignInRequestId.make(requestId));

/**
 * The request a `/login?request=<id>` link names, whether the website was opened at it or Android handed the link
 * to the app (App Links).
 */
export const getSignInRequestOfUrl = (href: string): Option.Option<LinkedSignInRequest> =>
  pipe(
    getQuery(href, "/login"),
    Option.flatMap((query) => Option.map(getRequestId(query), (requestId) => ({ requestId, maybeApprovalLinkSecret: getParameter(query, "approval") }))),
  );

export const getPhoneLinkOfUrl = (href: string): Option.Option<PhoneLink> =>
  pipe(
    getQuery(href, "/add-phone"),
    Option.flatMap((query) => Option.all({ requestId: getRequestId(query), claimSecret: getParameter(query, "claim") })),
  );

/** The `/add-phone` link the QR code shows, on the website's own origin. */
export function phoneLinkUrl(origin: string, link: PhoneLink): string {
  return `${origin}/add-phone?request=${encodeURIComponent(link.requestId)}&claim=${encodeURIComponent(link.claimSecret)}`;
}

/** What a sign-in notification carries in its `data` (`@jive-sh/server`'s `approvalDevices:pushSignInRequest`). */
const SignInRequestNotification = Schema.Struct({ kind: Schema.Literal("signInRequest"), requestId: SignInRequestId });
export const getSignInRequestOfNotificationData: (data: unknown) => Option.Option<SignInRequestId> = Function.flow(
  Schema.decodeUnknownOption(SignInRequestNotification),
  Option.map(({ requestId }) => requestId),
);
