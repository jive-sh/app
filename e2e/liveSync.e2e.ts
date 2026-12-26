import { BunServices } from "@effect/platform-bun";
import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { Array as Arr, Effect } from "effect";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { startLocalServer } from "./support/localServer";
import { serveWebsite } from "./support/website";
import { getStored } from "./support/read";

const deliveryTimeout = 5_000;
const tokenKey = "jive.session.token";

test("one account receives theme, device name and feedback vote changes in another open browser", async () => {
  await Effect.runPromise(
    Effect.provide(
      Effect.scoped(
        Effect.gen(function* () {
          const website = yield* serveWebsite();
          const server = yield* startLocalServer({ websiteDomain: website.domain });
          const routes = {
            origin: website.origin,
            productionServerUrl: convexUrl,
            localServerUrl: server.url,
            productionSiteUrl: convexSiteUrl,
            localSiteUrl: server.siteUrl,
          };
          const first = yield* openWebsiteInBrowser(routes);
          const second = yield* openWebsiteInBrowser(routes);
          yield* inBrowser("sign in separately to the same local account", async () => {
            await first.page.goto(website.origin);
            await first.page.getByRole("button", { name: "Create an account", exact: true }).click();
            await first.page.getByRole("tab", { name: "Preferences", exact: true }).click();
            await first.copyPasskeyTo(second);
            await second.page.goto(website.origin);
            await second.page.getByRole("button", { name: "Sign in", exact: true }).click();
            await second.page.getByRole("tab", { name: "Preferences", exact: true }).click();
            const tokens = Arr.getSomes([await getStored(first.page, tokenKey), await getStored(second.page, tokenKey)]);
            expect(new Set(tokens).size).toBe(2);
          });
          yield* inBrowser("receive the saved theme without reloading or focusing the other browser", async () => {
            await second.page.getByRole("radio", { name: "Ink", exact: true, checked: true }).waitFor();
            await first.page.getByRole("radio", { name: "Paper", exact: true }).click();
            await second.page.getByRole("radio", { name: "Paper", exact: true, checked: true }).waitFor({ timeout: deliveryTimeout });
          });
          yield* inBrowser("receive a renamed device while the other browser remains on Sessions", async () => {
            for (const { page } of [first, second]) await page.getByRole("tab", { name: "Sessions", exact: true }).click();
            const here = first.page.getByRole("group", { name: "This device", exact: true });
            const other = second.page.getByRole("group", { name: /^Device / });
            await other.first().waitFor();
            await here.getByRole("button", { name: /^Rename / }).click();
            await here.getByRole("textbox", { name: /^Name for / }).fill("Release test browser");
            await here.getByRole("button", { name: "Save", exact: true }).click();
            await second.page.getByRole("group", { name: "Device Release test browser", exact: true }).waitFor({ timeout: deliveryTimeout });
          });
          yield* inBrowser("deliver a vote to the other browser on the same post", async () => {
            const title = "Live vote test " + crypto.randomUUID();
            for (const { page } of [first, second]) {
              await page.getByRole("tab", { name: "Community", exact: true }).click();
              await page.getByRole("tab", { name: "Feedback", exact: true }).click();
              await page.getByRole("button", { name: "New post", exact: true }).waitFor();
            }
            await first.page.getByRole("button", { name: "New post", exact: true }).click();
            await first.page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
            await first.page.getByRole("textbox", { name: "Post", exact: true }).fill("Local test content.");
            await first.page.getByRole("button", { name: "Post", exact: true }).click();
            const authored = first.page.getByRole("article").filter({ hasText: title });
            const received = second.page.getByRole("article").filter({ hasText: title });
            await received.getByLabel("Score 0", { exact: true }).waitFor({ timeout: deliveryTimeout });
            await authored.getByRole("button", { name: "Upvote", exact: true }).click();
            await received.getByLabel("Score 1", { exact: true }).waitFor({ timeout: deliveryTimeout });
          });
          expect([...first.pageErrors, ...second.pageErrors]).toEqual([]);
        }),
      ),
      BunServices.layer,
    ),
  );
}, 360_000);
