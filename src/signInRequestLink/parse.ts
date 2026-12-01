/** A program on this person's machine waiting to be signed in, named by a `https://jive.sh/login?request=<id>` link. */
export type SignInRequestId = string & { readonly SignInRequestId: unique symbol };

/**
 * What an "Add a phone" QR code on jive.sh carries: a sign-in request the computer's passkey already approved, and
 * its claim secret, so the app on the phone claims that session (`/add-phone?request=<id>&claim=<secret>`).
 */
export interface PhoneLink {
  readonly requestId: SignInRequestId;
  readonly claimSecret: string;
}

/**
 * The query parameters of a link to `path` on any host, or undefined for another path. Parsed by hand: React
 * Native's `URL` lacks parts of `searchParams` on some versions.
 */
function queryOf(href: string, path: string): ReadonlyMap<string, string> | undefined {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)\?([^#]*)/i.exec(href);
  if (match === null || match[1] !== path) return undefined;
  return new Map(match[2]!.split("&").map((pair) => {
    const [name = "", value = ""] = pair.split("=");
    return [decodeURIComponent(name), decodeURIComponent(value)] as const;
  }));
}

/**
 * The request a `/login?request=<id>` link names, whether the website was opened at it or Android handed the link
 * to the app (App Links).
 */
export function signInRequestOfUrl(href: string): SignInRequestId | undefined {
  const requestId = queryOf(href, "/login")?.get("request");
  return requestId === undefined || requestId === "" ? undefined : requestId as SignInRequestId;
}

export function phoneLinkOfUrl(href: string): PhoneLink | undefined {
  const query = queryOf(href, "/add-phone");
  const requestId = query?.get("request");
  const claimSecret = query?.get("claim");
  if (requestId === undefined || requestId === "" || claimSecret === undefined || claimSecret === "") return undefined;
  return { requestId: requestId as SignInRequestId, claimSecret };
}

/** The `/add-phone` link the QR code shows, on the website's own origin. */
export function phoneLinkUrl(origin: string, link: PhoneLink): string {
  return `${origin}/add-phone?request=${encodeURIComponent(link.requestId)}&claim=${encodeURIComponent(link.claimSecret)}`;
}

/** The request a sign-in notification carries in its `data` (`@jive-sh/server`'s `approvalDevices:pushSignInRequest`). */
export function signInRequestOfNotificationData(data: unknown): SignInRequestId | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { kind, requestId } = data as { kind?: unknown; requestId?: unknown };
  return kind === "signInRequest" && typeof requestId === "string" && requestId !== "" ? requestId as SignInRequestId : undefined;
}
