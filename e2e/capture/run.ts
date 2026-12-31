/// <reference types="bun" />
import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { Effect, Option, Result } from "effect";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "playwright";
import { inBrowser, openWebsiteInBrowser } from "../support/browser";
import { bundle } from "../support/bundle";
import { playServers, UNREACHABLE } from "../support/playServers";
import { serveWebsite } from "../support/website";
import { ANSWERS } from "./answers";
import { SCREENS, type Screen, type Visit } from "./screens";

/**
 * Captures every screen of the app at a phone's width in the dark theme, each as one HTML file Figma can import and one
 * picture of the same moment, into `app-screens/` with `index.json` listing them. Every screen gets its own browser, so
 * one that fails stops no other; it leaves a picture of where it stopped in `app-screens/failed/`, and the run ends with
 * a failure code.
 */
const WIDTH = 390;
const HEIGHT = 844;
const LARGEST = 300_000;
const OUTPUT = resolve(import.meta.dir, "../../app-screens");
const FAILED = resolve(OUTPUT, "failed");

interface Captured extends Pick<Screen, "area" | "screen" | "title"> {
  readonly width: number;
  readonly height: number;
}

const visitOf = ({ page, devtools }: Pick<Visit, "page" | "devtools">): Visit => {
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  return {
    page,
    devtools,
    press: (name) => button(name).click(),
    button: (name) => button(name).waitFor(),
    text: (text) => page.getByText(text, { exact: typeof text === "string" }).first().waitFor(),
  };
};

/** Makes the window as tall as the page, whose content scrolls inside it. A page that lays out again may grow once more. */
const showWholePage = async (page: Page): Promise<number> => {
  let height = HEIGHT;
  for (let round = 0; round < 4; round++) {
    const hidden = await page.evaluate(() => window.screenExport.hiddenHeight());
    if (hidden === 0) return height;
    height += hidden;
    await page.setViewportSize({ width: WIDTH, height });
    await page.waitForTimeout(500);
  }
  return height;
};

/** The share of pixels that differ plainly between the page's picture and one of its export, drawn with no script or network. */
const compare = async ({ page, html, picture, height }: { readonly page: Page; readonly html: string; readonly picture: Buffer; readonly height: number }) => {
  const exported = await page.context().newPage();
  try {
    await exported.setViewportSize({ width: WIDTH, height });
    await exported.setContent(html);
    const drawn = await exported.screenshot();
    return await exported.evaluate(
      async (sources) => {
        const pixels = await Promise.all(
          sources.map(async (source) => {
            const image = await createImageBitmap(await (await fetch("data:image/png;base64," + source)).blob());
            const canvas = new OffscreenCanvas(image.width, image.height);
            const pen = canvas.getContext("2d");
            if (!(pen instanceof OffscreenCanvasRenderingContext2D)) throw new Error("No canvas to compare on");
            pen.drawImage(image, 0, 0);
            return pen.getImageData(0, 0, image.width, image.height).data;
          }),
        );
        const [first = new Uint8ClampedArray(), second = new Uint8ClampedArray()] = pixels;
        let different = 0;
        for (let at = 0; at < first.length; at += 4)
          if ([0, 1, 2].some((channel) => Math.abs(Number(first[at + channel]) - Number(second[at + channel])) > 48)) different++;
        return different / (first.length / 4);
      },
      [picture.toString("base64"), drawn.toString("base64")],
    );
  } finally {
    await exported.close();
  }
};

const capture = Effect.fn(function* (screen: Screen, origin: string) {
  const name = `${screen.area}--${screen.screen}`;
  const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
    origin,
    productionServerUrl: convexUrl,
    localServerUrl: origin,
    productionSiteUrl: convexSiteUrl,
    localSiteUrl: origin,
    deviceScaleFactor: 2,
  });
  const answers = { ...ANSWERS, ...screen.answers };
  const unanswered = new Set<string>();
  const record = async (): Promise<Captured> => {
    page.setDefaultTimeout(20_000);
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await page.emulateMedia({ colorScheme: "dark" });
    await playServers(page, {
      origin,
      answer: (call) => {
        const maybeAnswer = Option.fromUndefinedOr(answers[call.name]);
        if (Option.isSome(maybeAnswer)) return maybeAnswer.value(call);
        unanswered.add(call.name);
        return UNREACHABLE;
      },
    });
    await page.route(origin + "/install-links.json", (route) => route.fulfill({ json: { android: { url: "https://example.com/install" } } }));
    await page.addInitScript(
      (stored) => {
        for (const [key, value] of Object.entries(stored)) sessionStorage.setItem(key, value);
      },
      { ...(screen.signedOut === true ? {} : { "jive.session.token": "screen-capture-fixture" }), ...screen.stored },
    );
    await page.goto(origin + screen.path);
    await screen.open(visitOf({ page, devtools: authenticator.devtools }));
    // The file's own expression, so it runs in the page and leaves no script element behind.
    await page.evaluate(await bundle("../capture/pageExport.ts", "iife"));
    await page.mouse.move(0, 0);
    await page.waitForTimeout(1500);
    const height = screen.atWindowHeight === true ? HEIGHT : await showWholePage(page);
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.screenExport.holdStill();
    });
    await page.waitForTimeout(300);

    const { html, warnings } = await page.evaluate((title) => window.screenExport.exportPage(title), screen.title);
    const picture = await page.screenshot({ path: resolve(OUTPUT, name + ".png") });
    writeFileSync(resolve(OUTPUT, name + ".html"), html);
    const share = await compare({ page, html, picture, height });
    const size = Buffer.byteLength(html);
    console.log(
      [
        `✓ ${name}: ${WIDTH}x${height}, ${Math.round(size / 1000)} KB, ${(share * 100).toFixed(2)}% of its pixels differ from the picture`,
        ...(size > LARGEST ? ["  ⚠ larger than 300 KB"] : []),
        ...warnings.map((warning) => "  ⚠ " + warning),
        ...pageErrors.map((error) => "  ⚠ the page threw: " + error),
        ...(unanswered.size === 0 ? [] : ["  not answered: " + [...unanswered].join(", ")]),
      ].join("\n"),
    );
    return { area: screen.area, screen: screen.screen, title: screen.title, width: WIDTH, height };
  };
  return yield* inBrowser(name, async () => {
    try {
      return await record();
    } catch (cause) {
      console.log(`  not answered on ${name}: ${[...unanswered].join(", ")}`);
      await page.screenshot({ path: resolve(FAILED, name + ".png"), timeout: 5000 }).catch((problem: unknown) => console.log(`  no picture of it: ${String(problem)}`));
      throw cause;
    }
  });
});

const program = Effect.gen(function* () {
  const { origin } = yield* serveWebsite();
  const captured: Captured[] = [];
  const failures: string[] = [];
  for (const screen of SCREENS) {
    const attempt = Effect.timeoutOrElse(Effect.scoped(capture(screen, origin)), {
      duration: "2 minutes",
      orElse: () => Effect.fail("took more than two minutes"),
    });
    const outcome = yield* Effect.result(Effect.catchDefect(attempt, (cause) => Effect.fail(String(cause))));
    if (Result.isSuccess(outcome)) captured.push(outcome.success);
    else {
      failures.push(`${screen.area}--${screen.screen}`);
      console.log(`✕ ${screen.area}--${screen.screen}: ${outcome.failure}`);
    }
    // Written after every screen, so a run that is cut short still lists what it has.
    writeFileSync(resolve(OUTPUT, "index.json"), JSON.stringify(captured, undefined, 2) + "\n");
  }
  console.log(`${captured.length} of ${SCREENS.length} screens captured${failures.length === 0 ? "" : `; failed: ${failures.join(", ")}`}`);
  return failures.length;
});

mkdirSync(FAILED, { recursive: true });
const failed = await Effect.runPromise(Effect.scoped(program));
process.exit(failed === 0 ? 0 : 1);
