import { Effect } from "effect";
import { chromium, type CDPSession, type Page } from "playwright";
import { installFixtureSocket } from "./fixtureSocket";

/**
 * The website in headless Chromium, with a software passkey: Chrome's virtual WebAuthn authenticator (CTAP2,
 * built in, resident keys, user verification that always passes), which answers the page's passkey prompts the way
 * a person's would. Calls to the production server's URL are answered by the local server, so the exported bundle
 * runs unchanged.
 */
export interface WebsiteInBrowser {
  readonly page: Page;
  copyPasskeyTo(target: WebsiteInBrowser): Promise<void>;
  readonly authenticator: { readonly id: string; readonly devtools: CDPSession };
  /** Uncaught errors the page threw, in order. */
  readonly pageErrors: ReadonlyArray<string>;
}

/** One Playwright call as an Effect, failing with what it was doing. */
export const inBrowser = <A>(label: string, call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: (cause) => `${label}: ${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}` });

export const openWebsiteInBrowser = Effect.fn(function* (input: {
  readonly origin: string;
  readonly productionServerUrl: string;
  readonly localServerUrl: string;
  readonly productionSiteUrl: string;
  readonly localSiteUrl: string;
}) {
  const browser = yield* Effect.acquireRelease(
    inBrowser("launch Chromium", () => chromium.launch({ headless: true })),
    (browser) => Effect.promise(() => browser.close()),
  );
  const context = yield* inBrowser("open a context", () => browser.newContext());
  yield* inBrowser("allow the clipboard", () => context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: input.origin }));
  // A request still being answered when the browser closes, such as a check-in, would otherwise fail a finished suite.
  const page = yield* Effect.acquireRelease(
    inBrowser("open a page", () => context.newPage()),
    (page) => Effect.ignore(inBrowser("stop answering requests", () => page.unrouteAll({ behavior: "ignoreErrors" }))),
  );
  const pageErrors: Array<string> = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  for (const { from, to } of [{ from: input.productionServerUrl, to: input.localServerUrl }, { from: input.productionSiteUrl, to: input.localSiteUrl }]) {
    yield* inBrowser(`route ${from} to the local server`, () => page.route(`${from}/**`, async (route) => {
      await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(from, to) }) });
    }));
  }

  if (input.localServerUrl === input.origin) {
    yield* inBrowser("use the test backend fixture for Convex subscriptions", () => page.addInitScript(installFixtureSocket, { origin: input.productionServerUrl }));
  } else yield* inBrowser("route Convex subscriptions to the local backend", () => page.addInitScript(({ production, local }) => {
    const Socket = globalThis.WebSocket;
    globalThis.WebSocket = class LocalWebSocket extends Socket {
      constructor(input: string | URL, protocols?: string | string[]) {
        const url = new URL(input);
        if (url.host === new URL(production).host) {
          const backend = new URL(local);
          url.host = backend.host;
          url.protocol = backend.protocol === "https:" ? "wss:" : "ws:";
        }
        super(url, protocols);
      }
    };
  }, { production: input.productionServerUrl, local: input.localServerUrl }));
  const devtools = yield* inBrowser("open DevTools", () => context.newCDPSession(page));
  const { authenticatorId } = yield* inBrowser("add a virtual authenticator", async () => {
    await devtools.send("WebAuthn.enable");
    return await devtools.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  });
  return { page, pageErrors, authenticator: { devtools, id: authenticatorId }, async copyPasskeyTo(target) {
    const { credentials } = await devtools.send("WebAuthn.getCredentials", { authenticatorId });
    if (credentials.length !== 1) throw new Error("Expected one test passkey");
    await target.authenticator.devtools.send("WebAuthn.addCredential", {
      authenticatorId: target.authenticator.id,
      credential: credentials[0]!,
    });
  } } satisfies WebsiteInBrowser;
});

