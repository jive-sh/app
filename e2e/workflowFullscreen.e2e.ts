import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, finishedActivityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { mkdirSync } from "node:fs";
import type { Locator, Page } from "playwright";
import { proposed, today } from "../src/reviews/skillRefinement";
import { clickInDiagram, panTo, viewportOf } from "./support/activityCanvas";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { playServers, type ServerCall, UNREACHABLE } from "./support/playServers";
import { boxOf, handleOf } from "./support/read";
import { serveWebsite } from "./support/website";
import { memberModels, withAgentModels } from "./support/workflowModels";
import { ABSENT } from "../src/testDoubles/absent";
import { textArg } from "./support/postedCall";

/** Fullscreen ends only at its exit button. Whatever a tap opens is read, used and closed over the diagram. */
const organization = "fixture-organization";
const evidence = ".e2e/workflow-fullscreen";
const budgets = { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 0 } };
const child: WorkflowGraph = { ...proposed, name: "installSkill" };
const parent: WorkflowGraph = withAgentModels({
  ...today,
  steps: today.steps.map((step) =>
    step.id === "judge"
      ? { ...step, activity: { title: "Judge", description: "", effects: [{ op: "action" as const, resource: "worker", name: "archiveResult" }] } }
      : step.id === "install"
        ? { ...step, kind: "workflow" as const, workflow: { name: child.name } }
        : step,
  ),
});

const openWorkflow = Effect.fn(function* ({ width, height }: { readonly width: number; readonly height: number }) {
  const { origin } = yield* serveWebsite();
  const { page, pageErrors } = yield* openWebsiteInBrowser({
    origin,
    productionServerUrl: convexUrl,
    localServerUrl: origin,
    productionSiteUrl: convexSiteUrl,
    localSiteUrl: origin,
  });
  const childGraph = Promise.withResolvers<void>();
  const sent: string[] = [];
  const answer = async (call: ServerCall): Promise<unknown> => {
    const graph = textArg(call, "workflow") === child.name ? child : parent;
    switch (call.name) {
      case "sessions:renew":
        return { username: "fixture", sessionExpiresAt: Date.now() + 3_600_000 };
      case "accounts:me":
        return { username: "fixture", createdAt: 0, passkeys: [] };
      case "accounts:preferences":
        return { appearance: "light", tabStyle: "flat" };
      case "linkedDevices:list":
        return { activeWithinMs: 300_000, devices: [] };
      case "organizations:list":
        return [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
      case "organizations:accessToken":
        return { token: "fixture-member", expiresAt: Date.now() + 3_600_000 };
      case "connectors:groups":
        return { canConnect: false, categories: [] };
      case "workflowView:list":
        return [{ name: parent.name, usesAgents: true, usesCode: false, registered: { version: "v1", queued: 0, inSteps: 1, ends: [], budgets } }];
      case "workflowView:workflow":
        if (graph === child) await childGraph.promise;
        return { graph, version: "v1" };
      case "workflowView:activityRuntime": {
        const { asOf: asked } = call.args;
        const asOf = typeof asked === "number" ? asked : Date.now();
        return finishedActivityRuntime(
          {
            asOf,
            workflow: activityOfGraph(graph),
            queued: [],
            arrivals: [],
            attempts: [],
            completions: [],
            ...Option.match(Option.fromUndefinedOr(graph.modelGroups), { onNone: () => ({}), onSome: () => ({ modelGroups: memberModels(graph) }) }),
            running: graph === parent ? [{ id: "task", step: "judge", title: "Compare the replies", since: asOf - 3000 }] : [],
          },
          { localCounts: "available" },
        );
      }
      case "workflowView:counts":
        return { lines: [], steps: [], ends: [], budgets };
      case "workflowView:workflowPause":
        return false;
      case "workflowView:spendingLimit":
        return { limit: ABSENT, reading: ABSENT, failedSince: ABSENT, holds: false };
      case "workflowView:stepRuns":
      case "workflowView:tasksAt":
        return { page: [], isDone: true, continueCursor: "" };
      case "workflowView:stepStats":
        return { calls: 0, running: 0, failed: 0, tasks: 0, endStates: [], filesWritten: 0, perTask: { wallSeconds: { median: 0 } } };
      case "workflows:requirements":
      case "proposals:list":
      case "workflowComments:list":
        return [];
      case "workflowComments:add":
        sent.push(textArg(call, "text"));
        return { comment: "sent" };
      default:
        return UNREACHABLE;
    }
  };
  yield* inBrowser("open the workflow", async () => {
    mkdirSync(evidence, { recursive: true });
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "fullscreen-fixture"));
    await playServers(page, { origin, answer });
    await page.goto(origin + "/organizations?name=" + organization + "&tab=workflows");
    await page.getByRole("button", { name: new RegExp("^Open " + parent.name) }).click();
    await page.locator(".jive-activity [data-step=judge]").getByText("1 running", { exact: true }).waitFor();
  });
  return { origin, page, pageErrors, childGraph, sent };
});

/** The control really is on top and can be pressed, not only present in the page. */
const onTop = (control: Locator) => control.evaluate((element) => window.inPage.isOnTop(element));

/** Whether keyboard focus is in the fullscreen diagram or what is drawn over it. */
const focusInside = (page: Page) =>
  page.evaluate(() => {
    const { all, pick } = window.inPage;
    const host = pick(Element, ".jive-activity > div");
    const focused = all(Element, ":focus");
    return focused.every((element) => host.contains(element));
  });

test.each([
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
])(
  "only the exit button leaves fullscreen at $width px",
  async (size) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { page, pageErrors, childGraph, sent } = yield* openWorkflow(size);
          yield* inBrowser("use everything in a fullscreen workflow", async () => {
            const shot = (frame: string) => page.screenshot({ path: `${evidence}/${size.width}-${frame}.png` });
            const activity = page.locator(".jive-activity");
            const canvas = activity.locator(".canvas");
            const flow = canvas.locator(".stage > .flow");
            const judge = flow.locator("[data-step=judge]");
            const exit = activity.getByRole("button", { name: "Exit fullscreen" });
            const expand = activity.getByRole("button", { name: "Expand workflow" });
            const comments = page.getByRole("dialog", { name: /^Comments on/ });
            await activity.getByRole("button", { name: "Zoom in" }).click();
            await expand.click();
            const stays = async (after: string) => {
              expect({ after, fullscreen: await activity.locator("dialog.fullscreen[open]").count() }).toEqual({ after, fullscreen: 1 });
              const frame = await boxOf(canvas);
              expect(frame.width).toBeGreaterThan(size.width - 4);
              expect(await onTop(exit)).toBe(true);
              expect((await viewportOf(canvas)).scale).toBeCloseTo(1.25, 2);
            };
            await stays("expanding");

            for (const [name, icon] of Object.entries({
              trigger: flow.locator(".trigger").first(),
              kind: judge.locator(".kind"),
              models: judge.locator(".model-stack .model[data-active=true]"),
              effect: judge.locator(".effect").first(),
            })) {
              await clickInDiagram(icon);
              await activity.getByRole("tooltip").waitFor();
              await stays(name);
              await page.keyboard.press("Escape");
              await activity.getByRole("tooltip").waitFor({ state: "hidden" });
              await stays("closing " + name);
            }
            await clickInDiagram(judge.getByText("1 running", { exact: true }));
            const tasks = activity.locator("#tasks[open]");
            await tasks.getByText("Compare the replies").waitFor();
            expect(await activity.locator("dialog.fullscreen[open]").count()).toBe(1);
            await page.keyboard.press("Escape");
            await tasks.waitFor({ state: "hidden" });
            await stays("closing the task list");

            for (const [name, target] of Object.entries({
              outcome: judge.locator(".outcome").first(),
              label: flow.locator(".count[data-edge] > .guard").first(),
              start: flow.locator('[data-key^="event:"] .start').first(),
              end: flow.locator('[data-key^="end:"] .end').first(),
              comment: judge.locator(".comment"),
              task: judge.locator(".copy"),
            })) {
              await clickInDiagram(target);
              await comments.waitFor();
              // A screen reader starts reading what opened: the layer drawn over the diagram has the focus, not the diagram under it.
              expect({ name, focused: await comments.evaluate((sheet) => sheet.matches("[tabindex='-1']:focus *")) }).toEqual({ name, focused: true });
              await stays(name);
              const before = await viewportOf(canvas);
              const close = comments.getByRole("button", { name: "Close comments" });
              expect({ name, onTop: await onTop(close) }).toEqual({ name, onTop: true });
              const box = await boxOf(comments);
              expect(Math.round(box.x + box.width)).toBe(size.width);
              expect(Math.round(box.y + box.height)).toBe(size.height);
              if (name === "outcome") await close.click();
              else await page.keyboard.press("Escape");
              await comments.waitFor({ state: "detached" });
              await stays("closing " + name);
              expect(await viewportOf(canvas)).toEqual(before);
            }
            // Focus goes into the comments and back to the task. Nothing behind the diagram can take it.
            expect(await judge.locator(".copy").evaluate((task) => task.matches(":focus"))).toBe(true);
            await judge.locator(".copy").press("Enter");
            const draft = comments.getByRole("textbox", { name: "New comment" });
            await draft.fill("Which example decides?");
            await shot("comments");
            await comments.getByRole("button", { name: "Send" }).click();
            await page.waitForFunction((box) => box instanceof HTMLTextAreaElement && box.value === "", await handleOf(draft));
            expect(sent).toEqual(["Which example decides?"]);
            for (let press = 0; press < 40; press++) {
              await page.keyboard.press("Tab");
              expect(await focusInside(page)).toBe(true);
            }
            await comments.getByRole("button", { name: "Close comments" }).click();

            const wire = flow.locator(".wires > path").first();
            // A straight SVG segment has a zero-width or zero-height box. Its stroke still takes a click.
            await panTo(wire, "attached");
            const point = await wire.evaluate((path) => {
              if (!(path instanceof SVGPathElement) || path.getTotalLength() === 0) throw new Error("The wire has no length");
              return window.inPage.along(path, 0.5);
            });
            await page.mouse.click(point.x, point.y);
            await flow.locator(".wires > .traced").first().waitFor({ state: "attached" });
            await stays("a line");
            await page.keyboard.press("Escape");
            await page.keyboard.press("Escape");
            await stays("Escape with nothing open");

            // The sub-workflow replaces the diagram. The page never shows in between, even while it loads.
            await clickInDiagram(flow.locator("[data-step=install] .copy"));
            const loading = page.getByRole("dialog", { name: "Loading workflow" });
            await loading.waitFor();
            await page.keyboard.press("Escape");
            expect(await loading.isVisible()).toBe(true);
            childGraph.resolve();
            const path = page.getByRole("navigation", { name: "Workflows shown" });
            await path.getByText(/› Install$/).waitFor();
            await flow.locator(".activity").first().waitFor();
            expect(await activity.locator("dialog.fullscreen[open]").count()).toBe(1);
            expect(await onTop(path.getByRole("button"))).toBe(true);
            await shot("sub-workflow");
            await clickInDiagram(flow.locator(".activity .copy").first());
            await comments.waitFor();
            await comments.getByRole("button", { name: "Close comments" }).click();
            await path.getByRole("button", { name: /Back to/ }).click();
            await judge.waitFor();
            await path.waitFor({ state: "detached" });
            expect(await activity.locator("dialog.fullscreen[open]").count()).toBe(1);

            // Leaving keeps what was typed, and the page comes back whole.
            await clickInDiagram(judge.locator(".copy"));
            await draft.fill("Unsent");
            await exit.click();
            await activity.locator("dialog.fullscreen").waitFor({ state: "hidden" });
            expect(await draft.inputValue()).toBe("Unsent");
            await comments.getByRole("button", { name: "Close comments" }).click();
            await expand.click();
            await exit.waitFor();
            await page.getByRole("tab", { name: "Connectors", exact: true }).evaluate((tab) => {
              if (tab instanceof HTMLElement) tab.click();
            });
            await activity.waitFor({ state: "detached" });
            expect(await page.locator("dialog[open]").count()).toBe(0);
            await page.getByRole("tab", { name: "Workflows", exact: true }).click();
            expect(pageErrors).toEqual([]);
          });
        }),
      ),
    );
  },
  120_000,
);

test("a signed-out review keeps fullscreen through a tap and a sub-workflow", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { origin } = yield* serveWebsite();
        const { page, pageErrors } = yield* openWebsiteInBrowser({
          origin,
          productionServerUrl: convexUrl,
          localServerUrl: origin,
          productionSiteUrl: convexSiteUrl,
          localSiteUrl: origin,
        });
        yield* inBrowser("tap a task and open a sub-workflow", async () => {
          mkdirSync(evidence, { recursive: true });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.goto(origin + "/review/skill-refinement");
          const activity = page.locator(".jive-activity");
          const flow = activity.locator(".stage > .flow");
          await flow.locator("[data-step=judge]").waitFor();
          await activity.getByRole("button", { name: "Expand workflow" }).click();
          const fullscreen = activity.locator("dialog.fullscreen[open]");
          const tapped = page.getByRole("region", { name: "Tapped element" });
          await clickInDiagram(flow.locator("[data-step=judge] .copy"));
          await tapped.getByText("Step: Judge", { exact: true }).waitFor();
          expect(await onTop(tapped.getByRole("link"))).toBe(true);
          await tapped.getByRole("button", { name: "Close", exact: true }).click();
          expect(await fullscreen.count()).toBe(1);
          await clickInDiagram(flow.locator("[data-step=draft] .copy"));
          const back = page.getByRole("button", { name: "Back to Skill refinement" });
          await back.waitFor();
          await flow.locator("[data-step=write]").waitFor();
          expect(await fullscreen.count()).toBe(1);
          expect(await onTop(back)).toBe(true);
          await page.screenshot({ path: `${evidence}/review-sub-workflow.png` });
          await back.click();
          await flow.locator("[data-step=judge]").waitFor();
          expect(await fullscreen.count()).toBe(1);
          await activity.getByRole("button", { name: "Exit fullscreen" }).click();
          expect(await fullscreen.count()).toBe(0);
        });
        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);
