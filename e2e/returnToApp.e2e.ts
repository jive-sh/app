import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { inBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { awaitDiagram, leaveAndReturn, openSignedIn, TOKEN, workflowPath } from "./support/signedInWorkflow";
import { getStored } from "./support/read";

const evidence = ".e2e/return-to-app";
mkdirSync(evidence, { recursive: true });

/** Reads the page while the session check that `start` causes is still waiting, then lets it be answered. */
const readWhileChecking = Effect.fn(function* <A>({
  hold,
  start,
  read,
}: {
  readonly hold: Effect.Success<ReturnType<typeof openSignedIn>>["hold"];
  readonly start: () => Promise<unknown>;
  readonly read: () => Promise<A>;
}) {
  // The check of a return reads the account once over HTTP. The live subscription is a separate read.
  const check = hold(({ name, subscription }) => name === "accounts:me" && !subscription);
  // Until the check is answered, any redraw comes from the return itself and not from a newer reading.
  const readings = hold(({ name }) => name === "workflowView:activityRuntime");
  return yield* inBrowser("read the page during the session check", async () => {
    try {
      await start();
      await check.asked;
      return await read();
    } finally {
      check.release();
      readings.release();
    }
  });
});

/** What the person sees of the diagram, and whether it is still the drawing marked by `markDrawing`. */
const readDiagram = (page: Page) =>
  page.locator(".jive-activity").evaluate((host) => {
    const { all, around, Arr, Option, pick, shadowsIn } = window.inPage;
    const isOpened = (element: Element) => Reflect.get(element, "opened") === true;
    const root = Option.getOrThrow(Arr.head(shadowsIn(host)));
    const flows = all(Element, ".flow:not(.measuring)", root).slice(0, 1);
    const box = pick(Element, ".canvas", root).getBoundingClientRect();
    return {
      samePage: isOpened(host),
      sameDrawing: flows.some(isOpened),
      shown: box.width > 0 && box.height > 0,
      zoom: flows.map((flow) => getComputedStyle(around(flow, ".stage")).transform),
      selectedLines: root.querySelectorAll(".wires .traced").length,
      fullscreen: root.querySelectorAll("dialog.fullscreen[open]").length > 0,
      top: Math.round(host.getBoundingClientRect().top),
    };
  });

const markDrawing = (page: Page) =>
  page.locator(".jive-activity").evaluate((element) => {
    const { Arr, Option, pick, shadowsIn } = window.inPage;
    const root = Option.getOrThrow(Arr.head(shadowsIn(element)));
    Object.assign(element, { opened: true });
    Object.assign(pick(Element, ".flow:not(.measuring)", root), { opened: true });
  });

test.each([{ view: "page" }, { view: "fullscreen" }] as const)(
  "returning to a workflow leaves its $view in place while the session is checked",
  async ({ view }) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { page, pageErrors, hold } = yield* openSignedIn(workflowPath);
          const before = yield* inBrowser("scroll to the diagram, zoom in and select a line", async () => {
            const diagram = page.locator(".jive-activity");
            await awaitDiagram(page);
            const top = (await readDiagram(page)).top;
            await page.mouse.move(195, 320);
            await page.mouse.wheel(0, 60);
            await page.waitForFunction((from) => window.inPage.pick(Element, ".jive-activity").getBoundingClientRect().top < from, top);
            await diagram.getByRole("button", { name: "Zoom in" }).click();
            const line = await diagram.locator(".canvas").evaluate((canvas) => {
              const { all, along } = window.inPage;
              const root = canvas.getRootNode();
              if (!(root instanceof ShadowRoot)) throw new Error("The diagram isn't in a shadow root");
              const box = canvas.getBoundingClientRect();
              const isLabel = (element: Element) => element.matches(":is(button, .placed, .count), :is(button, .placed, .count) *");
              for (const wire of all(SVGPathElement, ".flow:not(.measuring) .wires > path", canvas)) {
                for (const part of [0.2, 0.35, 0.5, 0.65, 0.8]) {
                  const { x, y } = along(wire, part);
                  const inside = x > box.left + 8 && x < box.right - 8 && y > box.top + 8 && y < Math.min(box.bottom, innerHeight) - 8;
                  if (
                    inside &&
                    root
                      .elementsFromPoint(x, y)
                      .slice(0, 1)
                      .some((top) => !isLabel(top))
                  )
                    return { x, y };
                }
              }
              throw new Error("No line is visible on its own");
            });
            await page.mouse.click(line.x, line.y);
            if (view === "fullscreen") await diagram.getByRole("button", { name: "Expand workflow" }).click();
            await page.waitForTimeout(300);
            await markDrawing(page);
            return await readDiagram(page);
          });
          expect(before).toMatchObject({ samePage: true, sameDrawing: true, shown: true, fullscreen: view === "fullscreen" });
          expect(before.selectedLines).toBeGreaterThan(0);

          const checking = yield* readWhileChecking({
            hold,
            start: () => leaveAndReturn(page),
            read: async () => {
              await page.waitForTimeout(200);
              await page.screenshot({ path: `${evidence}/${view}-checking.png` });
              return { diagram: await readDiagram(page), spinners: await page.getByRole("progressbar").filter({ visible: true }).count() };
            },
          });
          const after = yield* inBrowser("read the page once the session is confirmed", async () => {
            await page.waitForTimeout(500);
            await page.screenshot({ path: `${evidence}/${view}-returned.png` });
            return await readDiagram(page);
          });
          expect(checking).toEqual({ diagram: before, spinners: 0 });
          expect(after).toEqual(before);
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  60_000,
);

test("returning as another account opens that account's page without the first account's draft", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors } = yield* openSignedIn("/organizations/new");
        const name = page.getByLabel("Name", { exact: true });
        yield* inBrowser("type a draft as the first account", async () => {
          await page.getByRole("button", { name: "Continue with first-account", exact: true }).click();
          await page.getByRole("button", { name: "e2e-org/starter-repo, private", exact: true }).click();
          await name.waitFor();
          await name.fill("first-account-draft");
        });
        yield* inBrowser("return with the second account's session", async () => {
          await setForeground(page, false);
          await page.evaluate((key) => sessionStorage.setItem(key, "second-account"), TOKEN);
          await setForeground(page, true);
        });
        yield* inBrowser("show a fresh form to the second account", async () => {
          await page.getByRole("button", { name: "Continue with second-account", exact: true }).waitFor();
          expect(await page.evaluate(() => [...document.querySelectorAll("input")].every((input) => input.value !== "first-account-draft"))).toBe(true);
        });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 30_000);

test("signing in over an open session never shows the first account's page", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { page, pageErrors, authenticator, hold } = yield* openSignedIn("/login?request=fixture&approval=fixture-secret");
        yield* inBrowser("give the browser the second account's passkey", async () => {
          const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
          await authenticator.devtools.send("WebAuthn.addCredential", {
            authenticatorId: authenticator.id,
            credential: {
              credentialId: Buffer.from("second-passkey").toString("base64"),
              userHandle: Buffer.from("second").toString("base64"),
              privateKey: Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)).toString("base64"),
              isResidentCredential: true,
              rpId: "localhost",
              signCount: 0,
            },
          });
        });
        const approve = page.getByRole("button", { name: "Approve", exact: true });
        yield* inBrowser("open the request signed in as the first account", () => approve.waitFor());
        const tabs = yield* readWhileChecking({
          hold,
          start: () => approve.click(),
          read: async () => {
            await page.getByRole("progressbar").filter({ visible: true }).waitFor();
            return await page.getByRole("tab").count();
          },
        });
        expect(tabs).toBe(0);
        yield* inBrowser("open the second account", () => page.getByRole("tab", { name: "Sessions" }).waitFor());
        expect(yield* inBrowser("read the stored session", () => getStored(page, TOKEN))).toEqual(Option.some("second-account"));
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 30_000);
