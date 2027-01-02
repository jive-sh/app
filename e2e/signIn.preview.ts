/// <reference types="bun" />
import { convexSiteUrl, convexUrl, deployment } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Effect, Option, Schema, pipe } from "effect";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { addAuthenticator, inBrowser } from "./support/browser";
import { log } from "./support/log";
import { reasonNobodyCanSignIn } from "./support/previewClient";

/**
 * Signing in on a pull request's live preview, with nothing stood in for: a new account with a software passkey, at the
 * preview's own address and on its own server. The preview's deploy runs this (`e2e/*.preview.ts`, jive-abstract-app-expo) and
 * fails when it does. It is skipped on a preview that talks to production's server, where nobody can sign in.
 */

const { JIVE_PREVIEW_URL } = Schema.decodeUnknownSync(Schema.Struct({ JIVE_PREVIEW_URL: Schema.String }))(process.env);
const PREVIEW = new URL(JIVE_PREVIEW_URL).origin;
const SCREENSHOTS_DIR = resolve(import.meta.dir, "../.e2e/preview");
/** Each step gives up by itself long before, which is what prints the page. */
const TIMEOUT = 5 * 60 * 1000;

const served = await (await fetch(`${PREVIEW}/preview-client.json`)).text();
log("preview-client.json:", served.slice(0, 500));
const maybeReasonToSkip = reasonNobodyCanSignIn(served);
if (Option.isSome(maybeReasonToSkip)) log("Skipping the sign-in test.", maybeReasonToSkip.value);

/** The installed client is the released one: only the build of a preview puts its branch's in its place. */
const PRODUCTION = [convexUrl, convexSiteUrl].map((url) => new URL(url).host);
const isProduction = (url: URL) => PRODUCTION.includes(url.host);

const signInOnPreview = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    inBrowser("launch Chromium", () => chromium.launch({ headless: true })),
    (running) => Effect.promise(() => running.close()),
  );
  const context = yield* inBrowser("open a context", () => browser.newContext({ viewport: { width: 412, height: 915 }, colorScheme: "light" }));
  // Accounts are made over HTTP, so no mistake in a preview can make one on production.
  yield* inBrowser("keep the page from production's server", () => context.route(isProduction, (route) => route.abort()));
  const page = yield* inBrowser("open a page", () => context.newPage());
  const hosts = new Set<string>();
  const pageErrors: Array<string> = [];
  page.on("request", (request) => {
    hosts.add(new URL(request.url()).host);
  });
  page.on("websocket", (socket) => {
    hosts.add(new URL(socket.url()).host);
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      // A blob or data address has no host.
      const spokenTo = [...hosts].filter((host) => host !== "");
      yield* Effect.log("hosts the page spoke to:", spokenTo.sort().join(", "));
      yield* Effect.log("uncaught errors:", pageErrors.length === 0 ? "none" : pageErrors.join(" | "));
    }),
  );
  const authenticator = yield* addAuthenticator(page);

  const printPage = (name: string) =>
    Effect.promise(async () => {
      const shown = await page
        .locator("body")
        .innerText({ timeout: 5_000 })
        .catch((cause: unknown) => `nothing that can be read: ${String(cause)}`);
      log("FAILED:", name);
      log("the page says:", shown.slice(0, 1500));
    });
  /** The pipeline keeps no file of a deploy job, so these are for a run by hand. */
  const screenshot = (name: string) =>
    Effect.ignore(
      inBrowser(`screenshot ${name}`, () => page.screenshot({ path: resolve(SCREENSHOTS_DIR, `${name.replaceAll(" ", "-")}.png`), timeout: 5_000 })),
    );
  const expectNoProduction = Effect.suspend(() => {
    const reached = PRODUCTION.filter((host) => hosts.has(host));
    return reached.length === 0 ? Effect.void : Effect.fail(`the preview spoke to production's server, ${reached.join(" and ")}`);
  });
  const step = Effect.fn(function* (name: string, act: () => Promise<unknown>) {
    yield* pipe(
      inBrowser(name, act),
      Effect.andThen(expectNoProduction),
      Effect.tapError(() => printPage(name)),
      Effect.ensuring(screenshot(name)),
    );
    yield* Effect.log("ok:", name);
  });

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const thisDevice = page.getByRole("group", { name: "This device", exact: true });
  const waitForHome = async () => {
    await page.waitForURL(`${PREVIEW}/`);
    await thisDevice.waitFor();
  };

  yield* step("open the sign-in page", async () => {
    await page.goto(`${PREVIEW}/login`);
    await button("Create an account").waitFor();
  });
  yield* step("create an account", async () => {
    await button("Create an account").click();
    await waitForHome();
  });
  const { credentials } = yield* inBrowser("read the passkeys made", () =>
    authenticator.devtools.send("WebAuthn.getCredentials", { authenticatorId: authenticator.id }),
  );
  const madeFor = credentials.flatMap((credential) => Option.toArray(Option.fromUndefinedOr(credential.rpId)));
  yield* Effect.log("passkeys made:", credentials.length, "for", madeFor.join());
  expect(credentials).toHaveLength(1);
  yield* step("stay signed in after a reload", async () => {
    await page.reload();
    await waitForHome();
  });
  yield* step("see the passkey in Keychain", async () => {
    await tab("Keychain").click();
    await page.getByRole("group", { name: /^Passkey / }).waitFor();
  });
  yield* step("log out", async () => {
    await tab("Sessions").click();
    await thisDevice.getByRole("button", { name: "Log out", exact: true }).click();
    await button("Sign in").waitFor();
  });
  yield* step("sign in again with the same passkey", async () => {
    await button("Sign in").click();
    await waitForHome();
  });
  yield* step("open Organizations", async () => {
    await tab("Organizations").click();
    await page.getByRole("group", { name: "New organization", exact: true }).waitFor();
  });
  expect(pageErrors).toEqual([]);
});

test.skipIf(Option.isSome(maybeReasonToSkip))(
  "a person creates an account on the preview, logs out and signs in again, without production's server",
  async () => {
    expect(deployment.environment, "package.json names a preview of @jive-sh/server-client, so this can't tell production's server").not.toBe("Preview");
    await Effect.runPromise(Effect.scoped(signInOnPreview));
  },
  TIMEOUT,
);
