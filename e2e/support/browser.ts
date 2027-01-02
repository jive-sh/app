import { Array as Arr, Effect, Option } from "effect";
import { chromium, type CDPSession, type Page } from "playwright";
import { pageTools } from "./bundle";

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
  Effect.tryPromise({
    try: call,
    catch: (cause) => `${label}: ${cause instanceof Error ? Option.getOrElse(Option.fromUndefinedOr(cause.stack), () => cause.message) : String(cause)}`,
  });

/** Gives a page a software passkey provider, which makes and uses passkeys without a prompt. */
export const addAuthenticator = Effect.fn(function* (page: Page) {
  const devtools = yield* inBrowser("open DevTools", () => page.context().newCDPSession(page));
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
  return { devtools, id: authenticatorId };
});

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

  for (const { from, to } of [
    { from: input.productionServerUrl, to: input.localServerUrl },
    { from: input.productionSiteUrl, to: input.localSiteUrl },
  ]) {
    yield* inBrowser(`route ${from} to the local server`, () =>
      page.route(`${from}/**`, async (route) => {
        await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(from, to) }) });
      }),
    );
  }

  const tools = yield* inBrowser("bundle the page's tools", pageTools);
  const isPlayed = input.localServerUrl === input.origin;
  const playSocket = `window.inPage.installFixtureSocket(${JSON.stringify({ origin: input.productionServerUrl })});`;
  yield* inBrowser(isPlayed ? "use the test backend fixture for Convex subscriptions" : "put the tools on the page", () =>
    page.addInitScript({ content: `${tools}\n${isPlayed ? playSocket : ""}` }),
  );
  if (!isPlayed)
    yield* inBrowser("route Convex subscriptions to the local backend", () =>
      page.addInitScript(
        ({ production, local }) => {
          globalThis.WebSocket = new Proxy(globalThis.WebSocket, {
            construct(target, [address, ...rest]: ReadonlyArray<unknown>) {
              const url = new URL(String(address));
              if (url.host === new URL(production).host) {
                const backend = new URL(local);
                url.host = backend.host;
                url.protocol = backend.protocol === "https:" ? "wss:" : "ws:";
              }
              return Reflect.construct(target, [url, ...rest]);
            },
          });
        },
        { production: input.productionServerUrl, local: input.localServerUrl },
      ),
    );
  const authenticator = yield* addAuthenticator(page);
  return {
    page,
    pageErrors,
    authenticator,
    async copyPasskeyTo(target) {
      const { credentials } = await authenticator.devtools.send("WebAuthn.getCredentials", { authenticatorId: authenticator.id });
      if (credentials.length !== 1) throw new Error("Expected one test passkey");
      await target.authenticator.devtools.send("WebAuthn.addCredential", {
        authenticatorId: target.authenticator.id,
        credential: Option.getOrThrow(Arr.head(credentials)),
      });
    },
  } satisfies WebsiteInBrowser;
});
