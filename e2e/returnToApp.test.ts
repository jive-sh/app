import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, activityRuntime } from "@jive-sh/workflow-platform";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { today } from "../src/reviews/skillRefinement";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { serveWebsite } from "./support/website";

const TOKEN = "jive.session.token";
const organization = "fixture-organization";
const figures = { lines: [], steps: [], ends: [], budgets: { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 0 } } };
const evidence = ".e2e/return-to-app";

/** Holds the session check a return starts, so the page can be read while Jive is still waiting for its answer. */
interface SessionCheck {
  readonly started: PromiseWithResolvers<void>;
  readonly answered: PromiseWithResolvers<void>;
}

/** Opens a page whose servers are answered here, each account by its own session token. */
const openSignedIn = Effect.fn(function* (path: string) {
  const { origin } = yield* serveWebsite();
  const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
    origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
  });
  const held: { check?: SessionCheck } = {};
  const answer = (name: string | undefined, args: { sessionToken?: string; asOf?: number } | undefined) => {
    switch (name) {
      case "sessions:renew": return { username: args?.sessionToken, sessionExpiresAt: Date.now() + 3_600_000 };
      case "accounts:me": return { username: args?.sessionToken, createdAt: 0, passkeys: [] };
      case "accounts:preferences": return { appearance: "light", tabStyle: "flat" };
      case "linkedDevices:list": return { activeWithinMs: 300_000, devices: [] };
      case "organizations:list": return [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
      case "organizations:accessToken": return { token: "fixture-member", expiresAt: Date.now() + 3_600_000 };
      case "connectors:groups": return { canConnect: false, categories: [] };
      case "workflowView:list": return [{ name: today.name, usesAgents: true, usesCode: false,
        registered: { version: "v1", queued: 0, inSteps: 0, ends: [], budgets: figures.budgets } }];
      case "workflowView:workflow": return { graph: today, version: "v1" };
      case "workflowView:activityRuntime": return activityRuntime({
        asOf: args?.asOf ?? Date.now(), workflow: activityOfGraph(today), running: [], queued: [], arrivals: [], attempts: [], completions: [],
      }, { metrics: "finished" });
      case "workflowView:counts": return figures;
      case "workflowView:workflowPause": return false;
      case "workflowView:spendingLimit": return { limit: null, reading: null, failedSince: null, holds: false };
      case "workflowView:stepRuns": return { page: [], isDone: true, continueCursor: "" };
      case "workflowView:stepStats": return { calls: 0, running: 0, failed: 0, tasks: 0, endStates: [], filesWritten: 0, perTask: { wallSeconds: { median: 0 } } };
      case "signInRequests:describe": return { status: "pending", expiresAt: Date.now() + 60_000, callers: [] };
      case "auth:signInOptions": return { options: { challenge: "Zml4dHVyZQ", rpId: "localhost", userVerification: "required" } };
      case "auth:signIn": return { sessionToken: "second-account", expiresAt: Date.now() + 3_600_000 };
      case "workflows:requirements": case "proposals:list": case "workflowComments:list": return [];
      default: return undefined;
    }
  };

  yield* inBrowser("open the page signed in", async () => {
    mkdirSync(evidence, { recursive: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return await route.continue();
      if (url.origin !== convexUrl && url.origin !== convexSiteUrl) return await route.abort();
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "*" };
      if (request.method() === "OPTIONS") return await route.fulfill({ status: 204, headers });
      if (url.pathname === "/device-check-in") return await route.fulfill({ status: 200, headers, json: { status: "recorded" } });
      const body = request.postDataJSON();
      const name = body?.path?.replace(".js:", ":");
      // The check of a return reads the account once over HTTP. The live subscription is a separate read.
      if (name === "accounts:me" && held.check !== undefined && request.headers()["x-jive-fixture-subscription"] !== "true") {
        held.check.started.resolve();
        await held.check.answered.promise;
      }
      // Until the check is answered, any redraw comes from the return itself and not from a newer reading.
      if (name === "workflowView:activityRuntime") await held.check?.answered.promise;
      const value = answer(name, body?.args?.[0]);
      if (value === undefined) return await route.abort();
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    });
    await page.goto(origin);
    await page.evaluate((key) => sessionStorage.setItem(key, "first-account"), TOKEN);
    await page.goto(origin + path);
  });

  /** Reads the page while the session check that `start` causes is still waiting, then lets it be answered. */
  const readWhileChecking = Effect.fn(function* <A>(steps: { readonly start: () => Promise<unknown>; readonly read: () => Promise<A> }) {
    const check: SessionCheck = { started: Promise.withResolvers(), answered: Promise.withResolvers() };
    held.check = check;
    return yield* inBrowser("read the page during the session check", async () => {
      try {
        await steps.start();
        await check.started.promise;
        return await steps.read();
      } finally {
        delete held.check;
        check.answered.resolve();
      }
    });
  });
  return { page, pageErrors, authenticator, readWhileChecking };
});

/** What the person sees of the diagram, and whether it is still the drawing marked by `markDrawing`. */
const readDiagram = (page: Page) => page.locator(".jive-activity").evaluate((element) => {
  const host = element as HTMLElement & { opened?: boolean };
  const root = [...host.querySelectorAll("*")].map(child => child.shadowRoot).find(shadow => shadow !== null)!;
  const flow = root.querySelector<HTMLElement & { opened?: boolean }>(".flow:not(.measuring)");
  const box = root.querySelector(".canvas")!.getBoundingClientRect();
  return {
    samePage: host.opened === true,
    sameDrawing: flow?.opened === true,
    shown: box.width > 0 && box.height > 0,
    zoom: flow === null ? undefined : getComputedStyle(flow.parentElement!).transform,
    selectedLines: root.querySelectorAll(".wires .traced").length,
    fullscreen: root.querySelector("dialog.fullscreen[open]") !== null,
    top: Math.round(host.getBoundingClientRect().top),
  };
});

const leaveAndReturn = async (page: Page) => {
  await setForeground(page, false);
  await setForeground(page, true);
};

const markDrawing = (page: Page) => page.locator(".jive-activity").evaluate((element) => {
  const root = [...element.querySelectorAll("*")].map(child => child.shadowRoot).find(shadow => shadow !== null)!;
  Object.assign(element, { opened: true });
  Object.assign(root.querySelector(".flow:not(.measuring)")!, { opened: true });
});

test.each([{ view: "page" }, { view: "fullscreen" }] as const)("returning to a workflow leaves its $view in place while the session is checked", async ({ view }) => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { page, pageErrors, readWhileChecking } = yield* openSignedIn(`/organizations?name=${organization}&tab=workflows&workflow=${today.name}`);
    const before = yield* inBrowser("scroll to the diagram, zoom in and select a line", async () => {
      const diagram = page.locator(".jive-activity");
      await diagram.locator(".flow:not(.measuring) [data-step=judge]").waitFor();
      await diagram.getByText("0 running", { exact: true }).first().waitFor();
      const top = (await readDiagram(page)).top;
      await page.mouse.move(195, 320);
      await page.mouse.wheel(0, 60);
      await page.waitForFunction(({ element, top }) => element!.getBoundingClientRect().top < top, { element: await diagram.elementHandle(), top });
      await diagram.getByRole("button", { name: "Zoom in" }).click();
      const line = await diagram.locator(".canvas").evaluate((canvas) => {
        const root = canvas.getRootNode() as ShadowRoot;
        const box = canvas.getBoundingClientRect();
        for (const wire of canvas.querySelectorAll<SVGPathElement>(".flow:not(.measuring) .wires > path")) {
          for (const part of [0.2, 0.35, 0.5, 0.65, 0.8]) {
            const { x, y } = wire.getPointAtLength(wire.getTotalLength() * part).matrixTransform(wire.getScreenCTM()!);
            const inside = x > box.left + 8 && x < box.right - 8 && y > box.top + 8 && y < Math.min(box.bottom, innerHeight) - 8;
            if (inside && root.elementFromPoint(x, y)?.closest("button, .placed, .count") === null) return { x, y };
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

    const checking = yield* readWhileChecking({ start: () => leaveAndReturn(page), read: async () => {
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${evidence}/${view}-checking.png` });
      return { diagram: await readDiagram(page), spinners: await page.getByRole("progressbar").filter({ visible: true }).count() };
    } });
    const after = yield* inBrowser("read the page once the session is confirmed", async () => {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${evidence}/${view}-returned.png` });
      return await readDiagram(page);
    });
    expect(checking).toEqual({ diagram: before, spinners: 0 });
    expect(after).toEqual(before);
    expect(pageErrors).toEqual([]);
  })));
}, 60_000);

test("returning as another account opens that account's page without the first account's draft", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { page, pageErrors } = yield* openSignedIn("/organizations/new");
    const name = page.getByLabel("Name", { exact: true });
    yield* inBrowser("type a draft as the first account", async () => {
      await name.waitFor();
      await name.fill("first-account-draft");
    });
    yield* inBrowser("return with the second account's session", async () => {
      await setForeground(page, false);
      await page.evaluate((key) => sessionStorage.setItem(key, "second-account"), TOKEN);
      await setForeground(page, true);
    });
    yield* inBrowser("show an empty form to the second account", async () => {
      await page.waitForFunction(() => [...document.querySelectorAll("input")].every(input => input.value !== "first-account-draft"));
      await name.waitFor();
      expect(await name.inputValue()).toBe("");
    });
    expect(pageErrors).toEqual([]);
  })));
}, 30_000);

test("signing in over an open session never shows the first account's page", async () => {
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { page, pageErrors, authenticator, readWhileChecking } = yield* openSignedIn("/login?request=fixture&approval=fixture-secret");
    yield* inBrowser("give the browser the second account's passkey", async () => {
      const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      await authenticator.devtools.send("WebAuthn.addCredential", {
        authenticatorId: authenticator.id,
        credential: {
          credentialId: Buffer.from("second-passkey").toString("base64"), userHandle: Buffer.from("second").toString("base64"),
          privateKey: Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)).toString("base64"),
          isResidentCredential: true, rpId: "localhost", signCount: 0,
        },
      });
    });
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    yield* inBrowser("open the request signed in as the first account", () => approve.waitFor());
    const tabs = yield* readWhileChecking({
      start: () => approve.click(),
      read: async () => {
        await page.getByRole("progressbar").filter({ visible: true }).waitFor();
        return await page.getByRole("tab").count();
      },
    });
    expect(tabs).toBe(0);
    yield* inBrowser("open the second account", () => page.getByRole("tab", { name: "Sessions" }).waitFor());
    expect(yield* inBrowser("read the stored session", () => page.evaluate((key) => sessionStorage.getItem(key), TOKEN))).toBe("second-account");
    expect(pageErrors).toEqual([]);
  })));
}, 30_000);
