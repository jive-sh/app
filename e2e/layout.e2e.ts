/// <reference types="bun" />
import { BunServices } from "@effect/platform-bun";
import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { expect, test } from "bun:test";
import { ConvexHttpClient } from "convex/browser";
import { Effect, Formatter, Result } from "effect";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { measureEverywhere, measureLayout, shrinkPageToWindow, type Drawn } from "./support/layout";
import { startLocalServer } from "./support/localServer";
import { walkPages } from "./support/pages";
import { serveWebsite } from "./support/website";

/**
 * Nothing on any page is covered, drawn over something else, or out of scrolling's reach, at any screen size, signed in
 * or out, in light or dark; and that check fails on the layout 0.11.0 to 0.13.0 had, where a page taller than the window
 * was squeezed into it. Every page's drawn positions go to `.e2e/layout.json`, its pictures to `.e2e/layout/`.
 */
const SCRATCH = resolve(import.meta.dir, "../.e2e");

test(
  "every page can be read and pressed in full, and the check fails on a page squeezed into its window",
  async () => {
    mkdirSync(resolve(SCRATCH, "layout"), { recursive: true });
    const problems: Array<string> = [];
    const positions: Record<string, ReadonlyArray<Drawn>> = {};
    const caughtWhenSqueezed = new Map<string, number>();
    const program = Effect.gen(function* () {
      const website = yield* serveWebsite();
      const local = yield* startLocalServer({ websiteDomain: website.domain });
      const browser = yield* openWebsiteInBrowser({
        origin: website.origin,
        productionServerUrl: convexUrl,
        localServerUrl: local.url,
        productionSiteUrl: convexSiteUrl,
        localSiteUrl: local.siteUrl,
      });
      const { page } = browser;
      yield* walkPages({
        page,
        origin: website.origin,
        server: new ConvexHttpClient(local.url),
        siteUrl: local.siteUrl,
        tabs: true,
        each: ({ name, required }) =>
          Effect.gen(function* () {
            yield* measureEverywhere({
              page,
              each: ({ size, scheme, layout }) =>
                Effect.gen(function* () {
                  const where = `${name} at ${size} in ${scheme}`;
                  problems.push(...layout.problems.map((problem) => `${where}: ${problem}`));
                  problems.push(
                    ...required
                      .filter((text) => !layout.drawn.some((drawn) => drawn.name === text.slice(0, 60)))
                      .map((text) => `${where}: "${text}" is missing`),
                  );
                  positions[where] = layout.drawn;
                  const file = where.replace(/[^a-z0-9]+/gi, "-");
                  yield* inBrowser("picture", () => page.screenshot({ path: resolve(SCRATCH, "layout", `${file}.png`) }));
                }),
            });
            yield* inBrowser("a short window", () => page.setViewportSize({ width: 412, height: 320 }));
            // The dropped list is drawn again for the new window's height; measured before that, the page has the old one's.
            yield* Effect.sleep("500 millis");
            const tall = yield* inBrowser("measure the page's height", () =>
              page.evaluate(() => {
                const scrollers = [...document.querySelectorAll("div")].filter((element) => ["auto", "scroll"].includes(getComputedStyle(element).overflowY));
                return scrollers.slice(-1).some((scroller) => scroller.scrollHeight > scroller.clientHeight + 60);
              }),
            );
            if (!tall) return;
            const styles = yield* inBrowser("keep the styles", () =>
              page.evaluate(() => [...document.querySelectorAll("div")].map((element) => window.inPage.attribute(element, "style"))),
            );
            yield* shrinkPageToWindow(page);
            caughtWhenSqueezed.set(name, (yield* measureLayout(page)).problems.length);
            yield* inBrowser("restore the styles", () =>
              page.evaluate((kept) => {
                const { Arr } = window.inPage;
                for (const [element, style] of Arr.zip([...document.querySelectorAll("div")], kept)) {
                  if (style === "") element.removeAttribute("style");
                  else element.setAttribute("style", style);
                }
              }, styles),
            );
          }),
      });
      writeFileSync(resolve(SCRATCH, "layout.json"), Formatter.formatJson(positions, { space: 1 }));
      yield* Effect.logInfo(`problems found on each tall page once squeezed: ${JSON.stringify([...caughtWhenSqueezed])}`);
      expect(browser.pageErrors).toEqual([]);
    });
    // A covered control can also stop the walk, so what was measured by then is reported first.
    const walked = await Effect.runPromise(Effect.result(Effect.provide(Effect.scoped(program), BunServices.layer)));
    expect(problems).toEqual([]);
    expect(Result.isFailure(walked) ? walked.failure : "walked every page").toBe("walked every page");
    expect(Object.keys(positions).length).toBeGreaterThan(100);
    expect(caughtWhenSqueezed.size).toBeGreaterThan(5);
    expect([...caughtWhenSqueezed].filter(([, caught]) => caught === 0).map(([name]) => name)).toEqual([]);
  },
  30 * 60 * 1000,
);
