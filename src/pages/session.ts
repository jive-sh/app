import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

/**
 * The browser side of registration and sign-in.
 *
 * Requests go to `/api` relative to whatever host served the page, which works whether the API has a domain
 * of its own or shares this one — so there is nothing here to configure per environment and no cross-origin
 * request to make.
 *
 * The token is held in `sessionStorage`: it is a bearer credential, so it must not go in a cookie that rides
 * along with every request, and it should not outlive the tab.
 */

const TOKEN_KEY = "jive.session.token";

export interface Account {
  readonly accountId: string;
  readonly username: string;
  readonly createdAt: string;
}

export interface Passkey {
  readonly credentialId: string;
  readonly createdAt: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const call = async <Result>(
  method: string,
  path: string,
  options?: { readonly body?: unknown; readonly authenticated?: boolean },
): Promise<Result> => {
  const token = options?.authenticated === true ? storedToken() : undefined;
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    ...(options?.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });

  const text = await response.text();
  const body = text.length === 0 ? undefined : JSON.parse(text) as Record<string, unknown>;
  if (!response.ok) {
    // The API's errors carry a message; anything else is reported by status alone rather than guessed at.
    const message = typeof body?.["message"] === "string" ? body["message"] : `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }
  return body as Result;
};

export const storedToken = (): string | undefined => {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    // Private browsing and blocked storage both throw rather than returning null.
    return undefined;
  }
};

const remember = (token: string): void => {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Not fatal: the session simply does not survive a reload.
  }
};

export const forget = (): void => {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing to do; the token was never stored.
  }
};

/**
 * Creates an account. One call for options, the passkey ceremony, one call to finish — and no form, because
 * the handle is derived from the account id the server generated for these options.
 */
export async function createAccount(approving?: SignInRequestId): Promise<Account> {
  const { options } = await call<{ readonly options: Record<string, unknown> }>("POST", "/auth/registration/options");
  const response = await startRegistration({ optionsJSON: options as never });
  const result = await call<{ readonly account: Account; readonly session: { readonly token: string } }>(
    "POST",
    "/auth/registration",
    { body: { challenge: options["challenge"], response, ...approvalOf(approving) } },
  );
  remember(result.session.token);
  return result.account;
}

/** Signs in. No username is sent: the authenticator offers whatever passkeys it holds for this domain. */
export async function signIn(approving?: SignInRequestId): Promise<void> {
  const { options } = await call<{ readonly options: Record<string, unknown> }>("POST", "/auth/session/options");
  const response = await startAuthentication({ optionsJSON: options as never });
  const result = await call<{ readonly token: string }>("POST", "/auth/session", {
    body: { challenge: options["challenge"], response, ...approvalOf(approving) },
  });
  remember(result.token);
}

export const loadAccount = (): Promise<{ readonly account: Account; readonly passkeys: ReadonlyArray<Passkey> }> =>
  call("GET", "/account", { authenticated: true });

/**
 * A program on this person's machine (the Jive daemon) waiting to be signed in: the login page was opened as
 * `/login?request=<id>`. Signing in or creating an account with it approves the request, and the program then
 * collects a session of its own from the server; nothing is handed to the program through this page.
 */
export type SignInRequestId = string & { readonly SignInRequestId: unique symbol };

export interface SignInRequestState {
  readonly confirmationCode: string;
  readonly status: "pending" | "approved";
}

/** The request this page was opened for, when it is the login page with `?request=`. */
export const signInRequestOfPage = (): SignInRequestId | undefined => {
  const url = new URL(window.location.href);
  const requestId = url.pathname === "/login" ? url.searchParams.get("request") : null;
  return requestId === null || requestId === "" ? undefined : requestId as SignInRequestId;
};

export const describeSignInRequest = (requestId: SignInRequestId): Promise<SignInRequestState> =>
  call("GET", `/auth/sign-in-requests/${encodeURIComponent(requestId)}`);

const approvalOf = (approving: SignInRequestId | undefined): { readonly signInRequestId?: string } =>
  approving === undefined ? {} : { signInRequestId: approving };
