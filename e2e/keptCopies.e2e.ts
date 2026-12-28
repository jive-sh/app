import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { inBrowser } from "./support/browser";
import { awaitDiagram, leaveAndReturn, markPage, openSignedIn, organization, readPage, TOKEN, UNTOUCHED, workflowPath } from "./support/signedInWorkflow";

const evidence = ".e2e/kept-copies";
mkdirSync(evidence, { recursive: true });

/** Everything this tab keeps, apart from the session itself. */
const readSaved = (page: Page) =>
  page.evaluate(
    (token) =>
      Object.entries(sessionStorage)
        .filter(([key]) => key !== token && key !== "jive.session.expiresAt")
        .map(([key, value]) => key + " " + value),
    TOKEN,
  );

const openWorkflow = Effect.fn(function* () {
  const site = yield* openSignedIn(workflowPath);
  yield* inBrowser("open the workflow", () => awaitDiagram(site.page));
  return site;
});

test("a dropped connection leaves the open workflow in place until its reads are answered again", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, server, hold, dropConnections } = yield* openWorkflow();
        yield* inBrowser("mark the open page", () => markPage(page));
        const held = hold(({ subscription }) => subscription);
        const during = yield* inBrowser("return while the new connection has answered nothing", async () => {
          await dropConnections();
          await held.asked;
          await leaveAndReturn(page);
          await page.waitForTimeout(700);
          await page.screenshot({ path: `${evidence}/reconnecting.png` });
          return await readPage(page);
        });
        server.waiting = 7;
        held.release();
        const after = yield* inBrowser("show what changed once answered", async () => {
          await page.getByText("7 waiting", { exact: true }).first().waitFor({ timeout: 10_000 });
          await page.screenshot({ path: `${evidence}/reconnected.png` });
          return await readPage(page);
        });
        expect({ during, after }).toEqual({ during: UNTOUCHED, after: UNTOUCHED });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("an access token that can't be fetched offline keeps the workflow, which is live again once online", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const site = yield* openSignedIn("/");
        const { page, pageErrors, server } = site;
        // The next token is asked for 30 seconds before this one runs out.
        server.tokenSeconds = 40;
        yield* inBrowser("open the workflow", async () => {
          await page.goto(new URL(workflowPath, page.url()).href);
          await awaitDiagram(page);
          await markPage(page);
        });
        const during = yield* inBrowser("go offline until the next token was asked for", async () => {
          await site.goOffline();
          const asked = server.tokensAsked;
          while (server.tokensAsked === asked) await page.waitForTimeout(50);
          await page.waitForTimeout(300);
          return await readPage(page);
        });
        server.waiting = 7;
        const after = yield* inBrowser("come back online", async () => {
          await site.goOnline();
          await leaveAndReturn(page);
          await page.waitForTimeout(1500);
          const returned = await readPage(page);
          await page.screenshot({ path: `${evidence}/token-refreshed.png` });
          await page.getByText("7 waiting", { exact: true }).first().waitFor({ timeout: 15_000 });
          return returned;
        });
        expect({ during, after, untrusted: yield* inBrowser("read what was sent", () => site.untrustedMessages()) }).toEqual({
          during: UNTOUCHED,
          after: UNTOUCHED,
          untrusted: [],
        });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 90_000);

test("a suspension longer than the access token lasts sends nothing with an expired token", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const site = yield* openSignedIn("/");
        const { page, pageErrors, server } = site;
        server.tokenSeconds = 600;
        yield* inBrowser("open the workflow", async () => {
          await page.goto(new URL(workflowPath, page.url()).href);
          await awaitDiagram(page);
          await markPage(page);
        });
        server.waiting = 7;
        const after = yield* inBrowser("return after eleven minutes", async () => {
          await site.suspend(11 * 60_000);
          await leaveAndReturn(page);
          await page.getByText("7 waiting", { exact: true }).first().waitFor({ timeout: 15_000 });
          return { untrusted: await site.untrustedMessages(), page: await readPage(page) };
        });
        expect(after).toEqual({ untrusted: [], page: UNTOUCHED });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("the next launch shows the saved workflow before any server answers, and keeps it once they do", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, server, hold } = yield* openWorkflow();
        const held = hold(() => true);
        const before = yield* inBrowser("reload with every server silent", async () => {
          await page.reload();
          await page.locator(".jive-activity .flow:not(.measuring) [data-step=judge]").waitFor({ timeout: 10_000 });
          await markPage(page);
          await page.screenshot({ path: `${evidence}/launched.png` });
          return await readPage(page);
        });
        server.waiting = 7;
        held.release();
        const after = yield* inBrowser("take the servers' answers", async () => {
          await page.getByText("7 waiting", { exact: true }).first().waitFor({ timeout: 10_000 });
          return await readPage(page);
        });
        expect(before).toMatchObject({ samePage: true, shown: true });
        expect(after).toEqual(UNTOUCHED);
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("a saved copy never holds the session token, and signing out deletes every one", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors } = yield* openWorkflow();
        const saved = yield* inBrowser("read what is saved", () => readSaved(page));
        expect(saved.filter((entry) => entry.includes(organization)).length).toBeGreaterThan(0);
        // The fixture's username is its token, so the token is looked for as an argument.
        expect(saved.filter((entry) => entry.includes("sessionToken"))).toEqual([]);
        yield* inBrowser("sign out", async () => {
          await page.getByRole("tab", { name: "Account", exact: true }).click();
          await page.getByRole("button", { name: "Log out", exact: true }).click();
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
        });
        expect(yield* inBrowser("read what is left", () => readSaved(page))).toEqual([]);
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("a session that ended while the app was closed opens sign-in and leaves no copy", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, server } = yield* openWorkflow();
        server.sessionEnded = true;
        yield* inBrowser("open the app again", async () => {
          await page.reload();
          await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
          expect(await page.locator(".jive-activity").count()).toBe(0);
        });
        expect(yield* inBrowser("read what is left", () => readSaved(page))).toEqual([]);
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("an organization that refuses the account shows the refusal and deletes that organization's copies", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, server } = yield* openWorkflow();
        server.refusesOrganization = true;
        yield* inBrowser("open the app again without access", async () => {
          await page.reload();
          await page
            .getByText(
              "Couldn’t load workflows. This organization isn’t available to your account. Return to your organizations list or ask an owner for access.",
              { exact: true },
            )
            .first()
            .waitFor();
          expect(await page.locator(".jive-activity").count()).toBe(0);
        });
        const left = yield* inBrowser("read what is left", () => readSaved(page));
        expect(left.filter((entry) => entry.includes("workflowView"))).toEqual([]);
        expect(left.filter((entry) => entry.includes("organizations"))).not.toEqual([]);
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);

test("leaving an organization with its workflow open closes the page and deletes that organization's copies", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, server } = yield* openWorkflow();
        const ofOrganization = (entries: ReadonlyArray<string>) => entries.filter((entry) => entry.includes("/organization=3A"));
        expect(ofOrganization(yield* inBrowser("read what is saved", () => readSaved(page))).length).toBeGreaterThan(0);
        server.leftOrganization = true;
        yield* inBrowser("hear that the organization is gone", async () => {
          await leaveAndReturn(page);
          await page.locator(".jive-activity").waitFor({ state: "detached" });
          // Nothing still being read may save its answer again.
          await page.waitForTimeout(1_000);
        });
        const left = yield* inBrowser("read what is left", () => readSaved(page));
        expect(ofOrganization(left)).toEqual([]);
        expect(left.filter((entry) => entry.includes("organizations=3Alist"))).not.toEqual([]);
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);
