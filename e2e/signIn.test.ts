/// <reference types="bun" />
import { BunServices } from "@effect/platform-bun";
import { api, convexUrl } from "@jive-sh/server-client";
import { afterAll, beforeAll, expect, test as buntest } from "bun:test";
import { ConvexHttpClient } from "convex/browser";
import { Effect, Exit, Scope } from "effect";
import { inBrowser, openWebsiteInBrowser, type WebsiteInBrowser } from "./support/browser";
import { startLocalServer } from "./support/localServer";
import { serveWebsite } from "./support/website";

/**
 * jive.sh end to end, before any deploy: the exported website in a real browser with a software passkey, against
 * `@jive-sh/server` on a local backend. Creating an account on the login page lands on the home page, which shows
 * the key `ssh:publicKey` returns; a program's sign-in request approved on the login page also ends on the home page,
 * and the program's claim gets a session for the same account.
 */

const SETUP_TIMEOUT = 10 * 60 * 1000;
const STEP_TIMEOUT = 60 * 1000;
const SESSION_TOKEN_KEY = "jive.session.token";

let scope: Scope.Closeable;
let website: { readonly origin: string; readonly domain: string };
let browser: WebsiteInBrowser;
let server: ConvexHttpClient;

const run = <A>(effect: Effect.Effect<A, unknown, BunServices.BunServices | Scope.Scope>) =>
  Effect.runPromise(Effect.provide(Scope.provide(effect, scope), BunServices.layer));

function test(name: string, body: Effect.Effect<void, unknown, BunServices.BunServices | Scope.Scope>) {
  buntest(name, async () => { await run(body); }, STEP_TIMEOUT);
}

beforeAll(async () => {
  scope = await Effect.runPromise(Scope.make());
  await run(Effect.gen(function* () {
    website = yield* serveWebsite();
    const local = yield* startLocalServer({ websiteDomain: website.domain });
    server = new ConvexHttpClient(local.url);
    browser = yield* openWebsiteInBrowser({ origin: website.origin, productionServerUrl: convexUrl, localServerUrl: local.url });
  }));
}, SETUP_TIMEOUT);

afterAll(async () => {
  if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
});

const shownPublicKey = () => inBrowser("read the shown key", () => browser.page.getByLabel("SSH public key").textContent());
const sessionToken = () => inBrowser("read the session token", () =>
  browser.page.evaluate((key) => sessionStorage.getItem(key), SESSION_TOKEN_KEY));

/** The home page, signed in: at `/`, with the account's handle and the Security key section showing a key. */
const expectHomeSignedIn = Effect.fn(function* () {
  yield* inBrowser("land on the home page", () => browser.page.waitForURL(`${website.origin}/`));
  yield* inBrowser("show the Security key section", () => browser.page.getByText("Security key", { exact: true }).waitFor());
  yield* inBrowser("show the key", () => browser.page.getByLabel("SSH public key").waitFor());
});

let publicKey: string;

test("creating an account on the login page lands on the home page, which shows the account's SSH key", Effect.gen(function* () {
  yield* inBrowser("open the login page", () => browser.page.goto(`${website.origin}/login`));
  yield* inBrowser("create an account", () => browser.page.getByRole("button", { name: "Create an account" }).click());
  yield* expectHomeSignedIn();

  const token = yield* sessionToken();
  expect(token).toStartWith("jive_");
  const account = yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: token! }));
  yield* inBrowser("show the handle", () => browser.page.getByLabel("Signed in as").filter({ hasText: account!.username }).waitFor());

  const fromServer = yield* Effect.promise(() => server.query(api.ssh.publicKey, { sessionToken: token! }));
  publicKey = fromServer.publicKey;
  expect(publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=* \S+@jive\.sh$/);
  expect(yield* shownPublicKey()).toBe(publicKey);
}));

test("Copy puts the whole key line on the clipboard", Effect.gen(function* () {
  yield* inBrowser("copy the key", () => browser.page.getByRole("button", { name: "Copy" }).click());
  yield* inBrowser("confirm the copy", () => browser.page.getByRole("button", { name: "Copied" }).waitFor());
  const copied = yield* inBrowser("read the clipboard", () => browser.page.evaluate(() => navigator.clipboard.readText()));
  expect(copied).toBe(publicKey);
}));

test("approving a program's sign-in request on the login page ends on the home page, and the program gets the account's session", Effect.gen(function* () {
  const request = yield* Effect.promise(() => server.action(api.signInRequests.open, {}));
  yield* inBrowser("open the request's login page", () => browser.page.goto(`${website.origin}/login?request=${encodeURIComponent(request.requestId)}`));
  yield* inBrowser("sign in", () => browser.page.getByRole("button", { name: "Sign in" }).click());
  yield* expectHomeSignedIn();
  expect(yield* shownPublicKey()).toBe(publicKey);

  const claimed = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: request.requestId, claimSecret: request.claimSecret }));
  expect(claimed.status).toBe("approved");
  if (claimed.status !== "approved") return;
  const programKey = yield* Effect.promise(() => server.query(api.ssh.publicKey, { sessionToken: claimed.sessionToken }));
  expect(programKey.publicKey).toBe(publicKey);
}));

test("the pages threw no errors", Effect.gen(function* () {
  expect(browser.pageErrors).toEqual([]);
}));
