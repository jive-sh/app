import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api, convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";

/**
 * The page's side of signing in, against @jive-sh/server (its address comes from the published client, so it has
 * one source, the server's own deploy). The session token is kept in `sessionStorage`: it is a bearer credential,
 * so it must not ride along in a cookie, and it should not outlive the tab.
 */

const server = new ConvexHttpClient(convexUrl);
const TOKEN_KEY = "jive.session.token";

export interface Account {
  readonly username: string;
  readonly createdAt: number;
  readonly passkeys: ReadonlyArray<{ readonly credentialId: string; readonly createdAt: number }>;
}

/** A program on this person's machine waiting to be signed in: the page was opened as `/login?request=<id>`. */
export type SignInRequestId = string & { readonly SignInRequestId: unique symbol };

export function storedToken(): string | undefined {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    // Private browsing and blocked storage throw rather than returning null.
    return undefined;
  }
}

function remember(token: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Not fatal: the session only does not survive a reload.
  }
}

/** Revokes the session on the server and forgets it here. */
export async function signOut(): Promise<void> {
  const token = storedToken();
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing stored.
  }
  if (token !== undefined) await server.mutation(api.sessions.signOut, { sessionToken: token });
}

/** The signed-in account, or undefined when the stored session is gone (expired, revoked, or never stored). */
export async function loadAccount(): Promise<Account | undefined> {
  const token = storedToken();
  if (token === undefined) return undefined;
  const account = await server.query(api.accounts.me, { sessionToken: token });
  return account ?? undefined;
}

/** Creates an account: a passkey and nothing else. Its handle is derived on the server. */
export async function createAccount(approving?: SignInRequestId): Promise<void> {
  const { options } = await server.action(api.auth.registrationOptions, {});
  const response = await startRegistration({ optionsJSON: options });
  const opened = await server.action(api.auth.register, { challenge: options.challenge, response, ...approvalOf(approving) });
  remember(opened.sessionToken);
}

/** Signs in with whatever passkey the authenticator offers for jive.sh; no username is asked for. */
export async function signIn(approving?: SignInRequestId): Promise<void> {
  const { options } = await server.action(api.auth.signInOptions, {});
  const response = await startAuthentication({ optionsJSON: options });
  const opened = await server.action(api.auth.signIn, { challenge: options.challenge, response, ...approvalOf(approving) });
  remember(opened.sessionToken);
}

export function signInRequestOfPage(): SignInRequestId | undefined {
  if (typeof window === "undefined") return undefined;
  const url = new URL(window.location.href);
  const requestId = url.pathname === "/login" ? url.searchParams.get("request") : null;
  return requestId === null || requestId === "" ? undefined : requestId as SignInRequestId;
}

export async function describeSignInRequest(requestId: SignInRequestId) {
  return await server.query(api.signInRequests.describe, { requestId });
}

const approvalOf = (approving: SignInRequestId | undefined): { readonly signInRequestId?: string } =>
  approving === undefined ? {} : { signInRequestId: approving };

/**
 * What to show for a failure. The server's refusals carry a message for the person; a cancelled ceremony throws a
 * DOMException whose default text ("The operation either timed out or was not allowed") reads as a fault, though
 * it is usually the person closing the prompt.
 */
export function messageOf(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data);
  if (cause instanceof Error && (cause.name === "NotAllowedError" || cause.name === "AbortError")) {
    return "That was cancelled. Try again when you are ready.";
  }
  return cause instanceof Error ? cause.message : String(cause);
}
