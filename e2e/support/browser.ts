import { Effect } from "effect";
import { chromium, type Page } from "playwright";

/**
 * The website in headless Chromium, with a software passkey: Chrome's virtual WebAuthn authenticator (CTAP2,
 * built in, resident keys, user verification that always passes), which answers the page's passkey prompts the way
 * a person's would. Calls to the production server's URL are answered by the local server, so the exported bundle
 * runs unchanged.
 */
export interface WebsiteInBrowser {
  readonly page: Page;
  /** Uncaught errors the page threw, in order. */
  readonly pageErrors: ReadonlyArray<string>;
}

/** One Playwright call as an Effect, failing with what it was doing. */
export const inBrowser = <A>(label: string, call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: (cause) => `${label}: ${cause instanceof Error ? cause.message : String(cause)}` });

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
  const page = yield* inBrowser("open a page", () => context.newPage());
  const pageErrors: Array<string> = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  for (const { from, to } of [{ from: input.productionServerUrl, to: input.localServerUrl }, { from: input.productionSiteUrl, to: input.localSiteUrl }]) {
    yield* inBrowser(`route ${from} to the local server`, () => page.route(`${from}/**`, async (route) => {
      await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(from, to) }) });
    }));
  }

  const devtools = yield* inBrowser("open DevTools", () => context.newCDPSession(page));
  yield* inBrowser("add a virtual authenticator", async () => {
    await devtools.send("WebAuthn.enable");
    await devtools.send("WebAuthn.addVirtualAuthenticator", {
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
  return { page, pageErrors } satisfies WebsiteInBrowser;
});

