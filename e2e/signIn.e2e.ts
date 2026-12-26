/// <reference types="bun" />
import { BunServices } from "@effect/platform-bun";
import { api, convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { afterAll, beforeAll, expect, test as buntest } from "bun:test";
import { ConvexHttpClient } from "convex/browser";
import { Effect, Exit, Scope } from "effect";
import { resolve } from "node:path";
import { inBrowser, openWebsiteInBrowser, type WebsiteInBrowser } from "./support/browser";
import { isOrganizationRefused } from "../src/problem";
import { FAKE_TEAM, addPasskeyRow, fakeProjects, grantPlatformAdmin, publishOrganizationSample, seedOrganization, seedOrganizationWithServer, startLocalServer } from "./support/localServer";
import { MACHINE_IP_ADDRESS, claimSignatureOf, createMachineKey, openMachineSignInRequest, type MachineKey, type MachineSignInRequest } from "./support/machine";
import { publishUsage } from "./support/usage";
import { serveWebsite } from "./support/website";

/**
 * jive.sh end to end, before any deploy: the exported website in a real browser with a software passkey, against
 * `@jive-sh/server` on a local backend. Creating an account on the login page lands on the home page, which shows
 * the key `ssh:publicKey` returns; a program's sign-in request approved on the login page also ends on the home page,
 * and the program's claim gets a session for the same account. A request from a machine, opened as `jive-daemon` opens
 * it, shows the programs, the machine, its trust and its address, and approving it with and without "Trust this
 * machine" sets the trust the next request shows.
 */

const SETUP_TIMEOUT = 10 * 60 * 1000;
const STEP_TIMEOUT = 60 * 1000;
const SESSION_TOKEN_KEY = "jive.session.token";
const SCREENSHOTS_DIR = resolve(import.meta.dir, "../.e2e/screenshots");

let scope: Scope.Closeable;
let website: { readonly origin: string; readonly domain: string };
let browser: WebsiteInBrowser;
let server: ConvexHttpClient;
let siteUrl: string;

const run = <A>(effect: Effect.Effect<A, unknown, BunServices.BunServices | Scope.Scope>) =>
  Effect.runPromise(Effect.provide(Scope.provide(effect, scope), BunServices.layer));

function test(name: string, body: Effect.Effect<void, unknown, BunServices.BunServices | Scope.Scope>, timeout = STEP_TIMEOUT) {
  buntest(name, async () => { await run(body); }, timeout);
}

beforeAll(async () => {
  scope = await Effect.runPromise(Scope.make());
  await run(Effect.gen(function* () {
    website = yield* serveWebsite();
    const local = yield* startLocalServer({ websiteDomain: website.domain });
    server = new ConvexHttpClient(local.url);
    siteUrl = local.siteUrl;
    browser = yield* openWebsiteInBrowser({ origin: website.origin, productionServerUrl: convexUrl, localServerUrl: local.url, productionSiteUrl: convexSiteUrl, localSiteUrl: local.siteUrl });
  }));
}, SETUP_TIMEOUT);

afterAll(async () => {
  if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void));
});

const shownPublicKey = () => inBrowser("read the shown key", () => browser.page.getByLabel("SSH public key").textContent());
const sessionToken = () => inBrowser("read the session token", () =>
  browser.page.evaluate((key) => sessionStorage.getItem(key), SESSION_TOKEN_KEY));

/** The home page, signed in: at `/`, on Sessions, with the account's handle in this device's row. */
const expectHomeSignedIn = Effect.fn(function* () {
  yield* inBrowser("land on the home page", () => browser.page.waitForURL(`${website.origin}/`));
  yield* inBrowser("show who is signed in", () => browser.page.getByRole("group", { name: "This device", exact: true }).waitFor());
  expect(yield* inBrowser("read the Sessions tab", () => browser.page.getByRole("tab", { name: "Sessions", exact: true }).getAttribute("aria-selected"))).toBe("true");
});

/** Account, Keychain, reached by its tab, once it shows the key. */
const openKeychain = Effect.fn(function* () {
  yield* inBrowser("open Keychain", () => browser.page.getByRole("tab", { name: "Keychain", exact: true }).click());
  yield* inBrowser("be at Keychain's address", () => browser.page.waitForURL(`${website.origin}/keychain`));
  yield* inBrowser("show the key", () => browser.page.getByLabel("SSH public key").waitFor());
});

/** A request's login page, once it shows the request (its Sign in button). */
const requestPageUrl = (request: { readonly requestId: string; readonly loginUrl: string }, direct: boolean) => {
  if (!direct) return `${website.origin}/login?request=${encodeURIComponent(request.requestId)}`;
  const login = new URL(request.loginUrl);
  expect(login.searchParams.get("request")).toBe(request.requestId);
  expect(login.searchParams.get("approval")).toBeTruthy();
  return website.origin + login.pathname + login.search;
};
const openRequestPage = Effect.fn(function* (request: { readonly requestId: string; readonly loginUrl: string }, direct = true) {
  yield* inBrowser("open the request's login page", () => browser.page.goto(requestPageUrl(request, direct)));
  yield* inBrowser("show the request", () => browser.page.getByRole("button", { name: "Approve", exact: true }).waitFor());
});

/** Nothing is drawn over the tabs or the version line, and nothing above the top of the page, where no scrolling reaches; on a small phone's screen too. */
const expectNothingOverlaps = Effect.fn(function* (where: string) {
  for (const viewport of [{ width: 360, height: 560 }, { width: 1280, height: 720 }]) {
    yield* inBrowser("resize", () => browser.page.setViewportSize(viewport));
    const overlaps = yield* inBrowser("measure the page", () => browser.page.evaluate(() => {
      const shown = [...document.querySelectorAll("button, input, img, span, h1, p")].filter((element) => element.getBoundingClientRect().height > 0 && (element.children.length === 0 || element.tagName === "BUTTON"));
      const bars = [...document.querySelectorAll("[role=tab], [aria-label='Version']")];
      const scrollers = [...document.querySelectorAll("div")].filter((element) => getComputedStyle(element).overflowY === "auto" || getComputedStyle(element).overflowY === "scroll");
      const scrollerOf = (element: Element) => scrollers.filter((scroller) => scroller.contains(element)).at(-1);
      /** Where what scrolls with an element starts: the top of its scroller, or of the window for the tabs, which don't scroll. */
      const topOf = (element: Element) => { const scroller = scrollerOf(element); return scroller === undefined ? 0 : scroller.getBoundingClientRect().top - scroller.scrollTop; };
      const name = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? element.tagName).slice(0, 40);
      return shown.flatMap((element) => {
        const box = element.getBoundingClientRect();
        const clip = scrollerOf(element)?.getBoundingClientRect();
        const bottom = clip === undefined ? box.bottom : Math.min(box.bottom, clip.bottom);
        const over = bars.filter((bar) => !bar.contains(element) && !element.contains(bar)).filter((bar) => { const b = bar.getBoundingClientRect(); return box.top < b.bottom - 1 && bottom > b.top + 1 && box.left < b.right - 1 && box.right > b.left + 1; });
        return [...over.map((bar) => `${name(element)} over ${name(bar)}`), ...(box.top < topOf(element) - 1 ? [`${name(element)} above the page`] : [])];
      });
    }));
    expect({ where, viewport, overlaps }).toEqual({ where, viewport, overlaps: [] });
  }
});

/** Saves the page as it looks now to `.e2e/screenshots/<name>.png`, the evidence of what a person sees. */
const screenshot = (name: string) => inBrowser(`screenshot ${name}`, () => browser.page.screenshot({ path: resolve(SCREENSHOTS_DIR, `${name}.png`), fullPage: true }));

let publicKey: string;

test("creating an account on the login page lands on the home page, which shows the account's SSH key", Effect.gen(function* () {
  yield* inBrowser("open the login page", () => browser.page.goto(`${website.origin}/login`));
  yield* inBrowser("offer Create an account", () => browser.page.getByRole("button", { name: "Create an account" }).waitFor());
  expect(yield* inBrowser("count the tabs signed out", () => browser.page.getByRole("tab").count())).toBe(0);
  yield* inBrowser("create an account", () => browser.page.getByRole("button", { name: "Create an account" }).click());
  yield* expectHomeSignedIn();

  const token = yield* sessionToken();
  expect(token).toStartWith("jive_");
  const account = yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: token! }));

  const fromServer = yield* Effect.promise(() => server.query(api.ssh.publicKey, { sessionToken: token! }));
  publicKey = fromServer.publicKey;
  expect(publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=* jive\.sh$/);
  yield* openKeychain();
  expect(yield* shownPublicKey()).toBe(publicKey);

  // The app deletes an organization's saved copies on these two answers, which it can only tell by their words.
  const isRefusedFor = (sessionToken: string) => Effect.promise(() =>
    server.action(api.organizations.accessToken, { sessionToken, organization: "not-a-member" }).then(() => false, isOrganizationRefused));
  expect(yield* isRefusedFor(token!)).toBe(true);
  expect(yield* isRefusedFor("jive_no_such_session")).toBe(true);
}));

test("Copy puts the whole key line on the clipboard", Effect.gen(function* () {
  yield* inBrowser("copy the key", () => browser.page.getByRole("button", { name: "Copy" }).click());
  yield* inBrowser("confirm the copy", () => browser.page.getByRole("button", { name: "Copied" }).waitFor());
  const copied = yield* inBrowser("read the clipboard", () => browser.page.evaluate(() => navigator.clipboard.readText()));
  expect(copied).toBe(publicKey);
}));

test("approving a program's sign-in request on the login page ends on the home page, and the program gets the account's session", Effect.gen(function* () {
  const request = yield* Effect.promise(() => server.action(api.signInRequests.open, {}));
  yield* openRequestPage(request);
  // A request opened without a machine (the Jive app, jive 0.12 or older) names none, so there is nothing to trust.
  expect(yield* inBrowser("read the time", () => detailRow("time").textContent())).toMatch(/^time[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M$/);
  for (const label of ["jive version", "device", "trust", "asked by"]) expect(yield* inBrowser(`read ${label}`, () => detailRow(label).textContent())).toBe(`${label}unknown`);
  expect(yield* inBrowser("count trust boxes", () => browser.page.getByRole("checkbox").count())).toBe(0);
  yield* inBrowser("sign in", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  yield* openKeychain();
  expect(yield* shownPublicKey()).toBe(publicKey);

  const claimed = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: request.requestId, claimSecret: request.claimSecret }));
  expect(claimed.status).toBe("approved");
  if (claimed.status !== "approved") return;
  const programKey = yield* Effect.promise(() => server.query(api.ssh.publicKey, { sessionToken: claimed.sessionToken }));
  expect(programKey.publicKey).toBe(publicKey);
}));

const MACHINE_OS_NAME = "E2E MacBook Pro";
const PROGRAMS = ["launchd", "agenticloud-connect", "jive"];
let machineKey: MachineKey;

/** Opens a request from the test's machine for the browser's account, as `jive-daemon` would for `PROGRAMS`. */
const openMachineRequest = Effect.fn(function* (previousSessionToken?: string) {
  const token = previousSessionToken ?? (yield* sessionToken());
  return yield* openMachineSignInRequest({ siteUrl, key: machineKey, osName: MACHINE_OS_NAME, previousSessionToken: token!, executableNames: PROGRAMS });
});

/** The program's claim, signed with the machine's key, gets a session for the browser's account. */
const expectMachineClaimsSession = Effect.fn(function* (request: MachineSignInRequest) {
  const signature = yield* claimSignatureOf({ key: machineKey, requestId: request.requestId });
  const claimed = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: request.requestId, claimSecret: request.claimSecret, signature }));
  expect(claimed.status).toBe("approved");
  if (claimed.status !== "approved") throw new Error(claimed.status);
  expect((yield* Effect.promise(() => server.query(api.ssh.publicKey, { sessionToken: claimed.sessionToken }))).publicKey).toBe(publicKey);
  return claimed.sessionToken;
});

const detailRow = (label: string) => browser.page.getByRole("group", { name: label, exact: true });
const trustBox = () => browser.page.getByRole("checkbox", { name: "Trust this machine" });
const machineNameField = () => browser.page.getByLabel("Nickname", { exact: true });

test("a machine's request shows the programs, the machine, its trust and its address; approving it unticked leaves the machine untrusted", Effect.gen(function* () {
  machineKey = yield* createMachineKey();
  const request = yield* openMachineRequest();
  yield* openRequestPage(request);

  expect(yield* inBrowser("read Asked by", () => detailRow("asked by").textContent())).toBe("asked bylaunchd › agenticloud-connect › jive");
  const keyName = (yield* Effect.promise(() => server.query(api.signInRequests.describe, { requestId: request.requestId })))?.machine?.keyName;
  expect(keyName).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
  expect(yield* inBrowser("read Device", () => detailRow("device").textContent())).toBe(`device${MACHINE_OS_NAME} · key ${keyName}`);
  expect(yield* inBrowser("read jive version", () => detailRow("jive version").textContent())).toBe("jive versionunknown");
  expect(yield* inBrowser("read the title", () => browser.page.getByText("Approve Sign-In?", { exact: true }).count())).toBe(1);
  expect(yield* inBrowser("read Trust", () => detailRow("trust").textContent())).toBe("trust⚠ Not trusted");
  expect(yield* inBrowser("read Location", () => detailRow("location (unverified)").textContent())).toBe("location (unverified)Toronto, Ontario, CA");
  expect(yield* inBrowser("read IP address", () => detailRow("IP address (unverified)").textContent())).toBe(`IP address (unverified)${MACHINE_IP_ADDRESS}`);
  expect(yield* inBrowser("read the trust box", () => trustBox().isChecked())).toBe(false);
  expect(yield* inBrowser("read the machine name", () => machineNameField().inputValue())).toBe(MACHINE_OS_NAME);
  yield* expectNothingOverlaps("a machine's request");
  yield* screenshot("machine-request-untrusted");

  yield* inBrowser("sign in", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  yield* expectMachineClaimsSession(request);

  const next = yield* openMachineRequest();
  expect((yield* Effect.promise(() => server.query(api.signInRequests.describe, { requestId: next.requestId })))?.machine)
    .toMatchObject({ name: MACHINE_OS_NAME, osName: MACHINE_OS_NAME, trusted: false, keyStorage: "file" });
}));

test("ticking Trust this machine with a new name trusts the machine under that name; its next request shows it trusted, with no box", Effect.gen(function* () {
  const request = yield* openMachineRequest();
  yield* openRequestPage(request);
  yield* inBrowser("tick Trust this machine", () => trustBox().click());
  expect(yield* inBrowser("read the trust box", () => trustBox().isChecked())).toBe(true);
  yield* inBrowser("name the machine", () => machineNameField().fill("E2E work laptop"));
  yield* screenshot("machine-request-trust-ticked");
  yield* inBrowser("sign in", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  yield* expectMachineClaimsSession(request);

  const next = yield* openMachineRequest();
  expect((yield* Effect.promise(() => server.query(api.signInRequests.describe, { requestId: next.requestId })))?.machine)
    .toMatchObject({ name: "E2E work laptop", osName: MACHINE_OS_NAME, trusted: true, keyStorage: "file" });
  yield* openRequestPage(next);
  expect(yield* inBrowser("read Device", () => detailRow("device").textContent())).toMatch(/^deviceE2E work laptop · key [a-z]+-[a-z]+-[a-z]+$/);
  expect(yield* inBrowser("read Trust", () => detailRow("trust").textContent())).toBe("trust✓ Trusted");
  expect(yield* inBrowser("count trust boxes", () => browser.page.getByRole("checkbox").count())).toBe(0);
  expect(yield* inBrowser("count name fields", () => machineNameField().count())).toBe(0);
  yield* screenshot("machine-request-trusted");
}));

test("a request from jive 0.12 or older, which names no machine, is shown as an unknown machine with no trust box", Effect.gen(function* () {
  const token = yield* sessionToken();
  const request = yield* Effect.promise(() => server.action(api.signInRequests.open, { previousSessionToken: token! }));
  yield* openRequestPage(request);
  expect(yield* inBrowser("read Device", () => detailRow("device").textContent())).toBe("device⚠ unknown");
  expect(yield* inBrowser("read Trust", () => detailRow("trust").textContent())).toBe("trust⚠ Not trusted");
  expect(yield* inBrowser("read jive version", () => detailRow("jive version").textContent())).toBe("jive version0.12 or older");
  expect(yield* inBrowser("count trust boxes", () => browser.page.getByRole("checkbox").count())).toBe(0);
  yield* screenshot("old-jive-request");
}));

const machineCard = (name: string) => browser.page.getByRole("group", { name: `Device ${name}`, exact: true });

/** Opens the home page and waits for its Machines section to list the machine named `name`. */
const openHomeWithMachine = Effect.fn(function* (name: string) {
  yield* inBrowser("open the home page", () => browser.page.goto(`${website.origin}/`));
  yield* expectHomeSignedIn();
  yield* inBrowser(`list ${name}`, () => machineCard(name).waitFor());
});

test("the home page lists the machine with its key name, trust, place and last sign-in; untrust, trust under a nickname and rename change it", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E work laptop");
  const token = yield* sessionToken();
  const { devices } = yield* Effect.promise(() => server.query(api.linkedDevices.list, { sessionToken: token! }));
  const listed = devices.find(({ name }) => name === "E2E work laptop");
  yield* inBrowser("read Trust", () => machineCard("E2E work laptop").getByText("✓ Trusted", { exact: true }).waitFor());
  yield* inBrowser("read its key", () => machineCard("E2E work laptop").getByText(new RegExp(` · key ${listed!.keyName}$`)).waitFor());
  yield* inBrowser("read whether it is in use", () => machineCard("E2E work laptop").getByText(/^(● Online now|○ Last seen (just now|\d+ minutes? ago))$/).waitFor());
  yield* inBrowser("open its history", () => browser.page.getByRole("button", { name: "History of E2E work laptop" }).click());
  const history = machineCard("E2E work laptop").getByRole("list", { name: "Login history" });
  yield* inBrowser("read an approval", () => history.getByText(/^✓ Approved/).first().waitFor());
  yield* inBrowser("read when, what asked and where from", () => history.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M · launchd › agenticloud-connect › jive · Toronto, Ontario, CA$/).first().waitFor());
  yield* screenshot("home-machine-history");
  yield* inBrowser("hide its history", () => browser.page.getByRole("button", { name: "Hide history of E2E work laptop" }).click());
  expect(yield* inBrowser("count histories", () => history.count())).toBe(0);
  yield* expectNothingOverlaps("the signed-in account page");
  yield* screenshot("home-machine-trusted");

  yield* inBrowser("untrust it", () => browser.page.getByRole("button", { name: "Untrust E2E work laptop" }).click());
  yield* inBrowser("show it untrusted", () => machineCard("E2E work laptop").getByText("⚠ Not trusted").waitFor());

  yield* inBrowser("start trusting it", () => browser.page.getByRole("button", { name: "Trust E2E work laptop" }).click());
  // The field starts as the name the account knows the machine by, which untrusting it kept.
  expect(yield* inBrowser("read the nickname", () => browser.page.getByLabel("Name for E2E work laptop").inputValue())).toBe("E2E work laptop");
  yield* inBrowser("name it", () => browser.page.getByLabel("Name for E2E work laptop").fill("E2E desk"));
  yield* inBrowser("trust it", () => browser.page.getByRole("button", { name: "Trust", exact: true }).click());
  yield* inBrowser("show it trusted", () => machineCard("E2E desk").getByText("✓ Trusted").waitFor());

  yield* inBrowser("start renaming it", () => browser.page.getByRole("button", { name: "Rename E2E desk" }).click());
  yield* inBrowser("rename it", () => browser.page.getByLabel("Name for E2E desk").fill("E2E studio"));
  yield* inBrowser("save", () => browser.page.getByRole("button", { name: "Save", exact: true }).click());
  yield* inBrowser("show the new name", () => machineCard("E2E studio").getByText("✓ Trusted").waitFor());

  // The next request from the machine shows what the home page set.
  const next = yield* openMachineRequest();
  expect((yield* Effect.promise(() => server.query(api.signInRequests.describe, { requestId: next.requestId })))?.machine)
    .toMatchObject({ name: "E2E studio", trusted: true });
}));

test("this browser checks in, names itself, and can be renamed; its secret stays through signing out and in", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E studio");
  const here = browser.page.getByRole("group", { name: "This device", exact: true });
  yield* inBrowser("read its own name", () => here.getByText("Chrome on Linux", { exact: true }).waitFor());
  yield* inBrowser("read that it is in use", () => here.getByText("● Online now", { exact: true }).waitFor());
  const secret = () => inBrowser("read the device secret", () => browser.page.evaluate(() => localStorage.getItem("jive.device.secret")));
  const before = yield* secret();
  expect(before).toMatch(/^[A-Za-z0-9_-]{43}$/);
  yield* inBrowser("start renaming it", () => here.getByRole("button", { name: "Rename Chrome on Linux" }).click());
  yield* inBrowser("rename it", () => here.getByLabel("Name for Chrome on Linux").fill("E2E browser"));
  yield* inBrowser("save", () => here.getByRole("button", { name: "Save", exact: true }).click());
  yield* inBrowser("show its new name", () => here.getByText("E2E browser", { exact: true }).waitFor());
  yield* inBrowser("sign out", () => here.getByRole("button", { name: "Log out", exact: true }).click());
  yield* inBrowser("offer Sign in", () => browser.page.getByRole("button", { name: "Sign in", exact: true }).waitFor());
  expect(yield* inBrowser("count the tabs signed out", () => browser.page.getByRole("tab").count())).toBe(0);
  yield* inBrowser("sign in again", () => browser.page.getByRole("button", { name: "Sign in", exact: true }).click());
  yield* expectHomeSignedIn();
  yield* inBrowser("be the same device", () => here.getByText("E2E browser", { exact: true }).waitFor());
  expect(yield* secret()).toBe(before);
  const { devices } = yield* Effect.promise(async () => server.query(api.linkedDevices.list, { sessionToken: (await browser.page.evaluate((key) => sessionStorage.getItem(key), SESSION_TOKEN_KEY))! }));
  expect(devices.filter(({ name }) => name === "E2E browser").length).toBe(1);
  expect(devices[0]).toMatchObject({ name: "E2E browser", kind: "browser", thisDevice: true, signedIn: true });
}));

test("a sign-out the server doesn't hear of keeps the session, says so, and works when tried again", Effect.gen(function* () {
  const here = browser.page.getByRole("group", { name: "This device", exact: true });
  const before = yield* sessionToken();
  yield* inBrowser("cut the server off", () => browser.page.route("**/api/mutation", (route) => route.abort()));
  yield* inBrowser("try to sign out", () => here.getByRole("button", { name: "Log out", exact: true }).click());
  yield* inBrowser("say it failed", () => browser.page.getByText(/^Log out: /).waitFor());
  yield* inBrowser("stay signed in", () => here.waitFor());
  expect(yield* sessionToken()).toBe(before);
  yield* inBrowser("bring the server back", () => browser.page.unroute("**/api/mutation"));
  yield* openHomeWithMachine("E2E studio");
}));

test("Keychain lists the account's passkeys, renames one, and refuses a second on this device", Effect.gen(function* () {
  yield* openKeychain();
  const passkey = (name: string) => browser.page.getByRole("group", { name: `Passkey ${name}`, exact: true });
  yield* inBrowser("read when it was added and used", () => passkey("Passkey").getByText(/^Added [A-Z][a-z]{2} \d{1,2} · Used today · This device$/).waitFor());
  yield* inBrowser("start renaming it", () => browser.page.getByRole("button", { name: "Rename Passkey" }).click());
  yield* inBrowser("rename it", () => browser.page.getByLabel("Name for Passkey").fill("E2E authenticator"));
  yield* inBrowser("save", () => browser.page.getByRole("button", { name: "Save", exact: true }).click());
  yield* inBrowser("show its new name", () => passkey("E2E authenticator").waitFor());
  yield* screenshot("keychain");
  yield* inBrowser("add a passkey", () => browser.page.getByRole("button", { name: "Add a passkey" }).click());
  yield* inBrowser("say this device has one", () => browser.page.getByText("Already on this device", { exact: true }).waitFor());
  expect(yield* inBrowser("count the passkeys", () => browser.page.getByRole("group", { name: /^Passkey / }).count())).toBe(1);
}));

test("Profile: the username changes to what the server stores, and its refusals are labels", Effect.gen(function* () {
  yield* inBrowser("open Profile", () => browser.page.goto(`${website.origin}/profile`));
  const shown = () => inBrowser("read the username", () => browser.page.getByLabel("Username", { exact: true }).textContent());
  yield* inBrowser("show the username", () => browser.page.getByLabel("Username", { exact: true }).waitFor());
  const before = yield* shown();
  yield* inBrowser("change it", () => browser.page.getByRole("button", { name: "Change username" }).click());
  yield* inBrowser("type a bad one", () => browser.page.getByLabel("New username").fill("-x"));
  yield* inBrowser("save", () => browser.page.getByRole("button", { name: "Save", exact: true }).click());
  yield* inBrowser("show the refusal", () => browser.page.getByText("3–32 letters, digits, hyphens", { exact: true }).waitFor());
  const name = `E2E-Name-${crypto.randomUUID().slice(0, 6)}`;
  yield* inBrowser("type a good one", () => browser.page.getByLabel("New username").fill(name));
  yield* inBrowser("save it", () => browser.page.getByRole("button", { name: "Save", exact: true }).click());
  yield* inBrowser("show it as stored", () => browser.page.getByLabel("Username", { exact: true }).filter({ hasText: name.toLowerCase() }).waitFor());
  yield* screenshot("profile-username-saved");
  yield* inBrowser("reload", () => browser.page.reload());
  yield* inBrowser("show it again", () => browser.page.getByLabel("Username", { exact: true }).filter({ hasText: name.toLowerCase() }).waitFor());
  expect(yield* shown()).not.toBe(before);
  yield* expectAddress("/profile");
}));

test("only a session admin can log out another device, and its row stays listed", Effect.gen(function* () {
  const request = yield* openMachineRequest();
  yield* openRequestPage(request);
  yield* inBrowser("sign in", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  const signature = yield* claimSignatureOf({ key: machineKey, requestId: request.requestId });
  const claimed = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: request.requestId, claimSecret: request.claimSecret, signature }));
  if (claimed.status !== "approved") throw new Error(claimed.status);
  yield* openHomeWithMachine("E2E studio");
  const adminSwitch = browser.page.getByRole("switch", { name: "Session admin", exact: true });
  yield* inBrowser("check that the machine has a session", () => machineCard("E2E studio").getByText(/^Started /).waitFor());
  expect(yield* inBrowser("hide Log out for a plain device", () => browser.page.getByRole("button", { name: "Log out E2E studio" }).count())).toBe(0);
  expect(yield* inBrowser("hide Forget for a plain device", () => browser.page.getByRole("button", { name: "Forget E2E studio" }).count())).toBe(0);
  yield* screenshot("sessions-real-plain");
  yield* inBrowser("turn on Session admin with the browser passkey", () => adminSwitch.click());
  yield* inBrowser("wait for the server to grant Session admin", () => browser.page.getByRole("switch", { name: "Session admin", checked: true }).waitFor());
  yield* screenshot("sessions-real-admin");
  yield* inBrowser("log it out", () => browser.page.getByRole("button", { name: "Log out E2E studio" }).click());
  yield* inBrowser("clear its start time", () => machineCard("E2E studio").getByText(/^Started /).waitFor({ state: "detached" }));
  expect(yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: claimed.sessionToken }))).toBe(null);
  yield* inBrowser("keep its row", () => machineCard("E2E studio").waitFor());
  yield* inBrowser("keep this one signed in", () => browser.page.getByRole("group", { name: "This device", exact: true }).waitFor());
}));

let machineSession: string;

test("a session admin approves an in-app request without replacing its own session", Effect.gen(function* () {
  const first = yield* openMachineRequest();
  yield* openRequestPage(first);
  yield* inBrowser("open a current session for the machine", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  const previousMachineSession = yield* expectMachineClaimsSession(first);
  const before = yield* sessionToken();
  const request = yield* openMachineRequest(previousMachineSession);
  yield* openRequestPage(request, false);
  yield* inBrowser("approve with the session admin's passkey", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* expectHomeSignedIn();
  expect(yield* sessionToken()).toBe(before);
  machineSession = yield* expectMachineClaimsSession(request);
}));

test("Refuse ends a request: the program can't claim it, and nobody can approve it", Effect.gen(function* () {
  const request = yield* openMachineRequest(machineSession);
  yield* openRequestPage(request, false);
  yield* inBrowser("refuse it", () => browser.page.getByRole("button", { name: "Refuse", exact: true }).click());
  yield* inBrowser("say so", () => browser.page.getByText("✕ Refused", { exact: true }).waitFor());
  const signature = yield* claimSignatureOf({ key: machineKey, requestId: request.requestId });
  const claimed = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: request.requestId, claimSecret: request.claimSecret, signature }));
  expect(claimed.status).not.toBe("approved");
  yield* screenshot("request-refused");
}));

test("Keychain removes a passkey once another says yes, and offers no Remove for the last", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E studio");
  yield* openKeychain();
  expect(yield* inBrowser("count Remove with one passkey", () => browser.page.getByRole("button", { name: /^Remove / }).count())).toBe(0);
  const token = yield* sessionToken();
  const account = yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: token! }));
  yield* addPasskeyRow({ username: account!.username });
  yield* inBrowser("reload", () => browser.page.reload());
  const old = browser.page.getByRole("group", { name: "Passkey Old phone", exact: true });
  yield* inBrowser("list the second", () => old.waitFor());
  yield* inBrowser("ask to remove it", () => browser.page.getByRole("button", { name: "Remove Old phone", exact: true }).click());
  yield* inBrowser("cancel", () => old.getByRole("button", { name: "Cancel", exact: true }).click());
  yield* inBrowser("ask again", () => browser.page.getByRole("button", { name: "Remove Old phone", exact: true }).click());
  yield* inBrowser("remove it", () => browser.page.getByRole("button", { name: "Remove Old phone for good", exact: true }).click());
  yield* inBrowser("it is gone", () => old.waitFor({ state: "detached" }));
  expect(yield* inBrowser("count the passkeys", () => browser.page.getByRole("group", { name: /^Passkey / }).count())).toBe(1);
  expect(yield* inBrowser("count Remove again", () => browser.page.getByRole("button", { name: /^Remove / }).count())).toBe(0);
}));

const ORGANIZATION = { organizationName: "e2e-organization", repository: { repositoryId: "920001", repositoryOwnerId: "920000", owner: "e2e-owner", name: "e2e-repository" } };

// Unique per run: the local backend keeps the organizations earlier runs made, and a name can be taken only once.
const RUN = crypto.randomUUID().slice(0, 8);
const MANAGED = `e2e-managed-${RUN}`;
const SELF_HOSTED = `e2e-self-hosted-${RUN}`;
const CREATED = `e2e-created-${RUN}`;

const tab = (name: string) =>browser.page.getByRole("tab", { name, exact: true });
/** The one tab under Organizations. */
const selector = () => browser.page.getByRole("tablist", { name: "Organization", exact: true }).getByRole("tab");
const organizationCard = (name: string) => browser.page.getByRole("group", { name: `Organization ${name}`, exact: true });
const connectorUnavailable = (name: string) => organizationCard(name).getByText("Connectors unavailable", { exact: true });
const hosting = (name: string) => organizationCard(name).getByRole("group", { name: "Hosting", exact: true });
const thisMonth = (name: string) => organizationCard(name).getByRole("group", { name: "This month", exact: true });
const expectAddress = (path: string) => inBrowser(`be at ${path}`, () => browser.page.waitForURL(`${website.origin}${path}`));

const currentUsername = Effect.fn(function* () {
  const token = yield* sessionToken();
  const account = yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: token! }));
  return account!.username;
});

test("the selector under Organizations drops the organizations on Jive; choosing one opens its connector groups at its own address", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E studio");
  yield* seedOrganization({ ...ORGANIZATION, username: yield* currentUsername() });
  expect(yield* inBrowser("read the Account tab", () => tab("Account").getAttribute("aria-selected"))).toBe("true");
  yield* inBrowser("open Organizations", () => tab("Organizations").click());
  yield* expectAddress("/organizations");
  expect(yield* inBrowser("read the Organizations tab", () => tab("Organizations").getAttribute("aria-selected"))).toBe("true");
  expect(yield* inBrowser("show the site name only in the header", () => browser.page.getByText("Jive", { exact: true }).count())).toBe(1);
  expect(yield* inBrowser("show no redundant Organization title", () => browser.page.getByText("Organization", { exact: true }).count())).toBe(0);
  yield* inBrowser("drop the list of organizations", () => selector().click());
  yield* inBrowser("choose the organization", () => browser.page.getByRole("button", { name: "e2e-organization", exact: true }).click());
  yield* expectAddress("/organizations?name=e2e-organization");
  yield* inBrowser("show Connectors for an organization without a server", () => connectorUnavailable("e2e-organization").waitFor());
  expect(yield* inBrowser("read the selector", () => tab("e2e-organization").textContent())).toBe("e2e-organization ▾");
  yield* inBrowser("drop the list", () => tab("e2e-organization").click());
  expect(yield* inBrowser("read the open selector", () => tab("e2e-organization").textContent())).toBe("e2e-organization ▴");
  const options = browser.page.getByRole("list", { name: "Organizations", exact: true });
  const entries = yield* inBrowser("read the list", () => options.getByRole("button").allTextContents());
  const selected = options.getByRole("button", { name: "e2e-organization", exact: true });
  expect(yield* inBrowser("the current organization is selected", () => selected.getAttribute("aria-pressed"))).toBe("true");
  expect(entries.at(-1)).toBe("+ New");
  yield* inBrowser("close the list", () => tab("e2e-organization").click());
  yield* inBrowser("show its tabs again", () => tab("Billing").waitFor());
  yield* inBrowser("go back to Account", () => tab("Account").click());
  yield* expectAddress("/");
  yield* inBrowser("show the account again", () => machineCard("E2E studio").waitFor());
}));

test("Organization Billing and Workflows update open pages as new managed server samples arrive", Effect.gen(function* () {
  yield* seedOrganizationWithServer({ username: yield* currentUsername(), name: MANAGED, convexServer: { hosting: "managed", url: "https://e2e-managed-123.convex.cloud", team: 4242 } });
  yield* seedOrganizationWithServer({ username: yield* currentUsername(), name: SELF_HOSTED, convexServer: { hosting: "selfHosted", url: "http://127.0.0.1:3299" } });
  yield* publishOrganizationSample({ name: MANAGED, sample: { kind: "billing", value: { status: "unavailable" } } });
  yield* inBrowser("open the managed organization's billing", () => browser.page.goto(`${website.origin}/organizations?name=${MANAGED}&tab=billing`));
  yield* inBrowser("wait for Billing to load", () => hosting(MANAGED).waitFor());
  expect(yield* inBrowser("read its hosting", () => hosting(MANAGED).textContent())).toBe("HostingManaged");
  yield* inBrowser("show usage as unknown before a measured sample arrives", () => organizationCard(MANAGED).getByText("unknown", { exact: true }).waitFor());
  yield* publishUsage({ name: MANAGED, usage: { status: "measured", seedStatus: "partial", metrics: [
    { metric: "actionComputeConvexGbHours", unit: "GB-hours", currentMonth: 0.4 }, { metric: "databaseIoGb", unit: "GB", currentMonth: 12.5 }, { metric: "functionCalls", unit: "calls", currentMonth: 1234567 }, { metric: "dataEgressGb", unit: "GB", currentMonth: 0 },
  ] } });
  yield* inBrowser("show the next billing sample without reloading", () => thisMonth(MANAGED).getByText("1,234,567", { exact: true }).waitFor());
  expect(yield* inBrowser("read the month", () => thisMonth(MANAGED).textContent())).toContain("Function calls1,234,567");
  expect(yield* inBrowser("list every line in the server's order, the one used none of in its place", () => thisMonth(MANAGED).getByRole("group").allTextContents()))
    .toEqual(["Action compute, Convex0.4 GB-hours", "Database I/O12.5 GB", "Function calls1,234,567", "Data egress0 GB"]);
  yield* screenshot("organization-managed");
  yield* inBrowser("open the dropdown", () => tab(MANAGED).click());
  yield* expectNothingOverlaps("an organization's page with the dropdown open");
  yield* inBrowser("choose the self-hosted organization", () => browser.page.getByRole("button", { name: SELF_HOSTED, exact: true }).click());
  yield* expectAddress(`/organizations?name=${SELF_HOSTED}&tab=billing`);
  yield* inBrowser("wait for Billing to load", () => hosting(SELF_HOSTED).waitFor());
  expect(yield* inBrowser("read the self-hosted hosting", () => organizationCard(SELF_HOSTED).textContent())).toBe("HostingSelf-hosted");
  // The Workflows tab reads the organization's own server, which this local backend doesn't run: workflowPage.e2e.ts covers it.
}));

test("the third level is Connectors and Billing: each has its own address, and + New has neither", Effect.gen(function* () {
  yield* inBrowser("open an old address", () => browser.page.goto(`${website.origin}/organizations?name=${SELF_HOSTED}&tab=resources`));
  expect(yield* inBrowser("read the first tab", () => tab("Connectors").getAttribute("aria-selected"))).toBe("true");
  yield* inBrowser("show the Connectors tab at the legacy address", () => organizationCard(SELF_HOSTED).waitFor());
  yield* inBrowser("open Users", () => tab("Users").click());
  yield* expectAddress(`/organizations?name=${SELF_HOSTED}&tab=users`);
  yield* inBrowser("show the signed-in owner", () => browser.page.getByText("You", { exact: true }).waitFor());
  expect(yield* inBrowser("the last owner cannot be demoted or removed", () => organizationCard(SELF_HOSTED).getByRole("button", { name: /^(Make .* Member|Remove )/ }).count())).toBe(0);
  yield* inBrowser("open Workflows", () => tab("Workflows").click());
  yield* expectAddress(`/organizations?name=${SELF_HOSTED}&tab=workflows`);
  yield* inBrowser("open Connectors again", () => tab("Connectors").click());
  yield* inBrowser("open Billing", () => tab("Billing").click());
  yield* expectAddress(`/organizations?name=${SELF_HOSTED}&tab=billing`);
  yield* inBrowser("go back", () => browser.page.goBack());
  yield* inBrowser("show Connectors again", () => tab("Connectors").waitFor());
  yield* expectAddress(`/organizations?name=${SELF_HOSTED}`);
  yield* inBrowser("open + New", () => browser.page.goto(`${website.origin}/organizations/new`));
  yield* inBrowser("show the form", () => browser.page.getByRole("group", { name: "New organization", exact: true }).waitFor());
  expect(yield* inBrowser("count the third level", () => tab("Billing").count())).toBe(0);
}));

test("a passkey prompt the person closes shows nothing", Effect.gen(function* () {
  const closed = () => inBrowser("close every passkey prompt", () => browser.page.evaluate(() => {
    navigator.credentials.get = () => Promise.reject(new DOMException("The operation either timed out or was not allowed.", "NotAllowedError"));
  }));
  const request = yield* Effect.promise(() => server.action(api.signInRequests.open, {}));
  yield* openRequestPage(request);
  yield* closed();
  yield* inBrowser("wait for the existing admin controls before taking the baseline", () => browser.page.getByRole("button", { name: "Refuse", exact: true }).waitFor());
  const before = yield* inBrowser("read the page", () => browser.page.locator("body").innerText());
  yield* inBrowser("approve, and close the prompt", () => browser.page.getByRole("button", { name: "Approve", exact: true }).click());
  yield* Effect.sleep("1500 millis");
  yield* inBrowser("offer Approve again", () => browser.page.getByRole("button", { name: "Approve", exact: true }).waitFor());
  expect(yield* inBrowser("read the page again", () => browser.page.locator("body").innerText())).toBe(before);
}));

test("+ New refuses a managed organization until billing exists, and creates a self-hosted one for any account", Effect.gen(function* () {
  yield* inBrowser("open Organizations", () => browser.page.goto(`${website.origin}/organizations`));
  yield* inBrowser("drop the list", () => selector().click());
  yield* inBrowser("choose + New", () => browser.page.getByRole("button", { name: "+ New", exact: true }).click());
  yield* expectAddress("/organizations/new");
  const form = browser.page.getByRole("group", { name: "New organization", exact: true });
  yield* inBrowser("name it", () => form.getByLabel("Name", { exact: true }).fill(CREATED));
  expect(yield* inBrowser("read Managed", () => form.getByRole("radio", { name: "Managed", exact: true }).getAttribute("aria-checked"))).toBe("true");
  yield* inBrowser("try to create it managed", () => form.getByRole("button", { name: "Create", exact: true }).click());
  yield* inBrowser("show the refusal", () => form.getByText("Billing coming soon", { exact: true }).waitFor());
  expect(yield* inBrowser("read the name still typed", () => form.getByLabel("Name", { exact: true }).inputValue())).toBe(CREATED);
  yield* inBrowser("choose Self-hosted", () => form.getByRole("radio", { name: "Self-hosted", exact: true }).click());
  yield* inBrowser("give its address", () => form.getByLabel("Server address", { exact: true }).fill("http://127.0.0.1:3298"));
  yield* inBrowser("give its admin key", () => form.getByLabel("Admin key", { exact: true }).fill("e2e-admin-key"));
  expect(yield* inBrowser("read the admin key field's kind", () => form.getByLabel("Admin key", { exact: true }).getAttribute("type"))).toBe("password");
  yield* expectNothingOverlaps("the new-organization form");
  yield* screenshot("new-organization");
  const token = yield* sessionToken();
  yield* inBrowser("create it", () => form.getByRole("button", { name: "Create", exact: true }).click());
  yield* expectAddress(`/organizations?name=${CREATED}`);
  yield* inBrowser("open its billing", () => tab("Billing").click());
  yield* inBrowser("wait for Billing to load", () => hosting(CREATED).waitFor());
  expect(yield* inBrowser("read its server", () => organizationCard(CREATED).textContent())).toBe("HostingSelf-hosted");
  const listed = yield* Effect.promise(() => server.query(api.organizations.list, { sessionToken: token! }));
  expect(listed.find(({ name }) => name === CREATED)?.convexServer).toEqual({ hosting: "selfHosted", url: "http://127.0.0.1:3298" });
}));

/** Every tab's name is drawn whole on a 360-wide phone, whichever tab is open (the open one is bold, so wider). */
const expectTabsFit = Effect.fn(function* (where: string) {
  yield* inBrowser("make the window a small phone's", () => browser.page.setViewportSize({ width: 360, height: 640 }));
  for (const name of ["Sessions", "Keychain", "Preferences"]) {
    yield* inBrowser(`open ${name}`, () => tab(name).click());
    const cut = yield* inBrowser("measure the tabs", () => browser.page.evaluate(() => [...document.querySelectorAll("[role=tab]")].flatMap((element) => {
      const text = element.querySelector("span");
      return text === null || text.scrollWidth > text.clientWidth ? [`${element.getAttribute("aria-label")}: ${text?.scrollWidth} in ${text?.clientWidth}`] : [];
    })));
    expect({ where, open: name, cut }).toEqual({ where, open: name, cut: [] });
  }
});

test("Preferences: Tab style is Flat until Boxed is chosen, changes every strip at once, and survives a reload", Effect.gen(function* () {
  yield* inBrowser("open Preferences", () => browser.page.goto(`${website.origin}/preferences`));
  const radio = (name: string) => browser.page.getByRole("radio", { name, exact: true });
  const looks = () => inBrowser("read how the tabs look", () => browser.page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((element) => {
    const style = getComputedStyle(element);
    const text = getComputedStyle(element.querySelector("span") ?? element);
    return { name: element.getAttribute("aria-label"), selected: element.getAttribute("aria-selected") === "true", bar: style.borderBottomWidth, round: style.borderTopLeftRadius, background: style.backgroundColor, weight: text.fontWeight };
  })));
  yield* inBrowser("show the choice", () => radio("Flat").waitFor());
  expect(yield* inBrowser("read Flat", () => radio("Flat").getAttribute("aria-checked"))).toBe("true");
  const flat = yield* looks();
  expect(flat.map(({ name }) => name)).toEqual(["Account", "Organizations", "Community", "Sessions", "Keychain", "Preferences", "Profile"]);
  expect(flat.every(({ bar, round }) => bar === "3px" && round === "0px")).toBe(true);
  expect(flat.map(({ selected, weight }) => ({ selected, weight }))).toEqual(flat.map(({ selected }) => ({ selected, weight: selected ? "700" : "400" })));
  yield* screenshot("preferences-flat");
  yield* expectTabsFit("flat");
  yield* inBrowser("choose Boxed", () => radio("Boxed").click());
  yield* inBrowser("show it chosen", () => browser.page.getByRole("radio", { name: "Boxed", checked: true }).waitFor());
  const boxed = yield* looks();
  expect(boxed.every(({ bar, round }) => bar === "0px" && round === "4px")).toBe(true);
  expect(new Set(boxed.filter(({ selected }) => selected).map(({ background }) => background)).size).toBe(1);
  expect(boxed.filter(({ selected }) => selected)[0]!.background).not.toBe(boxed.filter(({ selected }) => !selected)[0]!.background);
  yield* expectNothingOverlaps("Preferences, boxed");
  yield* screenshot("preferences-boxed");
  yield* expectTabsFit("boxed");
  yield* inBrowser("reload", () => browser.page.reload());
  yield* inBrowser("show it still chosen", () => browser.page.getByRole("radio", { name: "Boxed", checked: true }).waitFor());
  expect((yield* looks()).every(({ round }) => round === "4px")).toBe(true);
  yield* inBrowser("choose Flat", () => radio("Flat").click());
  yield* inBrowser("show Flat chosen", () => browser.page.getByRole("radio", { name: "Flat", checked: true }).waitFor());
  expect((yield* looks()).every(({ bar }) => bar === "3px")).toBe(true);
}));

test("Preferences: every theme applies at once, survives a reload, fits a small phone in both tab styles, and is told apart in grayscale", Effect.gen(function* () {
  const radio = (name: string) => browser.page.getByRole("radio", { name, exact: true });
  const background = () => inBrowser("read the background", () => browser.page.evaluate(() => { let e: Element | null = document.querySelector("[aria-label='Version']"); while (e !== null && getComputedStyle(e).backgroundColor === "rgba(0, 0, 0, 0)") e = e.parentElement; return e === null ? "none" : getComputedStyle(e).backgroundColor; }));
  /** What is left of two colours in grayscale, as the contrast between them. */
  const grayContrast = (a: string, b: string) => { const lum = (c: string) => (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => Number(v) / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0); const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05); };
  const seen = new Set<string>();
  for (const look of ["Slate", "Paper", "Terminal", "Bloom", "Bold", "Ink"]) for (const scheme of ["light", "dark"] as const) {
    yield* inBrowser(`make the browser ${scheme}`, () => browser.page.emulateMedia({ colorScheme: scheme }));
    yield* inBrowser("open Preferences", () => browser.page.goto(`${website.origin}/preferences`));
    yield* inBrowser(`choose ${look}`, () => radio(look).click());
    yield* inBrowser("show it chosen", () => browser.page.getByRole("radio", { name: look, checked: true }).waitFor());
    expect(yield* inBrowser("read its mark", () => radio(look).textContent())).toContain(`✓ ${look}`);
    yield* Effect.sleep("150 millis");
    const shown = yield* background();
    seen.add(shown);
    for (const style of ["Boxed", "Flat"]) {
      yield* inBrowser(`choose ${style}`, () => radio(style).click());
      yield* expectTabsFit(`${look}, ${scheme}, ${style}`);
    }
    const tabs = yield* inBrowser("read the tabs", () => browser.page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((e) => ({ selected: e.getAttribute("aria-selected") === "true", bar: getComputedStyle(e).borderBottomColor, weight: Number(getComputedStyle(e.querySelector("span")!).fontWeight), color: getComputedStyle(e.querySelector("span")!).color }))));
    const on = tabs.find(({ selected }) => selected)!, off = tabs.find(({ selected }) => !selected)!;
    expect(grayContrast(on.bar, off.bar)).toBeGreaterThanOrEqual(3);
    expect(on.weight - off.weight).toBeGreaterThanOrEqual(200);
    expect(grayContrast(off.color, shown)).toBeGreaterThanOrEqual(4.5);
    yield* inBrowser("reload", () => browser.page.reload());
    yield* inBrowser("show it still chosen", () => browser.page.getByRole("radio", { name: look, checked: true }).waitFor());
    yield* Effect.sleep("150 millis");
    expect(yield* background()).toBe(shown);
    yield* expectNothingOverlaps(`Preferences in ${look}, ${scheme}`);
    yield* screenshot(`preferences-${look}-${scheme}`);
  }
  expect(seen.size).toBeGreaterThanOrEqual(10);
  yield* inBrowser("make the browser light", () => browser.page.emulateMedia({ colorScheme: "light" }));
}), 180_000);

test("+ New creates a managed organization for a platform admin: a project of its name with a production deployment in Jive's team, then opens its page; a retry reuses the deployment", Effect.gen(function* () {
  const name = `e2e-new-managed-${RUN}`;
  // An uninitialized target may keep the authenticated subscription pending indefinitely.
  yield* inBrowser("hold the organization subscription open", () => browser.page.routeWebSocket(
    /^wss:\/\/fake-otter-\d+\.convex\.cloud\//, () => {},
  ));
  const adminToken = yield* sessionToken();
  const admin = yield* Effect.promise(() => server.query(api.accounts.me, { sessionToken: adminToken! }));
  yield* grantPlatformAdmin({ username: admin!.username });
  const openForm = Effect.gen(function* () {
    yield* inBrowser("open + New", () => browser.page.goto(`${website.origin}/organizations/new`));
    yield* inBrowser("show the form", () => browser.page.getByRole("group", { name: "New organization", exact: true }).waitFor());
    yield* inBrowser("name it", () => browser.page.getByLabel("Name", { exact: true }).fill(name));
    expect(yield* inBrowser("read Managed", () => browser.page.getByRole("radio", { name: "Managed", exact: true }).getAttribute("aria-checked"))).toBe("true");
    yield* inBrowser("create it", () => browser.page.getByRole("button", { name: "Create", exact: true }).click());
  });
  yield* openForm;
  yield* inBrowser("ask for its infrastructure repository", () => browser.page.getByRole("group", { name: "New organization", exact: true }).getByText("Infrastructure repository", { exact: true }).waitFor());
  yield* inBrowser("defer setup", () => browser.page.getByRole("button", { name: "Set up later" }).click());
  yield* expectAddress(`/organizations?name=${name}`);
  yield* inBrowser("reload the organization", () => browser.page.reload());
  yield* inBrowser("resume repository setup", () => browser.page.getByRole("group", { name: "Required resources", exact: true }).getByText("Infrastructure repository").waitFor());
  const setup = browser.page.getByRole("group", { name: "Required resources", exact: true });
  yield* inBrowser("finish waiting for connectors", () => setup.getByText("Organization connector unavailable").waitFor({ timeout: 20_000 }));
  yield* inBrowser("retry without leaving the organization", () => setup.getByRole("button", { name: "Retry" }).click());
  yield* inBrowser("check again", () => setup.getByText("Checking organization connectors…").waitFor());
  const project = fakeProjects.get(name);
  expect(project?.deployments.map(({ deploymentType, kind, region, reference, isDefault }) => ({ deploymentType, kind, region, reference, isDefault }))).toEqual([{ deploymentType: "prod", kind: "cloud", region: "aws-us-east-1", reference: "production", isDefault: true }]);
  yield* inBrowser("open its billing", () => tab("Billing").click());
  yield* inBrowser("wait for Billing to load", () => hosting(name).waitFor());
  expect(yield* inBrowser("read its hosting", () => hosting(name).textContent())).toBe("HostingManaged");
  const token = yield* sessionToken();
  const listed = yield* Effect.promise(() => server.query(api.organizations.list, { sessionToken: token! }));
  expect(listed.find((organization) => organization.name === name)?.convexServer).toEqual({ hosting: "managed", url: project!.deployments[0]!.deploymentUrl });
  expect(FAKE_TEAM).toBe(4242);
  yield* screenshot("new-organization-managed");
  yield* openForm;
  yield* inBrowser("ask for its infrastructure repository", () => browser.page.getByRole("group", { name: "New organization", exact: true }).getByText("Infrastructure repository", { exact: true }).waitFor());
  yield* inBrowser("defer setup", () => browser.page.getByRole("button", { name: "Set up later" }).click());
  yield* expectAddress(`/organizations?name=${name}`);
  expect(fakeProjects.get(name)).toBe(project!);
  expect(project!.deployments).toHaveLength(1);
  expect(project!.deployments.length).toBe(1);
}));

const backgroundColour = () => inBrowser("read the page's background", () =>
  browser.page.evaluate(() => {
    const versionLine = document.querySelector("[aria-label='Version']");
    let element: Element | null = versionLine;
    while (element !== null && getComputedStyle(element).backgroundColor === "rgba(0, 0, 0, 0)") element = element.parentElement;
    return element === null ? "none" : getComputedStyle(element).backgroundColor;
  }));
/** Waits for the page to be drawn on `expected`, which it redraws to after the browser's setting or the choice changes, and checks it stays there. */
const expectBackground = Effect.fn(function* (expected: string) {
  let shown = yield* backgroundColour();
  for (let attempt = 0; attempt < 100 && shown !== expected; attempt++) {
    yield* Effect.sleep("50 millis");
    shown = yield* backgroundColour();
  }
  expect(shown).toBe(expected);
  yield* Effect.sleep("200 millis");
  expect(yield* backgroundColour()).toBe(expected);
});
const appearanceOption = (label: string) => browser.page.getByRole("radio", { name: label, exact: true });

test("Appearance: System follows the browser, Light and Dark override it, and the choice survives a reload", Effect.gen(function* () {
  yield* inBrowser("make the browser light", () => browser.page.emulateMedia({ colorScheme: "light" }));
  yield* openHomeWithMachine("E2E studio");
  yield* inBrowser("open Preferences", () => tab("Preferences").click());
  yield* expectAddress("/preferences");
  const token = yield* sessionToken();
  expect(token).not.toBeNull();
  const chooseAppearance = (label: "System" | "Light" | "Dark", appearance: "system" | "light" | "dark") => Effect.gen(function* () {
    yield* inBrowser("choose " + label, () => appearanceOption(label).click());
    const stored = () => Effect.promise(() => server.query(api.accounts.preferences, { sessionToken: token! }));
    let saved = yield* stored();
    for (let attempt = 0; attempt < 100 && saved.appearance !== appearance; attempt++) {
      yield* Effect.sleep("50 millis");
      saved = yield* stored();
    }
    expect(saved.appearance).toBe(appearance);
  });
  expect(yield* inBrowser("read System", () => appearanceOption("System").getAttribute("aria-checked"))).toBe("true");
  yield* expectBackground("rgb(255, 255, 255)");
  yield* inBrowser("make the browser dark", () => browser.page.emulateMedia({ colorScheme: "dark" }));
  yield* expectBackground("rgb(18, 18, 18)");
  yield* screenshot("home-dark");

  yield* chooseAppearance("Light", "light");
  yield* expectBackground("rgb(255, 255, 255)");
  expect(yield* inBrowser("read the chosen label", () => appearanceOption("Light").textContent())).toBe("✓ Light");
  yield* screenshot("home-light");
  yield* inBrowser("reload", () => browser.page.reload());
  yield* inBrowser("show the choice again", () => appearanceOption("✓ Light").or(appearanceOption("Light")).waitFor());
  expect(yield* inBrowser("read Light", () => appearanceOption("Light").getAttribute("aria-checked"))).toBe("true");
  yield* expectBackground("rgb(255, 255, 255)");

  yield* chooseAppearance("Dark", "dark");
  yield* inBrowser("make the browser light", () => browser.page.emulateMedia({ colorScheme: "light" }));
  yield* expectBackground("rgb(18, 18, 18)");
  yield* chooseAppearance("System", "system");
  yield* expectBackground("rgb(255, 255, 255)");

  // A page that draws between the browser's change and the event for it still ends up in the browser's setting.
  yield* inBrowser("make the browser dark", () => browser.page.emulateMedia({ colorScheme: "dark" }));
  yield* expectBackground("rgb(18, 18, 18)");
  yield* chooseAppearance("Dark", "dark");
  yield* inBrowser("make the browser light and choose System before the page hears of it", async () => {
    const chosen = browser.page.evaluate(() => new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        if (matchMedia("(prefers-color-scheme: dark)").matches) { channel.port2.postMessage("look again"); return; }
        for (const option of document.querySelectorAll<HTMLElement>("[role=radio][aria-label=System]")) option.click();
        resolve();
      };
      channel.port2.postMessage("look");
    }));
    await browser.page.emulateMedia({ colorScheme: "light" });
    await chosen;
  });
  yield* inBrowser("show System chosen", () => browser.page.getByRole("radio", { name: "System", checked: true }).waitFor());
  yield* expectBackground("rgb(255, 255, 255)");
}));

test("every page ends with the version line naming this release", Effect.gen(function* () {
  const { version } = yield* Effect.promise(() => Bun.file(resolve(import.meta.dir, "../package.json")).json() as Promise<{ version: string }>);
  expect(yield* inBrowser("read the version on the home page", () => browser.page.getByLabel("Version", { exact: true }).textContent())).toBe(version);
  const request = yield* Effect.promise(() => server.action(api.signInRequests.open, {}));
  yield* openRequestPage(request);
  expect(yield* inBrowser("read the version on the request page", () => browser.page.getByLabel("Version", { exact: true }).textContent())).toBe(version);
}));

test("Add a phone's code lets the phone that scans it sign in and add a passkey; a session from a plain sign-in request may not", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E studio");
  const opened = browser.page.waitForResponse(async (response) => response.url().endsWith("/api/action") && (response.request().postData() ?? "").includes("keychain:openPhoneLink"));
  yield* inBrowser("add a phone", () => browser.page.getByRole("button", { name: "Add a phone" }).click());
  yield* inBrowser("show the code", () => browser.page.getByLabel("QR code that signs in the Jive app on your phone").waitFor());
  const { value: link } = yield* inBrowser("read what the code carries", async () => await (await opened).json() as { value: { requestId: string; claimSecret: string; expiresAt: number } });
  const phone = yield* Effect.promise(() => server.action(api.signInRequests.claim, { requestId: link.requestId, claimSecret: link.claimSecret }));
  expect(phone.status).toBe("approved");
  if (phone.status !== "approved") return;
  const allowed = yield* Effect.promise(() => server.action(api.auth.addPasskeyOptions, { sessionToken: phone.sessionToken }));
  expect(typeof allowed.options.challenge).toBe("string");
  yield* inBrowser("the page sees the phone has it", () => browser.page.getByText("✓ Phone signed in").waitFor());

  const token = yield* sessionToken();
  const refused = yield* Effect.promise(() => server.action(api.auth.addPasskeyOptions, { sessionToken: token! }).then(() => "allowed", (cause: unknown) => String((cause as { data?: unknown }).data)));
  expect(refused).toBe("Adding a passkey takes one this account already has. On a computer that has one, show a new code with Add a phone, and scan it.");
}));

test("Forget removes another device after confirming and requires Session admin", Effect.gen(function* () {
  yield* openHomeWithMachine("E2E studio");
  const before = (yield* sessionToken())!;
  const original = yield* Effect.promise(() => server.query(api.linkedDevices.list, { sessionToken: before }));
  const machine = original.devices.find(({ name }) => name === "E2E studio")!;
  const adminSwitch = browser.page.getByRole("switch", { name: "Session admin", exact: true });
  if (!original.devices.some(({ thisDevice, sessionAdmin }) => thisDevice && sessionAdmin)) {
    yield* inBrowser("enable Session admin with the browser passkey", () => adminSwitch.click());
    yield* inBrowser("see the switch on", () => browser.page.getByRole("switch", { name: "Session admin", checked: true }).waitFor());
  }
  const forget = () => browser.page.getByRole("button", { name: "Forget E2E studio", exact: true });
  yield* inBrowser("open Forget", () => forget().click());
  yield* inBrowser("cancel Forget", () => machineCard("E2E studio").getByRole("button", { name: "Cancel", exact: true }).click());
  yield* inBrowser("verify the device is still there", () => machineCard("E2E studio").waitFor());
  yield* inBrowser("open Forget again", () => forget().click());
  yield* screenshot("sessions-real-confirm-forget");
  yield* inBrowser("confirm the removal", () => browser.page.getByRole("button", { name: "Confirm forget E2E studio", exact: true }).click());
  yield* inBrowser("wait for the list to remove the row", () => machineCard("E2E studio").waitFor({ state: "detached" }));
  const remaining = yield* Effect.promise(() => server.query(api.linkedDevices.list, { sessionToken: before }));
  expect(remaining.devices.some(({ deviceId }) => deviceId === machine.deviceId)).toBe(false);
  yield* inBrowser("turn off Session admin", () => adminSwitch.click());
  yield* inBrowser("see the switch off", () => browser.page.getByRole("switch", { name: "Session admin", checked: false }).waitFor());
  expect(yield* inBrowser("hide other device actions", () => browser.page.getByRole("button", { name: /^Forget / }).count())).toBe(0);
  expect(yield* sessionToken()).toBe(before);
}));

test("the pages threw no errors", Effect.gen(function* () {
  expect(browser.pageErrors).toEqual([]);
}));
