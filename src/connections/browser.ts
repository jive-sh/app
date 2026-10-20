import type { Effect } from "effect";
import { Data } from "effect";
import type { ConnectionMetadata } from "../modules/database/schema";

/**
 * What a connection implementation is handed to obtain a credential, and what it must return.
 *
 * The daemon on the person's machine constructs a browser, loads the implementation named by the
 * integration, and calls `connect`. Automation therefore runs in the daemon driving the browser over CDP —
 * not inside a web page — so same-origin policy, CORS and `X-Frame-Options` do not apply, and the requests
 * carry the person's own address and their own logged-in session because it is their own browser.
 *
 * This file is the contract an implementation compiles against. It deliberately describes no transport: a
 * local daemon today, something else later, without an implementation changing.
 */

export class BrowserError extends Data.TaggedError("BrowserError")<{
  readonly operation: string;
  readonly message: string;
}> {}

/** Refused before it happened: the implementation tried to leave the origins its type declared. */
export class OriginNotAllowed extends Data.TaggedError("OriginNotAllowed")<{
  readonly attempted: string;
  readonly allowed: ReadonlyArray<string>;
}> {}

/** The person declined, closed the window, or did not finish in time. */
export class HumanDeclined extends Data.TaggedError("HumanDeclined")<{
  readonly reason: "declined" | "abandoned" | "timed-out";
}> {}

export interface Page {
  /** Fails with `OriginNotAllowed` unless the URL is within the declared origins. */
  goto(url: string): Effect.Effect<void, BrowserError | OriginNotAllowed>;
  click(selector: string): Effect.Effect<void, BrowserError>;
  fill(selector: string, value: string): Effect.Effect<void, BrowserError>;
  /** Visible text of the first match, which is how a token is read off the page that just minted it. */
  text(selector: string): Effect.Effect<string, BrowserError>;
  waitFor(selector: string, options?: { readonly timeoutMillis?: number }): Effect.Effect<void, BrowserError>;
  currentUrl(): Effect.Effect<string, BrowserError>;

  /**
   * Hands the browser to the person and waits.
   *
   * Signing in, satisfying a second factor, and agreeing to a consent screen are all things an
   * implementation must ask for rather than attempt: scripting a login means handling the person's password,
   * and a provider's sign-in page is the most fragile and most defended page it has. `prompt` is shown to
   * them; `until` is how the implementation recognises that they finished.
   */
  askHuman(input: {
    readonly prompt: string;
    readonly until: { readonly selector: string } | { readonly urlMatches: string };
    readonly timeoutMillis?: number;
  }): Effect.Effect<void, BrowserError | HumanDeclined>;
}

export interface ConnectContext {
  readonly page: Page;
  /** Origins the integration's type declared. Navigation outside them is refused. */
  readonly allowedOrigins: ReadonlyArray<string>;
  /** Progress for the person watching. Never log a credential; the daemon does not redact. */
  readonly log: (message: string) => Effect.Effect<void>;
}

export interface Credential {
  /**
   * The implementation's own payload — a token, a cookie jar, whatever it needs back. Opaque to Jive, sealed
   * before it is stored, and never returned by the API.
   */
  readonly payload: string;
  /** What a person sees in a list of connections. Produced here because only this code can describe it. */
  readonly metadata: ConnectionMetadata;
  /** When the credential stops working, if it does. */
  readonly expiresAt?: string;
  readonly renewable: boolean;
}

export interface ConnectionImplementation {
  /**
   * Every origin this implementation may reach, declared up front.
   *
   * This is the containment boundary and it is a coarse one, so it is worth being exact about what it buys.
   * It decides *whose* logged-in session the implementation can touch — it cannot wander from the registry
   * you are connecting into the email account in the next tab. It does not constrain what it does once
   * inside an allowed origin: with a browser pointed at a site the person is signed into, an implementation
   * can do anything that person could. Trust in an implementation is therefore trust at the level of the
   * account it connects, which is why its package is pinned per integration and why connecting is step-up.
   */
  readonly origins: ReadonlyArray<string>;
  connect(context: ConnectContext): Effect.Effect<Credential, BrowserError | OriginNotAllowed | HumanDeclined>;
  /** Refresh without a person present, where the provider allows it. Absent means reconnecting by hand. */
  renew?(
    context: ConnectContext,
    previous: string,
  ): Effect.Effect<Credential, BrowserError | OriginNotAllowed | HumanDeclined>;
}
