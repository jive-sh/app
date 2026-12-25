import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, activityRuntime } from "@jive-sh/workflow-platform";
import { Effect } from "effect";
import type { Page } from "playwright";
import { today } from "../../src/reviews/skillRefinement";
import { inBrowser, openWebsiteInBrowser } from "./browser";
import { setForeground } from "./foreground";
import { serveWebsite } from "./website";

export const TOKEN = "jive.session.token";
export const organization = "fixture-organization";
export const workflowPath = `/organizations?name=${organization}&tab=workflows&workflow=${today.name}`;
export const NOT_A_MEMBER = "This organization is unavailable to this account.";
const SESSION_ENDED = "The session token opens no live session. Sign in again.";

interface Call {
  readonly name: string;
  /** A live query's read, as against a one-time call over HTTP. */
  readonly subscription: boolean;
}
interface Hold {
  /** Resolves when the first matching call arrives. */
  readonly asked: Promise<void>;
  readonly release: () => void;
}

/** An access token as the organization's server gets one: Convex's client reads its lifetime to know when to ask again. */
const accessToken = ({ number, seconds, now }: { readonly number: number; readonly seconds: number; readonly now: number }) => {
  const iat = Math.floor(now / 1000);
  const claims = Buffer.from(JSON.stringify({ iat, exp: iat + seconds, number })).toString("base64url");
  return { token: `eyJhbGciOiJub25lIn0.${claims}.`, expiresAt: (iat + seconds) * 1000 };
};

/** Opens a page whose servers are answered here, each account by its own session token. */
export const openSignedIn = Effect.fn(function* (path: string) {
  const { origin } = yield* serveWebsite();
  const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
    origin, productionServerUrl: convexUrl, localServerUrl: origin, productionSiteUrl: convexSiteUrl, localSiteUrl: origin,
  });
  /** What the servers say now. A test changes it while the page is open. */
  const server = {
    offline: false, sessionEnded: false, refusesOrganization: false, leftOrganization: false, waiting: 0, tokenSeconds: 3_600, tokensAsked: 0,
    /** How far the clock has moved on while the page was suspended. */
    suspendedFor: 0,
  };
  const holds = new Set<{ readonly matches: (call: Call) => boolean; readonly ask: () => void; readonly released: Promise<void> }>();
  const hold = (matches: (call: Call) => boolean): Hold => {
    const asked = Promise.withResolvers<void>(), released = Promise.withResolvers<void>();
    const held = { matches, ask: asked.resolve, released: released.promise };
    holds.add(held);
    return { asked: asked.promise, release: () => { holds.delete(held); released.resolve(); } };
  };

  const budgets = { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 0 } };
  const answer = (name: string, args: { sessionToken?: string; asOf?: number } | undefined): unknown => {
    switch (name) {
      case "sessions:renew": return server.sessionEnded ? null : { username: args?.sessionToken, sessionExpiresAt: Date.now() + 3_600_000 };
      case "sessions:signOut": return null;
      case "accounts:me": return server.sessionEnded ? null : { username: args?.sessionToken, createdAt: 0, passkeys: [] };
      case "accounts:preferences": return { appearance: "light", tabStyle: "flat" };
      case "linkedDevices:list": return { activeWithinMs: 300_000, devices: [] };
      case "organizations:list": return server.leftOrganization ? [] : [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
      case "organizations:requiredResources": return [];
      case "organizationMemberships:list": return { role: "member", users: [] };
      case "organizations:accessToken": return accessToken({ number: ++server.tokensAsked, seconds: server.tokenSeconds, now: Date.now() + server.suspendedFor });
      case "connectors:groups": return { canConnect: false, categories: [] };
      case "workflowView:list": return [{ name: today.name, usesAgents: true, usesCode: false,
        registered: { version: "v1", queued: server.waiting, inSteps: 0, ends: [], budgets } }];
      case "workflowView:workflow": return { graph: today, version: "v1" };
      case "workflowView:activityRuntime": return activityRuntime({
        asOf: args?.asOf ?? Date.now(), workflow: activityOfGraph(today), running: [], queued: [], arrivals: [], attempts: [], completions: [],
      }, { metrics: "finished" });
      case "workflowView:counts": return { lines: [], steps: [], ends: [], budgets };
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
  /** Read from an organization's own server, which sees no one without an access token. */
  const ofOrganizationServer = (name: string) => /^(connectors|workflowView|workflows|proposals|workflowComments):/.test(name);

  yield* inBrowser("open the page signed in", async () => {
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
      const name: string = body?.path?.replace(".js:", ":") ?? "";
      const call = { name, subscription: request.headers()["x-jive-fixture-subscription"] === "true" };
      for (const held of [...holds].filter(({ matches }) => matches(call))) {
        held.ask();
        await held.released;
      }
      if (server.offline) {
        if (name === "organizations:accessToken") server.tokensAsked++;
        return await route.abort();
      }
      const refuse = (reason: string) => route.fulfill({ status: 200, headers, json: { status: "error", errorData: reason, errorMessage: reason, logLines: [] } });
      if (server.sessionEnded && name === "organizations:list") return await refuse(SESSION_ENDED);
      if ((server.refusesOrganization || server.leftOrganization) && name === "organizations:accessToken") return await refuse(NOT_A_MEMBER);
      if (ofOrganizationServer(name) && request.headers()["x-jive-fixture-token"] === undefined) return await refuse("Not a member");
      const value = answer(name, body?.args?.[0]);
      if (value === undefined) return await route.abort();
      await route.fulfill({ status: 200, headers, json: { status: "success", value, logLines: [] } });
    });
    await page.goto(origin);
    await page.evaluate((key) => sessionStorage.setItem(key, "first-account"), TOKEN);
    await page.goto(origin + path);
  });

  const connection = (event: "drop" | "offline" | "online") => page.evaluate((name) => { window.dispatchEvent(new Event("fixture-" + name)); }, event);
  return {
    page, pageErrors, authenticator, server, hold,
    /** Closes every connection. Convex's client opens new ones by itself, as after a real drop. */
    dropConnections: () => connection("drop"),
    goOffline: async () => { server.offline = true; await connection("offline"); },
    goOnline: async () => { server.offline = false; await connection("online"); },
    /** Suspends the page for this long: its clock moves on, none of its timers ran, and its connections are gone. */
    suspend: async (milliseconds: number) => {
      server.suspendedFor += milliseconds;
      await page.evaluate((detail) => { window.dispatchEvent(new CustomEvent("fixture-suspended", { detail })); }, milliseconds);
      await connection("drop");
    },
    /** What reached the organization's server without a valid token. */
    untrustedMessages: () => page.evaluate(() => Reflect.get(window, "fixtureUntrusted") as string[]),
  };
});

export const leaveAndReturn = async (page: Page) => {
  await setForeground(page, false);
  await setForeground(page, true);
};

export const awaitDiagram = async (page: Page) => {
  const diagram = page.locator(".jive-activity");
  await diagram.locator(".flow:not(.measuring) [data-step=judge]").waitFor();
  await diagram.getByText("0 running", { exact: true }).first().waitFor();
};

const PAGE = `[role="group"][aria-label="Workflow ${today.name}"]`;

/** Marks the workflow's page, its diagram and the drawing in it, so a later read tells whether they are still the same elements. */
export const markPage = (page: Page) => page.evaluate((selector) => {
  const host = document.querySelector(".jive-activity")!;
  const root = [...host.querySelectorAll("*")].map(child => child.shadowRoot).find(shadow => shadow !== null)!;
  for (const element of [document.querySelector(selector)!, host, root.querySelector(".flow:not(.measuring)")!]) Object.assign(element, { opened: true });
}, PAGE);

/** What the person sees, and which of the marked elements are still there. */
export const readPage = (page: Page) => page.evaluate((selector) => {
  const opened = (element: Element | null | undefined) => (element as (Element & { opened?: boolean }) | null | undefined)?.opened === true;
  const host = document.querySelector(".jive-activity");
  const root = [...host?.querySelectorAll("*") ?? []].map(child => child.shadowRoot).find(shadow => shadow !== null);
  const box = root?.querySelector(".canvas")?.getBoundingClientRect();
  return {
    samePage: opened(document.querySelector(selector)),
    sameDiagram: opened(host),
    sameDrawing: opened(root?.querySelector(".flow:not(.measuring)")),
    shown: box !== undefined && box.width > 0 && box.height > 0,
    spinners: [...document.querySelectorAll('[role="progressbar"]')].filter(spinner => spinner.checkVisibility()).length,
  };
}, PAGE);

export const UNTOUCHED = { samePage: true, sameDiagram: true, sameDrawing: true, shown: true, spinners: 0 };
