import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, finishedActivityRuntime, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { mkdirSync } from "node:fs";
import type { CDPSession, Locator } from "playwright";
import { deriveOrgSessionToken } from "../src/convex/orgSessionToken";
import { ABSENT, orAbsent } from "../src/testDoubles/absent";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { checkOutcomes, checkEntry, checkLinkedPanes, checkTapKeepsPanes, clickInDiagram, dragUp, panTo, viewportOf } from "./support/activityCanvas";
import { proposed, proposedDraft, today } from "../src/reviews/skillRefinement";
import { JUDGE_STATS, NO_SPEND, NO_STATS, stepRunsAt, type StepStats } from "./support/stepAnswers";
import { memberModels, withAgentModels } from "./support/workflowModels";
import { answerActivity } from "./support/activityReads";
import { fail, playServers, UNREACHABLE } from "./support/playServers";
import { serveWebsite } from "./support/website";
import type { WorkflowResourceUse } from "../src/organizationWorkflowView";
import { boxOf, getAttribute, handleOf, textOf, windowOf } from "./support/read";
import { textArg } from "./support/postedCall";

/** Each version's description, which heads the page once; computeCheck's is blank, so it shows none. */
const descriptions = {
  today: "Turns one piece of feedback into a tested change to a skill.",
  proposed: "Turns one piece of feedback into a skill change that beats today's skill in a judged comparison.",
  draft: "Writes the changed skill and checks every case it names.",
};
/** What a page asks of its tasks: a server with the newer reads, and one from before them, which it finds out by asking. */
const NEWER_READS = ["workflowView:activityFinished", "workflowView:activityNow"];
const OLDER_READS = ["workflowView:activityNow", "workflowView:activityRuntime"];
const withoutRetries = ({ retries: _, ...step }: WorkflowGraph["steps"][number]): WorkflowGraph["steps"][number] => step;
const graphs = {
  today: withAgentModels({
    ...today,
    description: descriptions.today,
    // In this comparison the proposal adds a failure exit, so AB gains a decision.
    lines: today.lines.filter((line) => line.id !== "step.ab.failed>end.failed"),
    steps: today.steps.map((step) =>
      step.id === "judge"
        ? {
            ...step,
            activity: {
              title: "Judge",
              description: "",
              question:
                "Did a candidate beat the current skill on every example in the comparison, or should we draft another candidate and run the examples again?",
            },
          }
        : step.id === "ab"
          ? withoutRetries({ ...step, endStates: ["written"] })
          : step,
    ),
  }),
  proposed: withAgentModels({
    ...proposed,
    description: descriptions.proposed,
    retention: { days: 14 },
    lines: [
      ...proposed.lines,
      {
        id: "step.judge.review expired>end.failed",
        from: { step: "judge", endState: "review expired" },
        to: { end: "failed" },
      },
    ],
    steps: proposed.steps.map((step) =>
      step.id === "judge"
        ? {
            ...step,
            endStates: [...step.endStates, "review expired"],
            retention: { days: 30 },
          }
        : step.id === "ab"
          ? { ...step, retention: { keepAtLeastRuns: 500 } }
          : step,
    ),
  }),
  draft: {
    ...proposedDraft,
    description: descriptions.draft,
    steps: proposedDraft.steps.map((step) =>
      step.id === "verifyCase" ? { ...step, kind: "workflow" as const, workflow: { name: "verifyCaseWorkflow" } } : step,
    ),
  },
};
const computeCheck: WorkflowGraph = {
  name: "computeCheck",
  description: " \n ",
  events: [{ id: "arrives", kind: "timer", everyMs: 60_000 }],
  resources: { classifier: { provider: "classifier", type: "classifier", permissions: ["classify"] } },
  modelGroups: { review: { kind: "decision", title: "Review", choices: [{ resource: "classifier", model: "Jev" }] } },
  steps: [
    {
      id: "check",
      kind: "code",
      endStates: ["checked"],
      modelGroup: "review",
      access: { services: [], resources: ["classifier"] },
      activity: { title: "Check", description: "Classify the result.", kind: "decision" },
    },
    { id: "confirm", kind: "workflow", workflow: { name: "workerCheck" }, endStates: ["confirmed"] },
  ],
  endStates: ["done"],
  lines: [
    { id: "arrive", from: { event: "arrives" }, to: { step: "check" } },
    { id: "confirm", from: { step: "check", endState: "checked" }, to: { step: "confirm" } },
    { id: "finish", from: { step: "confirm", endState: "confirmed" }, to: { end: "done" } },
  ],
  budgets: { agents: 0, cpu: 1 },
};
const childCheck = (name: string): WorkflowGraph => ({
  name,
  budgets: computeCheck.budgets,
  endStates: computeCheck.endStates,
  events: [{ id: "arrives", kind: "task", source: { resource: "worker", eventTypes: ["ready"] } }],
  steps: [
    {
      id: "recordResult",
      kind: "code",
      endStates: ["recorded"],
      activity: {
        title: "Record result",
        description: "Keep a result for the next check.",
        effects: [{ op: "action", resource: "worker", name: "archiveResult" }],
      },
    },
  ],
  lines: [
    { id: "arrive", from: { event: "arrives" }, to: { step: "recordResult" } },
    { id: "finish", from: { step: "recordResult", endState: "recorded" }, to: { end: "done" } },
  ],
});
const workerCheck: WorkflowGraph = { ...childCheck("workerCheck"), retention: { days: 1, keepAtLeastRuns: 1 } };
const verifyCaseWorkflow = childCheck("verifyCaseWorkflow");

/**
 * The Workflows tab against a fixture organization whose own server (here the same fixture as Jive's, since the page
 * reaches both by address) installs skill refinement as it runs today and keeps the proposed version beside it: the list
 * with its counts, the live diagram, the proposed one with its differences marked, and a comment posted on a step.
 */
const name = "jive-sh";
const ref = "mock/skill-refinement-proposed";
const readBudgets = Schema.decodeUnknownSync(Schema.Struct({ budgets: Schema.Struct({ agents: Schema.Number, cpu: Schema.Number }) }));
const readVersion = Schema.decodeUnknownSync(
  Schema.Struct({
    version: Schema.Union([Schema.Struct({ kind: Schema.Literal("current") }), Schema.Struct({ kind: Schema.Literal("proposal"), ref: Schema.String })]),
  }),
);
/** The version of a workflow that a call about its comments names: `current`, or a proposal's ref. */
const versionOf = (args: unknown): string => {
  const { version } = readVersion(args);
  return version.kind === "current" ? version.kind : version.ref;
};
const writtenStats: StepStats = {
  ...NO_STATS,
  calls: 1,
  tasks: 1,
  endStates: [{ endState: "written", runs: 1 }],
  filesWritten: 4,
};
const refinementStats: Readonly<Record<string, StepStats>> = { ab: writtenStats, judge: JUDGE_STATS };
const counts = {
  lines: [],
  steps: [{ step: "judge", tasks: 2 }],
  ends: [{ end: "installed", tasks: 8 }],
  budgets: { agents: { inUse: 1, limit: 3 }, cpu: { inUse: 0, limit: 0 } },
};
async function closeComments(dialog: Locator) {
  await dialog.getByRole("button", { name: "Close comments" }).click();
  await dialog.waitFor({ state: "detached" });
  await dialog.page().waitForURL((url) => !url.searchParams.has("element"));
}

/** What an element is called to a screen reader. */
const labelOf = async (target: Locator) => Option.getOrThrow(await getAttribute(target, "aria-label"));

async function checkStaticModels(activity: Locator) {
  const panels = activity.locator(".canvas + .model-panels");
  await panels.getByText("Connector unavailable", { exact: true }).first().waitFor();
  expect(await textOf(panels)).not.toMatch(/First account|Second account|62\.5%/);
  expect(await activity.locator(".model[data-active=true], .model-choice[aria-current=true]").count()).toBe(0);
  expect(await labelOf(activity.locator(".flow:not(.measuring) .model-stack .model").first())).toContain("Active choice unknown");
}

async function checkModelDetails({
  activity,
  card,
  shot,
  devtools,
}: {
  activity: Locator;
  card: Locator;
  shot: (frame: string) => Promise<unknown>;
  devtools: CDPSession;
}) {
  const panels = activity.locator(".canvas + .model-panels");
  for (const name of ["Model groups", "Step assignments"]) {
    await panels.getByRole("region", { name, exact: true }).getByRole("heading", { name, exact: true }).waitFor();
  }
  expect(await panels.locator("button, select, input, textarea, a, [tabindex], [contenteditable], [draggable=true]").count()).toBe(0);
  expect(
    await panels.evaluate((root) =>
      [root, ...Array.from(root.querySelectorAll("h2, h3, li, .model-identity"))].every(
        (row) => row.scrollWidth <= row.clientWidth + 1 && row.getBoundingClientRect().height > 0,
      ),
    ),
  ).toBe(true);
  expect(
    await panels.locator("h2, h3").evaluateAll((headings) =>
      headings.every((heading) => {
        const style = getComputedStyle(heading);
        return (
          parseFloat(style.fontSize) >= 13 &&
          Number(style.fontWeight) >= 600 &&
          style.color !== getComputedStyle(window.inPage.around(heading, ".editor")).backgroundColor
        );
      }),
    ),
  ).toBe(true);
  const group = panels.locator("#model-groups .model-group");
  expect(await textOf(group.locator("h3"))).toBe("Writing");
  const choices = group.locator(".model-choice");
  expect(await choices.locator(".model-rank").allTextContents()).toEqual(["1", "2"]);
  expect(await choices.locator(".model-name").allTextContents()).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
  expect(await choices.locator(".model-connector").allTextContents()).toEqual(["First account", "Second account"]);
  expect(await choices.locator(".model-allowance").allTextContents()).toEqual([
    "5h · 0% remaining\n7d · Unavailable",
    "5h · 62.5% remaining\n7d · 80% remaining",
  ]);
  expect(await group.locator('[aria-current="true"] .model-connector').allTextContents()).toEqual(["Second account"]);
  const assigned = panels.locator("#step-assignments .step-assignment").filter({ has: activity.page().getByText("Judge", { exact: true }) });
  expect(await textOf(assigned.locator(".step-kind"))).toBe("Agentic");
  expect(await textOf(assigned.locator(".assigned-group"))).toBe("Writing");
  expect(await textOf(assigned.locator(".model-connector"))).toBe("Second account");
  expect(await textOf(assigned.locator(".model-name"))).toBe("claude-opus-5-5");
  expect(await textOf(activity.locator("#definition pre"))).not.toMatch(/First account|Second account|primaryInference|backupInference|remainingPercent/);

  const kind = card.locator(".badges > button.kind");
  const stack = card.locator(".badges > .model-stack");
  const models = stack.locator("button.model");
  const canvas = activity.locator(".canvas");
  const label = card.locator(".badges > .model-group-label");
  expect(await textOf(label)).toBe("Writing");
  const groupLabel = await boxOf(label);
  expect(groupLabel.y + groupLabel.height).toBeLessThanOrEqual((await boxOf(stack)).y);
  expect(await stack.count()).toBe(1);
  expect(await models.count()).toBe(2);
  expect(await getAttribute(models.first(), "data-active")).toEqual(Option.none());
  expect(await getAttribute(models.last(), "data-active")).toEqual(Option.some("true"));
  // The active account omits its icon. Its task badge must draw the same Claude glyph as the explicit one.
  const glyphs = await models
    .locator('.glyph[data-symbol="anthropic"] > svg > path')
    .evaluateAll((paths) => paths.map((path) => ({ drawing: window.inPage.attribute(path, "d"), isShown: path.getBoundingClientRect().width > 0 })));
  expect(glyphs).toHaveLength(2);
  expect(glyphs.slice(1).every(({ isShown }) => isShown)).toBe(true);
  expect(new Set(glyphs.map(({ drawing }) => drawing)).size).toBe(1);
  expect(glyphs.some(({ drawing }) => drawing === "")).toBe(false);
  expect(
    await card.evaluate((node) => {
      const { pick } = window.inPage;
      const boundsOf = (selector: string) => pick(Element, selector, node).getBoundingClientRect();
      const [first, second] = [boundsOf(".model"), boundsOf(".model ~ .model")];
      const title = boundsOf(".copy .name");
      const comment = boundsOf(".comment");
      const task = node.getBoundingClientRect();
      return (
        first.right < title.left &&
        first.top < second.top &&
        first.bottom > second.top &&
        first.width < second.width &&
        second.bottom < comment.top &&
        [first, second].every((logo) => Math.abs(logo.left + logo.width / 2 - task.left) < 1)
      );
    }),
  ).toBe(true);
  const hint = activity.getByRole("tooltip");
  await panTo(kind);
  await kind.hover();
  await hint.getByText("Agentic work", { exact: true }).waitFor();
  const geometry = () =>
    models.evaluateAll((icons) =>
      icons.map((icon) => ({
        top: Math.round(icon.getBoundingClientRect().top - window.inPage.around(icon, ".model-stack").getBoundingClientRect().top),
        size: Math.round(icon.getBoundingClientRect().width),
        dot: getComputedStyle(icon, "::after").content !== "none",
      })),
    );
  const original = await geometry();
  const initial = await viewportOf(canvas);
  expect(original.map(({ dot }) => dot)).toEqual([false, true]);
  const checkSelection = async (index: number) => {
    expect(await getAttribute(models.nth(index), "aria-describedby")).toEqual(Option.some("hint"));
    expect(await stack.locator(".model[aria-describedby=hint]").count()).toBe(1);
    expect(await geometry()).toEqual(original);
    expect(await viewportOf(canvas)).toEqual(initial);
    expect(await models.evaluateAll((icons) => icons.map((icon) => icon.matches("[data-active=true]")))).toEqual([false, true]);
    expect(await stack.evaluate((group) => [getComputedStyle(group).boxShadow, getComputedStyle(group).outlineStyle])).toEqual(["none", "none"]);
    const layers = await models.evaluateAll((icons) => icons.map((icon) => Number(getComputedStyle(icon).zIndex)));
    expect(layers.indexOf(Math.max(...layers))).toBe(index);
    expect(new Set(layers).size).toBe(2);
    expect(await textOf(hint.locator("strong").first())).toBe("2 models");
    expect(await textOf(hint)).not.toContain("Writing");
    expect(await textOf(hint)).toContain(index === 0 ? "First account" : "Second account");
    expect(await textOf(hint)).not.toContain(index === 0 ? "Second account" : "First account");
    expect(await hint.locator(".usage-window").count()).toBe(2);
    expect(await hint.locator(".usage-percent").allTextContents()).toEqual(index === 0 ? ["100%", "Unknown"] : ["37.5%", "20%"]);
  };
  await models.first().hover();
  await checkSelection(0);
  expect(await hint.locator(".usage-fill").count()).toBe(1);
  const [panel, icons] = [await boxOf(hint), await boxOf(stack)];
  expect(panel.x + panel.width <= icons.x || panel.x >= icons.x + icons.width || panel.y + panel.height <= icons.y || panel.y >= icons.y + icons.height).toBe(
    true,
  );
  expect(await hint.locator(".subscription-usage").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await models.last().hover();
  await checkSelection(1);
  expect(await hint.locator(".usage-tick").count()).toBe(1);
  const weekly = hint.locator(".usage-track").last();
  const track = await boxOf(weekly);
  const tick = await boxOf(weekly.locator(".usage-tick"));
  expect((await boxOf(weekly.locator(".usage-fill"))).width / track.width).toBeCloseTo(0.2, 2);
  expect((tick.x + tick.width / 2 - track.x) / track.width).toBeCloseTo(90 / 168, 2);
  expect(await textOf(hint.locator(".usage-now"))).toContain("day 4 of 7");
  expect(await textOf(hint)).toContain("3d 6h");
  await kind.press("Tab");
  expect(await models.first().evaluate((button) => button.matches(":focus-visible"))).toBe(true);
  await checkSelection(0);
  await models.first().press("Tab");
  await checkSelection(1);
  await models.last().press("Enter");
  await checkSelection(1);
  await models.first().hover();
  await checkSelection(0);
  await activity.page().mouse.move(0, 0);
  await checkSelection(1);
  await models.last().press("Escape");
  await hint.waitFor({ state: "hidden" });
  await models.last().click();
  await models.first().hover();
  expect(await textOf(hint)).toContain("First account");
  await activity.page().mouse.move(0, 0);
  expect(await textOf(hint)).toContain("Second account");
  await shot("active-model");
  expect(await activity.locator(".wires > .traced").count()).toBe(0);
  expect(
    await activity
      .page()
      .getByRole("dialog", { name: /Comments on/ })
      .count(),
  ).toBe(0);
  await activity.page().keyboard.press("Escape");
  await hint.waitFor({ state: "hidden" });
  const page = activity.page();
  const size = windowOf(page);
  if (size.width === 390) {
    // Tapping another chip switches subscriptions. Panning from the tooltip keeps it attached.
    await activity.getByRole("button", { name: "Expand workflow" }).click();
    await page.setViewportSize({ width: size.width, height: 300 });
    const out = activity.getByRole("button", { name: "Zoom out" });
    for (let i = 0; i < 3; i++) await out.click();
    await panTo(stack);
    const touch = async (from: Locator, dy: number) => {
      const point = await from.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      try {
        await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        for (const part of dy ? [dy / 2, dy] : []) {
          await devtools.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: point.x, y: point.y + part }] });
        }
        await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally {
        await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      }
    };
    const zoomed = await viewportOf(canvas);
    await touch(models.first(), 0);
    await hint.locator(".usage-plan", { hasText: "First account" }).waitFor();
    expect(await viewportOf(canvas)).toEqual(zoomed);
    await touch(models.last(), 0);
    await hint.locator(".usage-plan", { hasText: "Second account" }).waitFor();
    await page.waitForFunction(
      (node) => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
      },
      await handleOf(hint),
    );
    expect(await viewportOf(canvas)).toEqual(zoomed);
    await shot("model-stack-touch");
    const offset = async () => {
      const [panel, icons] = [await boxOf(hint), await boxOf(stack)];
      return { x: Math.round(panel.x + panel.width - icons.x), y: Math.round(panel.y - icons.y), top: panel.y };
    };
    const opened = await offset();
    await touch(hint.locator(":scope > strong"), -24);
    const panned = await offset();
    expect({ x: panned.x, y: panned.y }).toEqual({ x: opened.x, y: opened.y });
    expect(panned.top - opened.top).toBeCloseTo(-24, 0);
    await activity.getByRole("button", { name: "Reset zoom" }).click();
    await activity.getByRole("button", { name: "Exit fullscreen" }).click();
    expect(await hint.isVisible()).toBe(true);
    await page.keyboard.press("Escape");
    await hint.waitFor({ state: "hidden" });
    await page.setViewportSize(size);
  }
  await panels.evaluate((element) => element.scrollIntoView({ block: "center" }));
}

const views = [
  { width: 390, height: 844, scheme: "light", installed: true },
  { width: 390, height: 844, scheme: "dark", installed: true },
  { width: 1280, height: 800, scheme: "light", installed: true },
  { width: 1280, height: 800, scheme: "dark", installed: true },
  { width: 390, height: 844, scheme: "light", installed: false },
  { width: 1280, height: 800, scheme: "dark", installed: false },
] as const;

test.each(views)(
  "workflow page at $width px, $scheme, installed: $installed",
  async ({ width, height, scheme, installed }) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { origin } = yield* serveWebsite();
          const { page, pageErrors, authenticator } = yield* openWebsiteInBrowser({
            origin,
            productionServerUrl: convexUrl,
            localServerUrl: origin,
            productionSiteUrl: convexSiteUrl,
            localSiteUrl: origin,
          });
          const deadline = Date.now() + 90_000;
          const memberToken = deriveOrgSessionToken("workflow-page-fixture", name);
          const stepRuns = stepRunsAt({ now: Date.now(), endState: "a candidate wins", spend: NO_SPEND, transcript: "judge.log" });
          const folder = `.e2e/workflow-page`;
          mkdirSync(folder, { recursive: true });
          const shot = (frame: string) => page.screenshot({ path: `${folder}/${width}-${scheme}-${installed ? "" : "not-installed-"}${frame}.png` });
          /** `section` shows `text` as its description, and the page shows it nowhere else: the diagram leaves its copy out. */
          const expectDescription = async (section: Locator, text: string) => {
            await section.getByRole("group", { name: "Description", exact: true }).getByText(text, { exact: true }).waitFor();
            expect(await page.getByText(text, { exact: true }).count()).toBe(1);
          };
          /** The description is the first thing in a workflow's section, above its Version, Retention and diagram. */
          const descriptionFirstIn = (section: Locator) =>
            section.evaluate((group) => window.inPage.attribute(window.inPage.pick(Element, ":scope > :first-child", group), "aria-label"));
          // An owner's limit changes, as the organization's server receives them; the list reads the new limit back.
          const budgetCalls: Array<unknown> = [];
          let agentLimit = 3;
          let paused = !installed;
          const pauseCalls: boolean[] = [];
          let spendingLimit = 500;
          const spendingCalls: number[] = [];
          const spendingReadAt = Date.now() - 60_000;
          const spendingUsed = 520;
          /** Whether the organization's spending was ever read. */
          const isSpendingRead = scheme !== "dark";
          /** The dark page's server is on workflow-platform 7.0: it has one read for the tasks and their history, and says where it leaves older runs out. */
          const isNewServer = scheme === "light";
          const isPartlyCounted = !isNewServer;
          const countedSince = Date.now() - 3 * 24 * 60 * 60_000;
          const runLimitCalls: Array<unknown> = [];
          let canManage = installed;
          let brokenGraph = false;
          let unavailableWorkflowList = false;
          const graphReads = new Set<string>();
          const activityReads = new Set<string>();
          const activityFunctions = new Set<string>();
          /** The first live snapshot waits for this. */
          let pendingActivity = Promise.resolve();
          let maybeComputeUse = Option.none<WorkflowResourceUse>();
          let computeUnbound = false;
          const runOverrides = new Map<string, number>([["skillRefinement", 3]]);
          const runLimitOf = (workflow: string) => ({
            inProgress: workflow === "skillRefinement" ? 2 : 0,
            limit: orAbsent(Option.fromUndefinedOr(runOverrides.get(workflow))),
            overridden: runOverrides.has(workflow),
            per: workflow === "skillRefinement" ? { field: "group", limit: 1 } : ABSENT,
          });
          const computeWorkflow = () => ({
            name: "computeCheck",
            usesAgents: false,
            usesCode: true,
            registered: {
              version: "v1",
              queued: 0,
              inSteps: 0,
              ends: [],
              package: { name: "@jive-sh/workflow-platform", version: "1.16.0", repository: "https://github.com/jive-sh/workflow-platform" },
              budgets: { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 1 } },
              runLimit: runLimitOf("computeCheck"),
            },
          });
          /** `conversation` is the id of the comment that started it, a comment's own id when it did. */
          const comments: Array<{
            workflow: string;
            element: string;
            version: string;
            id: string;
            text: string;
            author: object;
            createdAt: number;
            conversation: string;
          }> = [
            {
              workflow: "skillRefinement",
              element: "decision:ab",
              version: ref,
              id: "failure-question",
              text: "What happens if writing fails?",
              author: { kind: "person", account: "fixture" },
              createdAt: Date.now(),
              conversation: "failure-question",
            },
          ];
          const listed = (workflow: string, version: string) => {
            const mine = comments.filter((one) => one.workflow === workflow && one.version === version);
            const elements = [...new Set(mine.map((one) => one.element))];
            return elements.map((element) => ({
              element,
              conversations: mine
                .filter((one) => one.element === element && one.conversation === one.id)
                .map((root) => ({
                  conversation: root.id,
                  comments: mine
                    .filter((one) => one.conversation === root.id)
                    .map(({ id, text, author, createdAt }) => ({ id, text, author, createdAt, reactions: [] })),
                })),
            }));
          };

          yield* inBrowser("answer Jive's and the organization's server", async () => {
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ colorScheme: scheme });
            await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "workflow-page-fixture"));
            await playServers(page, {
              origin,
              answer: async ({ name: called, args }) => {
                const asked = textArg({ args }, "workflow");
                let value: unknown;
                switch (called) {
                  case "sessions:renew":
                    value = { username: "fixture-user", sessionExpiresAt: deadline };
                    break;
                  case "accounts:me":
                    value = { username: "fixture-user", createdAt: 0, passkeys: [] };
                    break;
                  case "accounts:preferences":
                    value = { appearance: "system", tabStyle: "flat" };
                    break;
                  case "organizations:list":
                    value = [{ name, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                    break;
                  case "connectors:groups":
                    value = {
                      canConnect: canManage,
                      categories: [
                        {
                          kind: "compute",
                          name: "Compute",
                          connectors: [
                            {
                              mount: "computeDigitalOcean",
                              system: "digitalocean",
                              name: "DigitalOcean",
                              connectHosts: [],
                              connect: ABSENT,
                              resourceTypes: ["droplet"],
                              connections: [{ connectionId: "computeDigitalOcean:account", accountName: "fixture", resources: ABSENT }],
                            },
                          ],
                        },
                      ],
                    };
                    break;
                  case "workflowView:workflowPause":
                    value = paused;
                    break;
                  case "workflowView:setWorkflowPause":
                    paused = args["paused"] === true;
                    pauseCalls.push(paused);
                    value = ABSENT;
                    break;
                  case "workflowView:setBudgets":
                    budgetCalls.push(args);
                    agentLimit = readBudgets(args).budgets.agents;
                    value = ABSENT;
                    break;
                  case "workflowView:spendingLimit":
                    value = {
                      limit: { limit: spendingLimit, setAt: spendingReadAt },
                      reading: isSpendingRead ? { used: spendingUsed, readAt: spendingReadAt } : ABSENT,
                      failedSince: scheme === "dark" ? ABSENT : { error: "fixture source unavailable", at: spendingReadAt + 1000 },
                      holds: isSpendingRead && spendingUsed >= spendingLimit,
                    };
                    break;
                  case "workflowView:setSpendingLimit":
                    spendingLimit = Number(args["limit"]);
                    spendingCalls.push(spendingLimit);
                    value = ABSENT;
                    break;
                  case "workflowView:setRunLimit":
                    runLimitCalls.push(args);
                    if (typeof args["limit"] === "number") runOverrides.set(asked, args["limit"]);
                    else runOverrides.delete(asked);
                    value = ABSENT;
                    break;
                  case "workflowView:list":
                    if (unavailableWorkflowList) return fail("Fixture workflow list unavailable");
                    value = installed
                      ? [
                          {
                            name: "skillRefinement",
                            usesAgents: true,
                            usesCode: false,
                            registered: {
                              version: "v1",
                              queued: 1,
                              inSteps: 2,
                              ends: counts.ends,
                              budgets: { agents: { inUse: 1, limit: agentLimit }, cpu: { inUse: 0, limit: 0 } },
                              runLimit: runLimitOf("skillRefinement"),
                            },
                          },
                          computeWorkflow(),
                        ]
                      : [computeWorkflow()];
                    break;
                  case "workflows:requirements":
                    value =
                      args["workflow"] === "computeCheck"
                        ? [
                            {
                              name: "worker",
                              provider: "compute",
                              type: "droplet",
                              ...(computeUnbound
                                ? { status: "unbound", reason: "Its connection ended" }
                                : {
                                    status: "bound",
                                    binding: { connection: "computeDigitalOcean:account", provider: "compute", type: "droplet", instance: "jive-compute-test" },
                                    ...Option.match(maybeComputeUse, { onNone: () => ({}), onSome: (use) => ({ use }) }),
                                  }),
                            },
                          ]
                        : [];
                    break;
                  case "workflowView:workflow":
                    graphReads.add(asked);
                    value =
                      brokenGraph && asked === "skillRefinement"
                        ? { graph: { name: asked }, version: "v1" }
                        : asked === "workerCheck"
                          ? { graph: workerCheck, version: "v1" }
                          : asked === "computeCheck"
                            ? { graph: computeCheck, version: "v1" }
                            : asked === "skillRefinement" && installed
                              ? { graph: graphs.today, version: "v1" }
                              : ABSENT;
                    break;
                  case "workflowView:activityNow":
                  case "workflowView:activityFinished":
                  case "workflowView:activityRuntime": {
                    expect(args["sessionToken"]).toBe(memberToken);
                    const asOf = called === "workflowView:activityNow" ? Date.now() : Number(args["asOf"]);
                    expect(Number.isSafeInteger(asOf)).toBe(true);
                    activityReads.add(asked);
                    activityFunctions.add(called);
                    if (asked === "computeCheck" && called === "workflowView:activityRuntime") return fail("No measurements available");
                    const refinement = asked === "skillRefinement";
                    if (refinement) await pendingActivity;
                    const graph = refinement ? graphs.today : asked === "computeCheck" ? computeCheck : workerCheck;
                    // Both tasks finished in the last 24 hours. Only the recent one reached Judge and Install.
                    const installedRun = { taskId: "completed", runId: "run-1" };
                    const failedRun = { taskId: "failed", runId: "run-2", endedAt: asOf - 2 * 3_600_000 };
                    const arrivals = "event.arrives>step.calibrate";
                    const judgeQueue = "step.ab.written>step.judge";
                    const whole = finishedActivityRuntime(
                      {
                        workflow: activityOfGraph(graph),
                        asOf,
                        ...Option.match(Option.fromUndefinedOr(graph.modelGroups), {
                          onNone: () => ({}),
                          onSome: () => ({ modelGroups: memberModels(graph) }),
                        }),
                        running: refinement
                          ? [
                              { id: "in-progress", step: "judge", title: "Review the example", since: asOf - 8 * 86_400_000 },
                              { id: "checking", step: "judge", title: "Compare the replies", since: asOf - 3000 },
                            ]
                          : [],
                        queued:
                          refinement && scheme === "light"
                            ? [
                                { id: "pending", edge: judgeQueue, title: "Review the next case", since: asOf - 8 * 86_400_000 },
                                { id: "waiting", edge: judgeQueue, title: "Check the next reply", since: asOf - 4000 },
                              ]
                            : [],
                        attempts: refinement
                          ? [
                              { ...failedRun, step: "calibrate", edge: arrivals, startedAt: failedRun.endedAt - 1000 },
                              { ...installedRun, step: "calibrate", edge: arrivals, startedAt: asOf - 8000, endedAt: asOf - 7000 },
                              {
                                ...installedRun,
                                step: "classify",
                                edge: "step.calibrate.calibrated>step.classify",
                                startedAt: asOf - 7000,
                                endedAt: asOf - 6000,
                              },
                              { ...installedRun, step: "draft", edge: "step.classify.classified>step.draft", startedAt: asOf - 6000, endedAt: asOf - 5000 },
                              {
                                ...installedRun,
                                step: "ab",
                                edge: "step.draft.applies, examples chosen>step.ab",
                                startedAt: asOf - 5000,
                                endedAt: asOf - 4500,
                              },
                              {
                                ...installedRun,
                                step: "judge",
                                edge: judgeQueue,
                                queuedAt: asOf - 4500,
                                startedAt: asOf - 4000,
                                endedAt: asOf - 2000,
                                cpuMs: 250,
                                usage: [
                                  { provider: "First", model: "Metered", unit: "usd", value: 0.25 },
                                  { provider: "Second", model: "Included", unit: "percent", subscription: "Team", window: "Weekly", value: 1.5 },
                                ],
                              },
                              {
                                ...installedRun,
                                step: "install",
                                edge: "step.judge.a candidate wins>step.install",
                                startedAt: asOf - 2000,
                                endedAt: asOf - 1000,
                              },
                            ]
                          : [],
                        completions: refinement
                          ? [
                              { ...installedRun, queuedAt: asOf - 8000, endedAt: asOf - 1000, end: "installed" },
                              { ...failedRun, queuedAt: failedRun.endedAt - 1000, end: "failed" },
                            ]
                          : [],
                      },
                      { localCounts: "available" },
                    );
                    value = answerActivity({ name: called, isSplit: isNewServer, whole });
                    break;
                  }
                  case "workflowView:counts":
                    value =
                      args["workflow"] === "skillRefinement" && scheme === "light"
                        ? {
                            ...counts,
                            lines: [
                              { line: "step.classify.classified>step.draft", tasks: 3 },
                              { line: "step.ab.written>step.judge", tasks: 2 },
                            ],
                            manual: [{ step: "judge", tasks: 2 }],
                          }
                        : counts;
                    break;
                  case "workflowView:tasksAt":
                    value = { page: [], isDone: true, continueCursor: "" };
                    break;
                  case "workflowView:stepRuns":
                    value = { page: args["workflow"] === "skillRefinement" && args["step"] === "judge" ? stepRuns : [], isDone: true, continueCursor: "" };
                    break;
                  case "workflowView:stepStats": {
                    expect(args["since"]).toBe(0);
                    const stats = Option.getOrElse(
                      Option.filter(Option.fromUndefinedOr(refinementStats[textArg({ args }, "step")]), () => asked === "skillRefinement"),
                      () => NO_STATS,
                    );
                    value = isPartlyCounted && stats === JUDGE_STATS ? { ...stats, countedSince } : stats;
                    break;
                  }
                  case "workflowView:task":
                    value = ABSENT;
                    break;
                  case "proposals:list":
                    value =
                      args["workflow"] !== "skillRefinement"
                        ? []
                        : [
                            { workflow: "skillRefinement", ref, title: "Proposed skill refinement (mock)", source: "mock", updatedAt: 2 },
                            ...(installed ? [] : [{ workflow: "skillRefinement", ref: "main", title: "Skill refinement today", source: "main", updatedAt: 1 }]),
                          ];
                    break;
                  case "proposals:get": {
                    const proposedGraphs: Readonly<Record<string, WorkflowGraph>> = {
                      skillRefinement: graphs.proposed,
                      draft: graphs.draft,
                      verifyCaseWorkflow,
                    };
                    const maybeGraph =
                      args["ref"] === ref
                        ? Option.fromUndefinedOr(proposedGraphs[asked])
                        : args["ref"] === "main" && asked === "skillRefinement" && !installed
                          ? Option.some(graphs.today)
                          : Option.none();
                    value = orAbsent(
                      Option.map(maybeGraph, (graph) => ({ workflow: asked, ref: args["ref"], title: graph.name, source: "mock", graph, updatedAt: 1 })),
                    );
                    break;
                  }
                  case "workflowComments:list":
                    value = listed(asked, versionOf(args));
                    break;
                  case "workflowComments:add": {
                    const id = `comment-${comments.length + 1}`;
                    const on = { workflow: asked, element: textArg({ args }, "element"), version: versionOf(args) };
                    const isReply = "conversation" in args;
                    comments.push({
                      ...on,
                      id,
                      text: textArg({ args }, "text"),
                      author: { kind: "person", account: "fixture" },
                      createdAt: Date.now(),
                      conversation: isReply ? textArg({ args }, "conversation") : id,
                    });
                    if (!isReply)
                      comments.push({
                        ...on,
                        id: `${id}-reply`,
                        text: "🤖: Seen. The judge decides whether a candidate wins.",
                        author: { kind: "agent", agent: "clanker" },
                        createdAt: Date.now() + 1,
                        conversation: id,
                      });
                    value = { comment: id };
                    break;
                  }
                  default:
                    return UNREACHABLE;
                }
                return value;
              },
            });
          });

          if (installed && width === 390 && scheme === "light")
            yield* inBrowser("draw the member's wide workflow once the view expands", async () => {
              canManage = false;
              await page.setViewportSize({ width, height: 1 });
              const workflowUrl = origin + "/organizations?name=" + name + "&tab=workflows&workflow=skillRefinement";
              await page.goto(workflowUrl);
              const workflow = page.getByRole("group", { name: "Workflow skillRefinement", exact: true });
              const diagram = workflow.locator(".jive-workflow-diagram");
              await diagram.getByRole("combobox", { name: "Figure" }).waitFor({ state: "attached" });
              await workflow.getByRole("group", { name: "Retention", exact: true }).waitFor({ state: "attached" });

              // The height can arrive before the width. Keep this same graph and member session throughout the resize.
              await diagram.evaluate((element) => {
                element.style.width = "0";
              });
              await page.setViewportSize({ width, height });
              await diagram.evaluate((element) => {
                element.style.width = "";
              });

              await diagram.locator(".flow:not(.measuring) [data-step=judge]").waitFor();
              expect(await diagram.locator(".canvas").evaluate((canvas) => canvas.clientHeight)).toBeGreaterThan(100);
              expect(pageErrors).toEqual([]);
              expect(page.url()).toBe(workflowUrl);
              await diagram.scrollIntoViewIfNeeded();
              await shot("expanded-from-collapsed");
              canManage = true;
              graphReads.clear();
              activityReads.clear();
            });

          if (!installed)
            yield* inBrowser("open skill refinement, which isn't installed, from its link", async () => {
              const overview = origin + "/organizations?name=" + name + "&tab=workflows";
              await page.goto(overview);
              const admission = page.getByRole("group", { name: "Workflow admission" });
              await admission.getByText("⏸ New work stopped", { exact: true }).waitFor();
              expect(await admission.getByRole("button").count()).toBe(0);
              expect(pauseCalls).toEqual([]);
              const spending = page.getByRole("group", { name: "Organization spending limit" });
              await spending.getByText("Limit: 500", { exact: true }).waitFor();
              expect(await spending.getByRole("button").count()).toBe(0);
              await page.getByRole("button", { name: "Open computeCheck, 0 tasks" }).click();
              const memberLimit = page.getByRole("group", { name: "Workflow computeCheck", exact: true }).getByRole("group", { name: "Run limit" });
              await memberLimit.getByText("Runs: 0 in progress · No overall limit", { exact: true }).waitFor();
              expect(await memberLimit.getByRole("button").count()).toBe(0);
              expect(await spending.count()).toBe(0);
              await page.goto(overview + "&workflow=skillRefinement&version=" + encodeURIComponent(ref));
              await page.getByText("Not installed in this organization", { exact: true }).waitFor();
              expect(await page.getByRole("listitem", { name: "computeCheck" }).count()).toBe(0);
              expect(await page.getByRole("group", { name: "Where runs stopped" }).count()).toBe(0);
              expect(await page.getByRole("group", { name: "What runs produced" }).count()).toBe(0);
              await page.locator(".jive-activity .jive-added").first().waitFor({ timeout: 30_000 });
              expect(activityReads.has("skillRefinement")).toBe(false);
              await checkStaticModels(page.locator(".jive-activity"));
              await shot("proposed");
              const notInstalled = page.getByRole("group", { name: "Workflow skillRefinement", exact: true });
              await expectDescription(notInstalled, descriptions.proposed);
              expect(await descriptionFirstIn(notInstalled)).toBe("Description");
              await page.getByRole("radio", { name: "Today (main)", exact: true }).click();
              await page.waitForURL(/version=main/);
              await page.locator(".jive-activity .activity").first().waitFor({ timeout: 30_000 });
              await checkStaticModels(page.locator(".jive-activity"));
              await shot("today");
              await expectDescription(notInstalled, descriptions.today);
              if (width >= 1000) {
                await page.getByRole("radio", { name: "Side by side", exact: true }).click();
                await checkLinkedPanes(page.locator(".jive-activity"));
                await shot("side-by-side");
              }
            });
          if (installed)
            yield* inBrowser("read the workflow, switch to the proposal, and comment on a step", async () => {
              await page.goto(origin + "/organizations?name=" + name + "&tab=workflows");
              const workflowTabs = page.getByRole("tablist", { name: "Organization workflow", exact: true });
              const picker = workflowTabs.getByRole("tab", { name: "All workflows", exact: true, selected: true });
              const options = page.getByRole("list", { name: "Organization workflows", exact: true });
              await picker.click();
              expect(await getAttribute(picker, "aria-expanded")).toEqual(Option.some("true"));
              await options.getByRole("button", { name: "All workflows", exact: true, pressed: true }).click();
              expect(await getAttribute(picker, "aria-expanded")).toEqual(Option.some("false"));
              const spending = page.getByRole("group", { name: "Organization spending limit" });
              await spending.getByText("Limit: 500", { exact: true }).waitFor();
              const admission = page.getByRole("group", { name: "Workflow admission" });
              await admission.getByText("▶ New work allowed", { exact: true }).waitFor();
              await admission.getByRole("button", { name: "Stop everything", exact: true }).click();
              await admission.getByText("⏸ New work stopped", { exact: true }).waitFor();
              await admission.getByText("Queued work stays in place. Running steps can finish.", { exact: true }).waitFor();
              if (isSpendingRead) {
                await spending.getByText("⏸ Spending limit holds new agent steps", { exact: true }).waitFor();
                expect(await spending.getByText("⏸ New agent steps held · Code steps continue", { exact: true }).count()).toBe(0);
              }
              await admission.scrollIntoViewIfNeeded();
              await shot("workflows-stopped");
              await page.reload();
              await admission.getByText("⏸ New work stopped", { exact: true }).waitFor();
              await admission.getByRole("button", { name: "Resume", exact: true }).click();
              await admission.getByText("▶ New work allowed", { exact: true }).waitFor();
              expect(pauseCalls).toEqual([true, false]);
              await admission.scrollIntoViewIfNeeded();
              await shot("workflows-resumed");
              const hold = spending.getByText("⏸ New agent steps held · Code steps continue", { exact: true });
              if (!isSpendingRead) {
                await spending.getByText("Waiting for the first spending reading", { exact: true }).waitFor();
                expect(await hold.count()).toBe(0);
              } else {
                await hold.waitFor();
                await spending.getByText(/^⚠ Latest reading failed/).waitFor();
                await spending.getByText("Spent: 520", { exact: true }).waitFor();
              }
              await spending.scrollIntoViewIfNeeded();
              await shot("spending-limit");
              await spending.getByRole("button", { name: "Change spending limit" }).click();
              const input = spending.getByRole("textbox", { name: "Limit", exact: true });
              const invalidSpendingLimit =
                "Couldn’t save the spending limit. That isn’t a valid non-negative number. Enter a non-negative number without commas and try again.";
              await input.fill("");
              await spending.getByRole("button", { name: "Save limit" }).click();
              await spending.getByText(invalidSpendingLimit, { exact: true }).waitFor();
              expect(spendingCalls).toEqual([]);
              await input.fill("1,000");
              await spending.getByRole("button", { name: "Save limit" }).click();
              await spending.getByText(invalidSpendingLimit, { exact: true }).waitFor();
              expect(spendingCalls).toEqual([]);
              await input.fill("550.5");
              await spending.getByRole("button", { name: "Save limit" }).click();
              await spending.getByText("Limit: 550.5", { exact: true }).waitFor();
              expect(await hold.count()).toBe(0);
              expect(spendingCalls).toEqual([550.5]);
              const rows = page.getByRole("list", { name: "Workflows", exact: true }).getByRole("listitem");
              await rows.nth(1).waitFor();
              expect(await rows.count()).toBe(2);
              expect(await page.getByText("Recent runs", { exact: true }).count()).toBe(0);
              expect(await page.getByRole("group", { name: "Workflow summary" }).count()).toBe(0);
              expect([...graphReads]).toEqual([]);
              await shot("all-workflows");
              const firstSnapshot = Promise.withResolvers<void>();
              if (width === 390) pendingActivity = firstSnapshot.promise;
              await rows.getByRole("button", { name: "Open skillRefinement, 11 tasks" }).click();
              const workflow = page.getByRole("group", { name: "Workflow skillRefinement", exact: true });
              if (width === 390) {
                // A delayed runtime changes the graph's width. Keep a reader's pan or centre the entry if untouched.
                const canvas = workflow.locator(".jive-activity .canvas:not(:has(.flow.measuring))");
                const flow = canvas.locator(".stage > .flow:not([inert])");
                await flow.locator(".start").first().waitFor();
                await checkEntry(canvas);
                if (scheme === "dark") {
                  await workflow.getByRole("button", { name: "Zoom in" }).click();
                  await canvas.evaluate((element) => element.scrollIntoView({ block: "center" }));
                  const before = await viewportOf(canvas);
                  await dragUp(canvas);
                  expect((await viewportOf(canvas)).top - before.top).toBeCloseTo(-64, 0);
                }
                expect(await flow.locator(".model[data-active=true]").count()).toBe(0);
                expect(await textOf(workflow.locator(".model-panels"))).not.toContain("Second account");
                const panned = await viewportOf(canvas);
                firstSnapshot.resolve();
                pendingActivity = Promise.resolve();
                await flow
                  .locator("[data-step=judge]")
                  .getByRole("button", { name: /2 running/ })
                  .waitFor();
                if (scheme === "dark") {
                  const updated = await viewportOf(canvas);
                  expect(updated.left).toBe(panned.left);
                  expect(updated.top).toBe(panned.top);
                  expect(updated.scale).toBeCloseTo(1.25, 2);
                  await workflow.getByRole("button", { name: "Reset zoom" }).click();
                }
                await checkEntry(canvas);
              }
              const refinement = workflow.getByRole("group", { name: "Workflow summary" });
              await refinement.getByText("unknown", { exact: true }).waitFor();
              await refinement.getByText("11 tasks", { exact: true }).waitFor();
              expect(await rows.count()).toBe(0);
              expect(await spending.count()).toBe(0);
              expect(await admission.count()).toBe(0);
              expect(
                await refinement.evaluate(
                  (row, strip) => {
                    const scrollers = window.inPage
                      .all(Element, "*")
                      .filter((other) => other !== row && other.contains(row) && ["scroll", "auto"].includes(getComputedStyle(other).overflowY));
                    return scrollers.slice(-1).some((scroller) => !scroller.contains(strip));
                  },
                  await handleOf(workflowTabs),
                ),
              ).toBe(true);
              await refinement.getByRole("img", { name: "8 ended · 2 running · 1 waiting" }).waitFor();
              await refinement.getByText("installed 8", { exact: true }).waitFor();
              await refinement.getByText(/^judge · ▶ Running · .* · 2 minutes ago$/).waitFor();
              await refinement.getByText(/^judge · ■ a candidate wins · .* · 9 minutes ago$/).waitFor();
              expect([...graphReads]).toEqual(["skillRefinement"]);
              expect(await page.getByText("computeCheck", { exact: true }).count()).toBe(0);
              // Each workflow shows only the limit of the kind of step it has; an owner changes it by one.
              await refinement.getByText("Agents: 1 running of 3", { exact: true }).waitFor();
              expect(await refinement.getByText(/^CPU:/).count()).toBe(0);
              await refinement.getByRole("button", { name: "Raise skillRefinement's agent limit" }).click();
              await refinement.getByText("Agents: 1 running of 4", { exact: true }).waitFor();
              expect(budgetCalls).toEqual([{ workflow: "skillRefinement", budgets: { agents: 4, cpu: 0 }, sessionToken: memberToken }]);
              await shot("limits");
              const runLimit = refinement.getByRole("group", { name: "Run limit" });
              await runLimit.getByText("Runs: 2 in progress of 3", { exact: true }).waitFor();
              await runLimit.getByText("Definition limit: 1 per group", { exact: true }).waitFor();
              const lower = runLimit.getByRole("button", { name: "Lower skillRefinement's run limit" });
              await lower.click();
              await runLimit.getByText("Runs: 2 in progress of 2", { exact: true }).waitFor();
              await lower.click();
              await runLimit.getByText("Runs: 2 in progress of 1", { exact: true }).waitFor();
              expect(await lower.isDisabled()).toBe(true);
              await runLimit.getByRole("button", { name: "Raise skillRefinement's run limit" }).click();
              await runLimit.getByText("Runs: 2 in progress of 2", { exact: true }).waitFor();
              await runLimit.evaluate((section) => section.scrollIntoView({ block: "center" }));
              await shot("run-limit");
              await runLimit.getByRole("button", { name: "Use definition" }).click();
              await runLimit.getByText("Runs: 2 in progress · No overall limit", { exact: true }).waitFor();
              await runLimit.getByText("Definition limit: 1 per group", { exact: true }).waitFor();
              expect(runLimitCalls).toEqual([
                { workflow: "skillRefinement", limit: 2, sessionToken: memberToken },
                { workflow: "skillRefinement", limit: 1, sessionToken: memberToken },
                { workflow: "skillRefinement", limit: 2, sessionToken: memberToken },
                { workflow: "skillRefinement", limit: ABSENT, sessionToken: memberToken },
              ]);

              // Where the shown workflow's runs stopped, step by step, adding up.
              const resources = workflow.getByText("No connectors", { exact: true });
              const stopped = workflow.getByRole("group", { name: "Where runs stopped" });
              await stopped.getByText("Most stopped at judge: 5 of 12 runs", { exact: true }).waitFor();
              await resources.waitFor();
              expect(
                await stopped.evaluate((section) => {
                  const { previous, textOf } = window.inPage;
                  return previous(section)
                    .map(textOf)
                    .some((summary) => summary.includes("skillRefinement uses") && summary.includes("No connectors"));
                }),
              ).toBe(true);
              const judge = stopped.getByRole("listitem", { name: "judge" });
              await judge.getByText("12 runs: 2 running · 5 went on · 5 stopped", { exact: true }).waitFor();
              await judge.getByText("Stopped: ■ no winner in the last round 2 · ✗ failed 1 · ■ no end state 2", { exact: true }).waitFor();
              await judge.getByText("Median 4 min a task", { exact: true }).waitFor();
              await stopped.getByRole("listitem", { name: "draft" }).getByText("0 runs", { exact: true }).waitFor();
              const coverage = isPartlyCounted ? /^Every run the server keeps, except older runs of judge, as of / : /^Every run the server keeps, as of /;
              await stopped.getByText(coverage).waitFor();
              await resources.locator("..").evaluate((line) => line.scrollIntoView({ block: "start" }));
              await shot("where-runs-stopped");
              const outputs = workflow.getByRole("group", { name: "What runs produced" });
              await outputs.getByText("8 recorded outcomes · 4 file writes", { exact: true }).waitFor();
              expect(
                await outputs.evaluate((section) => window.inPage.previous(section).map((before) => window.inPage.attribute(before, "aria-label"))),
              ).toEqual(["Where runs stopped"]);
              await outputs.getByRole("listitem", { name: "ab", exact: true }).getByText("■ written · 1 run", { exact: true }).waitFor();
              await outputs.getByRole("listitem", { name: "ab", exact: true }).getByText("4 file writes", { exact: true }).waitFor();
              await outputs.getByRole("listitem", { name: "judge", exact: true }).getByText("■ a candidate wins · 3 runs", { exact: true }).waitFor();
              await outputs
                .getByRole("listitem", { name: "judge", exact: true })
                .getByText("■ no winner in the last round · 2 runs", { exact: true })
                .waitFor();
              expect(await outputs.getByRole("listitem").count()).toBe(2);
              await outputs.getByText(coverage).waitFor();
              await outputs.evaluate((section) => section.scrollIntoView({ block: "center" }));
              await shot("what-runs-produced");
              const agentQueues = workflow.getByRole("group", { name: "Queued for agent steps" });
              if (scheme === "light") {
                await agentQueues.getByText("7 queue entries", { exact: true }).waitFor();
                await agentQueues.getByText("3 queued", { exact: true }).waitFor();
                // Two on the line into it, and two moved there by hand.
                await agentQueues.getByText("4 queued", { exact: true }).waitFor();
                expect(await agentQueues.getByText("Install", { exact: true }).count()).toBe(0);
              } else {
                await agentQueues.getByText("No entries waiting for agent steps", { exact: true }).waitFor();
              }
              await agentQueues.evaluate((section) => section.scrollIntoView({ block: "center" }));
              await shot("agent-queues");
              const activity = workflow.locator(".jive-activity");
              // Keep gestures on the committed layout while counts, snapshots and comparisons redraw the flow.
              const diagram = activity.locator(".canvas:not(:has(.flow.measuring)) > .stage > .flow:not([inert])");
              const judgeCard = diagram.locator("[data-step=judge]");
              const arrow = diagram.locator('[data-edge="step.ab.written>step.judge"]');
              const failedEnd = diagram.locator('[data-key="end:failed"]');
              const totals = activity.locator(".workflow-summary .totals");
              const inProgress = activity.getByRole("button", { name: "In progress", exact: true });
              const finished = activity.getByRole("button", { name: "Finished", exact: true });
              const waiting = scheme === "light" ? "2 waiting" : "0 waiting";
              const checkLiveCounts = async () => {
                await judgeCard.getByRole("button", { name: /2 running$/ }).waitFor();
                expect(await getAttribute(inProgress, "aria-pressed")).toEqual(Option.some("true"));
                expect(await totals.getByRole("button").allTextContents()).toEqual([waiting, "2 running"]);
                expect(await textOf(arrow.locator("button.queued"))).toBe(waiting);
                expect(await activity.getByRole("group", { name: /^(Lookback|Statistic|Metric)$/ }).count()).toBe(0);
                expect(await diagram.locator(".step-metric, .wait, .terminal .count").count()).toBe(0);
              };
              await checkLiveCounts();
              await checkOutcomes(diagram);
              expect(await judgeCard.locator(".outcomes > button").count()).toBe(4);
              expect(await diagram.locator("[data-step=ab] > .outcomes > button").count()).toBe(1);
              expect(await textOf(arrow.locator(":scope > .guard"))).toBe("written");
              expect(
                await arrow.evaluate((queue) => {
                  const body = queue.getBoundingClientRect();
                  const count = window.inPage.pick(Element, ".queued", queue).getBoundingClientRect();
                  return count.top < body.top && count.bottom > body.top && count.left < body.right && count.right > body.right;
                }),
              ).toBe(true);
              await panTo(arrow);
              await page.mouse.move(0, 0);
              const statusPaint = () =>
                diagram.evaluate((root) => {
                  const color = (selector: string) => getComputedStyle(window.inPage.pick(Element, selector, root)).borderTopColor;
                  return {
                    running: color("[data-step=judge] > button.running"),
                    waiting: color('[data-edge="step.ab.written>step.judge"] > button.queued'),
                    zero: color("[data-step=ab] > button.running"),
                  };
                });
              const neutral = await statusPaint();
              expect(neutral.running).not.toBe(neutral.zero);
              expect(neutral.waiting === neutral.zero).toBe(scheme === "dark");
              await arrow.locator(".guard").hover();
              const tracedCounts = await statusPaint();
              expect(tracedCounts.running).not.toBe(neutral.running);
              expect(tracedCounts.waiting).not.toBe(neutral.waiting);
              expect(tracedCounts.waiting === tracedCounts.zero).toBe(scheme === "dark");
              await checkModelDetails({ activity, card: judgeCard, shot, devtools: authenticator.devtools });
              await shot("model-details");
              await panTo(judgeCard.locator(".question"));
              expect(
                await judgeCard.locator(".question").evaluate((question) => {
                  const text = document.createRange();
                  text.selectNodeContents(question);
                  const bounds = window.inPage.around(question, ".activity").getBoundingClientRect();
                  const lines = Array.from(text.getClientRects());
                  return lines.length > 1 && lines.every((line) => line.left >= bounds.left && line.right <= bounds.right);
                }),
              ).toBe(true);
              await shot("wrapped-question");
              await panTo(judgeCard);
              await shot("activity-in-progress");
              await clickInDiagram(judgeCard.getByRole("button", { name: /2 running/ }));
              await activity.getByRole("dialog").getByText("Review the example").waitFor();
              await activity.getByRole("button", { name: "Close task list" }).click();
              await clickInDiagram(arrow.getByRole("button", { name: /waiting$/ }));
              const tasks = activity.getByRole("dialog");
              await tasks.getByRole("heading", { name: waiting + " now" }).waitFor();
              await tasks.getByText(scheme === "light" ? "Review the next case" : "No tasks are waiting.").waitFor();
              await activity.getByRole("button", { name: "Close task list" }).click();

              await finished.click();
              await arrow.getByText("p90: 500ms", { exact: true }).waitFor();
              expect(await getAttribute(finished, "aria-pressed")).toEqual(Option.some("true"));
              expect(await textOf(arrow.locator(".wait"))).toBe("p90: 500ms");
              expect(await textOf(diagram.locator('[data-edge="event.arrives>step.calibrate"] .wait'))).toBe("p90: Not measured");
              expect(await diagram.locator(".queued, .running").count()).toBe(0);
              const checkShares = async (period: string) => {
                const hour = period === "1h";
                const share = hour ? "1 · 100%" : "1 · 50%";
                await activity
                  .locator(".workflow-summary")
                  .getByText("Whole workflow · " + period, { exact: true })
                  .waitFor();
                await activity.locator(".flow.measuring").waitFor({ state: "detached" });
                expect(await textOf(totals)).toBe(hour ? "1 finished" : "2 finished");
                expect(await textOf(judgeCard.locator(".step-count.finished > .visits"))).toBe(hour ? "1 ran · 100%" : "1 ran · 50%");
                await arrow.getByText(share, { exact: true }).waitFor();
                expect(await textOf(diagram.locator('[data-key="end:installed"] .count'))).toBe(share);
                expect(await failedEnd.locator(".count").allTextContents()).toEqual([hour ? "0 · 0%" : "1 · 50%"]);
              };
              await checkShares("24h");
              await checkOutcomes(diagram);
              expect(await activity.getByRole("group", { name: "Statistic" }).getByRole("button").allTextContents()).toEqual(["Average", "p50", "p90", "p99"]);
              await activity.getByRole("button", { name: "Average", exact: true }).click();
              await activity.locator(".workflow-summary").getByText("Average: 4s", { exact: true }).waitFor();
              await judgeCard
                .locator(".step-count.finished > .step-metric")
                .filter({ hasText: /^Average: 2s$/ })
                .waitFor();
              await arrow.getByText("Average: 500ms", { exact: true }).waitFor();
              await activity.getByRole("button", { name: "p99", exact: true }).click();
              await activity.locator(".workflow-summary").getByText("p99: 7s", { exact: true }).waitFor();
              await judgeCard.getByText("p99: 2s", { exact: true }).waitFor();
              const checkMetric = async () => {
                await panTo(judgeCard);
                expect(
                  await judgeCard.evaluate((card) => {
                    const bounds = card.getBoundingClientRect();
                    const { pick } = window.inPage;
                    const count = pick(Element, ".step-count.finished", card);
                    const badge = count.getBoundingClientRect();
                    const visits = pick(Element, ":scope > .visits", count).getBoundingClientRect();
                    const metric = pick(Element, ":scope > .step-metric", count).getBoundingClientRect();
                    const name = pick(Element, ".copy .name", card).getBoundingClientRect();
                    return (
                      badge.top < bounds.top &&
                      badge.bottom > bounds.top &&
                      badge.right > bounds.right &&
                      badge.left > bounds.left + bounds.width / 2 &&
                      visits.bottom <= metric.top &&
                      metric.bottom <= badge.bottom &&
                      badge.bottom <= name.top
                    );
                  }),
                ).toBe(true);
              };
              await checkMetric();
              await shot("activity-time");
              for (const period of ["1h", "24h", "7d"]) {
                await activity.getByRole("button", { name: period, exact: true }).click();
                await checkShares(period);
                await judgeCard.getByText("p99: 2s", { exact: true }).waitFor();
              }
              await panTo(failedEnd);
              await shot("activity-finished-ends");
              await activity.getByRole("button", { name: "CPU", exact: true }).click();
              await judgeCard.getByText("p99: 250ms", { exact: true }).waitFor();
              await activity.getByRole("button", { name: "Usage", exact: true }).click();
              await judgeCard.getByText("First · Metered").waitFor();
              await judgeCard.getByText("Team · Weekly").waitFor();
              await judgeCard.getByText("p99: 1.5%").waitFor();
              await judgeCard.getByText("p99: $0.25").waitFor();
              await checkMetric();
              await shot("activity-usage");
              await inProgress.click();
              await checkLiveCounts();
              await finished.click();
              await judgeCard.getByText("p99: $0.25").waitFor();
              for (const name of ["Usage", "p99", "7d"]) {
                expect(await getAttribute(activity.getByRole("button", { name, exact: true }), "aria-pressed")).toEqual(Option.some("true"));
              }
              await checkShares("7d");
              await checkMetric();
              const figures = workflow.getByRole("combobox", { name: "Figure" });
              const panel = workflow.locator(".jive-panel");
              expect((await boxOf(workflow.locator(".jive-pie"))).width).toBeLessThanOrEqual(460);
              await workflow.locator(".jive-slices [data-step=judge]").click();
              await panel.getByText("task-1, try 1", { exact: true }).waitFor();
              await panel.getByText("Can use: nothing.", { exact: true }).waitFor();
              await panel.getByText("2 tasks in this step", { exact: true }).waitFor();
              if (isNewServer) {
                await panel.getByText("4 tasks waiting for this step, in the order it takes them", { exact: true }).waitFor();
                await panel.getByText("2 tasks were moved here by hand and are waiting.", { exact: true }).waitFor();
              }
              await panel.getByText("Latest finished runs", { exact: true }).waitFor();
              await panel.getByText(isPartlyCounted ? "Stats, runs that started in the last 3 days" : "Stats, all runs so far", { exact: true }).waitFor();
              // The finished run used the now exhausted account, distinct from the active choice for new tasks.
              await panel.getByText("claude-opus-5-5 via First account", { exact: true }).waitFor();
              await panel.getByText(/Transcript \(judge\.log\)/).waitFor();
              await panel.scrollIntoViewIfNeeded();
              await shot("inspection");
              await figures.selectOption("time");
              await workflow.locator(".jive-pie-box h3").filter({ hasText: /time/i }).waitFor();
              expect(await workflow.getByText(/^Only the newest runs are counted for /).count()).toBe(isPartlyCounted ? 1 : 0);
              await judgeCard.getByText("p99: $0.25").waitFor();
              expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
              await expectDescription(workflow, descriptions.today);
              expect(await descriptionFirstIn(workflow)).toBe("Description");
              const retention = workflow.getByRole("group", { name: "Retention", exact: true });
              await retention.getByText("7 days · at least 10,000 runs per step", { exact: true }).waitFor();
              expect(await retention.getByText("Step overrides", { exact: true }).count()).toBe(0);

              await page.getByRole("radio", { name: "Proposed", exact: true }).click();
              await page.waitForURL(/version=mock%2Fskill-refinement-proposed/);
              await activity.locator(".jive-added").first().waitFor({ timeout: 30_000 });
              expect(await activity.locator(".mark").count()).toBeGreaterThan(0);
              await page.waitForTimeout(500);
              await shot("proposed");
              await checkStaticModels(activity);
              expect(await textOf(panel)).not.toContain("First account");
              const addedDecision = diagram.locator('[data-step=ab] .question[data-key="decision:ab"].jive-added');
              const note = diagram.locator('[data-key="decision:ab"] + .annotation');
              await note.getByText("NEW", { exact: true }).waitFor();
              await note.locator(".comment").waitFor();
              await addedDecision.waitFor();
              await checkOutcomes(diagram);
              expect(await judgeCard.locator(".outcomes > button").count()).toBe(6);
              await panTo(note.locator(".comment"));
              await shot("question-with-comment");
              await clickInDiagram(note.locator(".comment"));
              const conversation = page.getByRole("dialog", { name: "Comments on Decision after Ab" });
              await conversation.getByText("What happens if writing fails?", { exact: true }).waitFor();
              await closeComments(conversation);
              await expectDescription(workflow, descriptions.proposed);
              await retention.getByText("14 days · at least 10,000 runs per step", { exact: true }).waitFor();
              await retention.getByText("30 days · at least 10,000 runs", { exact: true }).waitFor();
              await retention.getByText("14 days · at least 500 runs", { exact: true }).waitFor();
              expect(await retention.getByRole("button").count()).toBe(0);
              await retention.evaluate((section) => section.scrollIntoView({ block: "center" }));
              await shot("retention");
              if (width >= 1000) {
                await page.getByRole("radio", { name: "Side by side", exact: true }).click();
                await page.getByText("Current", { exact: true }).last().waitFor();
                await retention.getByText("7 days · at least 10,000 runs per step", { exact: true }).waitFor();
                await retention.getByText("14 days · at least 10,000 runs per step", { exact: true }).waitFor();
                await activity
                  .first()
                  .getByRole("button", { name: /2 running/ })
                  .first()
                  .waitFor();
                await checkLinkedPanes(activity);
                await checkStaticModels(activity.nth(1));
                expect(await textOf(activity.first().locator(".model-choice[aria-current=true] .model-connector"))).toBe("Second account");
                await shot("side-by-side");
                await expectDescription(workflow, descriptions.today);
                expect(await page.getByText(descriptions.proposed, { exact: true }).count()).toBe(0);
                const inCurrent = (step: string) => activity.first().locator(`[data-step=${step}] .copy`);
                const besideOf = (step: string) => page.getByRole("dialog", { name: "Comments on Step: " + step, exact: true });
                // The first tap opens the comments beside the diagrams, which makes these narrower. The second changes only what is in them.
                await clickInDiagram(inCurrent("judge"));
                await besideOf("Judge").waitFor();
                await checkTapKeepsPanes({ activity, target: inCurrent("classify"), answered: besideOf("Classify") });
                await closeComments(besideOf("Classify"));
                await page.getByRole("radio", { name: "Proposed", exact: true }).click();
                await page.waitForTimeout(1000);
              }

              // A drag starting on a button must pan without opening the comment sheet.
              const draftNote = diagram.getByRole("button", { name: /draft · 0 comments/i });
              await panTo(draftNote);
              await dragUp(draftNote);
              expect(await page.getByRole("dialog", { name: /Comments on/ }).count()).toBe(0);
              expect(new URL(page.url()).searchParams.has("element")).toBe(false);
              const retry = "step.judge.no winner, a round left>step.draft";
              for (const target of [judgeCard.locator(`[data-outcome="${retry}"]`), diagram.locator(`[data-edge="${retry}"]`)]) {
                await clickInDiagram(target);
                const thread = page.getByRole("dialog", { name: "Comments on Line: Judge, no winner, a round left, to Draft" });
                await thread.waitFor();
                expect(new URL(page.url()).searchParams.getAll("element")).toEqual(["line:" + retry]);
                await closeComments(thread);
              }
              await clickInDiagram(judgeCard.locator(".copy"));
              await page.waitForURL(/element=step%3Ajudge/);
              const sheet = page.getByRole("dialog", { name: "Comments on Step: Judge" });
              await sheet.getByText("No comments yet.", { exact: true }).waitFor();
              await sheet.getByRole("textbox", { name: "New comment" }).fill("Why does Judge loop back to Draft? @");
              await sheet.getByRole("button", { name: "Tag clanker" }).click();
              expect(await sheet.getByRole("textbox", { name: "New comment" }).inputValue()).toBe("Why does Judge loop back to Draft? @clanker ");
              await shot("tag-picker");
              await sheet.getByRole("button", { name: "Send", exact: true }).click();
              await sheet.getByText("Agent · clanker", { exact: true }).waitFor();
              await sheet.getByText("🤖: Seen. The judge decides whether a candidate wins.", { exact: true }).waitFor();
              await page.waitForTimeout(500);
              await shot("comments");
              await closeComments(sheet);
              const bubble = judgeCard.locator(":scope > button.comment");
              await bubble.filter({ hasText: /^2$/ }).waitFor({ timeout: 10_000 });
              expect(await labelOf(bubble)).toMatch(/judge · 2 comments/i);
              await bubble.press("Enter");
              await sheet.getByText("Agent · clanker", { exact: true }).waitFor();
              await closeComments(sheet);
              await panel.getByText("Can use: nothing.", { exact: true }).waitFor();
              await shot("comment-badge");

              if (width === 390 && scheme === "light") {
                const root = `${origin}/organizations?name=${name}&tab=workflows&workflow=skillRefinement&version=${encodeURIComponent(ref)}`;
                const draftUrl = root + "&subworkflow=draft";
                const nestedUrl = draftUrl + "&subworkflow=verifyCase";
                await clickInDiagram(diagram.locator("[data-step=draft] .copy"));
                await page.waitForURL(draftUrl);
                const draft = page.getByRole("group", { name: "Sub-workflow Draft", exact: true });
                await draft.getByText("skillRefinement › Draft", { exact: true }).waitFor();
                await draft.getByText("Proposed · " + ref, { exact: true }).waitFor();
                await draft
                  .locator(".copy")
                  .filter({ hasText: /^Write$/i })
                  .first()
                  .waitFor();
                await draft.getByRole("button", { name: "Copy link" }).scrollIntoViewIfNeeded();
                await shot("sub-workflow");
                await expectDescription(draft, descriptions.draft);
                expect(
                  await draft.getByRole("group", { name: "Description", exact: true }).evaluate((node) =>
                    window.inPage
                      .previous(node)
                      .map(window.inPage.textOf)
                      .some((text) => text.startsWith("skillRefinement › Draft")),
                  ),
                ).toBe(true);
                await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
                await draft.getByRole("button", { name: "Copy link" }).click();
                await draft.getByRole("button", { name: "Copied" }).waitFor();
                expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(draftUrl.replace(origin, "https://jive.sh"));

                await draft.getByRole("button", { name: "Open Verify case" }).click();
                await page.waitForURL(nestedUrl);
                await page.reload();
                const nested = page.getByRole("group", { name: "Sub-workflow Verify case", exact: true });
                await nested.getByText("skillRefinement › Draft › Verify case", { exact: true }).waitFor();
                const record = nested.getByRole("button", { name: "Record result", exact: true });
                await record.waitFor();
                // A workflow with no description shows none.
                expect(await nested.getByRole("group", { name: "Description", exact: true }).count()).toBe(0);
                await clickInDiagram(record);
                await page.waitForURL(nestedUrl + "&element=step%3ArecordResult");
                const childComments = page.getByRole("dialog", { name: "Comments on Step: Record result" });
                await closeComments(childComments);
                await page.waitForURL(nestedUrl);
                await nested.getByRole("button", { name: "‹ Back to Draft" }).click();
                await page.waitForURL(draftUrl);
                await page.goBack();
                await page.waitForURL(nestedUrl);
                await page.goForward();
                await page.waitForURL(draftUrl);

                // A step that is real in this proposal is still unavailable under another ref.
                await page.goto(draftUrl.replace(encodeURIComponent(ref), "missing"));
                await page.getByText("Sub-workflow unavailable", { exact: true }).waitFor();
                expect(await page.locator(".jive-activity").count()).toBe(0);
              }

              await workflowTabs.getByRole("tab", { name: "skillRefinement", exact: true }).click();
              await options.getByRole("button", { name: "computeCheck", exact: true }).click();
              await page.waitForURL(/workflow=computeCheck$/);
              await options.waitFor({ state: "hidden" });
              const compute = page.getByRole("group", { name: "Workflow computeCheck", exact: true });
              await compute.getByText("DigitalOcean · jive-compute-test · unknown", { exact: true }).waitFor();
              await compute.getByRole("link", { name: "@jive-sh/workflow-platform" }).waitFor();
              await compute.getByText("· 1.16.0", { exact: true }).waitFor();
              if (width === 390 && scheme === "light") {
                await shot("package-and-binding-unknown");
                for (const { use, label } of [
                  { use: { status: "unused" }, label: "○ DigitalOcean · jive-compute-test · Not used yet" },
                  {
                    use: { status: "failed", at: spendingReadAt, by: "machine", name: "worker-1", reason: "timed out" },
                    label: "✗ DigitalOcean · jive-compute-test · Failed",
                  },
                  { use: { status: "worked", at: spendingReadAt, step: "check", endState: "checked" }, label: "✓ DigitalOcean · jive-compute-test · Worked" },
                ] as const) {
                  maybeComputeUse = Option.some(use);
                  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
                  const line = compute.getByText(label, { exact: use.status === "unused" });
                  await line.waitFor();
                  if (use.status === "failed") await compute.getByText("Machine worker-1 · timed out", { exact: true }).waitFor();
                  await line.scrollIntoViewIfNeeded();
                  await shot("binding-" + use.status);
                }
                computeUnbound = true;
                await page.evaluate(() => window.dispatchEvent(new Event("focus")));
                await compute.getByText("⚠ compute droplet · Not bound", { exact: true }).waitFor();
                await compute.getByText("Its connection ended", { exact: true }).waitFor();
                await shot("binding-unbound");
              }
              const computeSummary = compute.getByRole("group", { name: "Workflow summary", exact: true });
              const empty = compute.getByRole("group", { name: "Where runs stopped" });
              await compute.getByText("0 tasks", { exact: true }).waitFor();
              // The recent runs spinner also has the image role until its empty result arrives.
              await computeSummary.getByRole("img").first().waitFor({ state: "detached" });
              expect(await computeSummary.getByRole("img").count()).toBe(0);
              await compute.getByText("Recent runs", { exact: true }).waitFor();
              await compute.getByText("CPU: 0 running of 1", { exact: true }).waitFor();
              expect(await compute.getByText(/^Agents:/).count()).toBe(0);
              expect(await page.getByText("skillRefinement", { exact: true }).count()).toBe(0);
              const computeLimit = compute.getByRole("group", { name: "Run limit" });
              await compute.getByRole("button", { name: /Timer\. Every 1 minute/ }).waitFor();
              const classifier = compute.locator(".flow:not(.measuring) [data-step=check] .badges > .model-stack");
              await classifier.waitFor();
              const computeActivity = compute.locator(".jive-activity");
              if (scheme === "dark") {
                await compute.getByText("Task counts and metrics unavailable", { exact: true }).waitFor();
                await computeActivity.locator(".flow:not(.measuring) .copy").first().waitFor();
                expect(await labelOf(classifier.locator(".model"))).toContain("Connector unavailable");
                expect(await textOf(computeActivity.locator(".model-panels"))).not.toMatch(/Review account|Second account|62\.5%/);
                expect(await computeActivity.getByRole("button", { name: /[0-9]+ (waiting|queued|running)|^Finished$/ }).count()).toBe(0);
              } else {
                await computeActivity.locator("#step-assignments .model-connector").filter({ hasText: "Review account" }).waitFor();
                await classifier.locator('.model[data-active="true"]').waitFor();
                expect(await getAttribute(classifier.locator(".model"), "data-icon")).toEqual(Option.some("typesafe"));
                expect(await labelOf(classifier.locator(".model"))).toMatch(/Jev.*Review account.*No usage windows/s);
                await computeActivity.getByRole("button", { name: "Finished", exact: true }).click();
                await computeActivity.locator(".flow:not(.measuring) [data-step=check]").getByText("0 ran · —", { exact: true }).waitFor();
                expect(await textOf(computeActivity.locator(".workflow-summary .totals"))).toBe("0 finished");
                await computeActivity.getByRole("button", { name: "In progress", exact: true }).click();
              }
              await computeLimit.getByRole("button", { name: "Set run limit" }).click();
              await computeLimit.getByText("Runs: 0 in progress of 1", { exact: true }).waitFor();
              expect(runLimitCalls.slice(-1)).toEqual([{ workflow: "computeCheck", limit: 1, sessionToken: memberToken }]);
              await empty.getByText("No runs kept yet", { exact: true }).waitFor();
              await empty.getByRole("listitem", { name: "check" }).getByText("0 runs", { exact: true }).waitFor();
              expect(await empty.getByText(/^Median /).count()).toBe(0);
              await page.getByRole("group", { name: "What runs produced" }).getByText("No runs kept yet", { exact: true }).waitFor();
              await page.getByRole("group", { name: "Retention", exact: true }).getByText("Timer tasks use the workflow values at each end state.").waitFor();
              // Its description is only blank, so it shows none.
              expect(await compute.getByRole("group", { name: "Description", exact: true }).count()).toBe(0);
              await shot("selected-workflow");
              const orgTabs = page.getByRole("tablist", { name: "Organization " + name, exact: true });
              await orgTabs.getByRole("tab", { name: "Connectors", exact: true }).click();
              await orgTabs.getByRole("tab", { name: "Workflows", exact: true }).click();
              await page.waitForURL(/workflow=computeCheck$/);
              await compute.waitFor();
              await page.getByRole("button", { name: "Open Confirm" }).click();
              await page.waitForURL(/workflow=computeCheck&subworkflow=confirm$/);
              const current = page.getByRole("group", { name: "Sub-workflow Confirm", exact: true });
              await current.getByText("computeCheck › Confirm", { exact: true }).waitFor();
              await current.getByRole("group", { name: "Retention", exact: true }).getByText("1 day · at least 1 run per step", { exact: true }).waitFor();
              await current.getByRole("group", { name: "Where runs stopped" }).getByRole("listitem", { name: "recordResult" }).waitFor();
              expect(await current.getByRole("group", { name: "Queued for agent steps" }).count()).toBe(0);
              await current.getByRole("button", { name: "Record result", exact: true }).waitFor();
              await current.getByRole("button", { name: "worker. ready", exact: true }).waitFor();
              expect(await textOf(current.locator('[data-edge="arrive"] > .guard'))).toBe("On ready");
              await current.getByRole("button", { name: "archiveResult · worker. Resource action", exact: true }).waitFor();
              expect(activityReads.has("workerCheck")).toBe(true);
              await workflowTabs.getByRole("tab", { name: "computeCheck", exact: true }).click();
              await options.getByRole("button", { name: "All workflows", exact: true }).click();
              await spending.getByText("Limit: 550.5", { exact: true }).waitFor();
              await orgTabs.getByRole("tab", { name: "Connectors", exact: true }).click();
              await orgTabs.getByRole("tab", { name: "Workflows", exact: true }).click();
              await picker.waitFor();
              await rows.nth(1).waitFor();
              expect(await rows.count()).toBe(2);
            });
          expect(pageErrors).toEqual([]);
          if (installed) expect([...activityFunctions].sort()).toEqual(isNewServer ? NEWER_READS : OLDER_READS);
          if (installed && width === 390 && scheme === "light")
            yield* inBrowser("keep the picker usable after a workflow render failure and retry", async () => {
              brokenGraph = true;
              await page.goto(origin + "/organizations?name=" + name + "&tab=workflows&workflow=skillRefinement");
              await page
                .getByText("Workflows couldn’t open. An unexpected display error interrupted this page. Select Retry to reload it.", { exact: true })
                .waitFor();
              await page.getByRole("tab", { name: "Connectors", exact: true }).waitFor();
              const picker = page.getByRole("tablist", { name: "Organization workflow", exact: true });
              const options = page.getByRole("list", { name: "Organization workflows", exact: true });
              await picker.getByRole("tab", { name: "skillRefinement", exact: true }).click();
              await options.getByRole("button", { name: "computeCheck", exact: true }).click();
              await page.getByRole("group", { name: "Workflow computeCheck", exact: true }).getByText("No runs kept yet", { exact: true }).first().waitFor();
              await picker.getByRole("tab", { name: "computeCheck", exact: true }).click();
              await options.getByRole("button", { name: "skillRefinement", exact: true }).click();
              await page
                .getByText("Workflows couldn’t open. An unexpected display error interrupted this page. Select Retry to reload it.", { exact: true })
                .waitFor();
              brokenGraph = false;
              await page.getByRole("button", { name: "Retry", exact: true }).click();
              await page.getByText("Most stopped at judge: 5 of 12 runs", { exact: true }).waitFor();
              await picker.getByRole("tab", { name: "skillRefinement", exact: true }).click();
              await options.getByRole("button", { name: "All workflows", exact: true }).click();
              await page.getByRole("listitem", { name: "skillRefinement", exact: true }).waitFor();
              unavailableWorkflowList = true;
              await page.reload();
              await page.getByText(/^Couldn’t load workflows\./).waitFor();
              expect(await page.getByText("Failed", { exact: true }).count()).toBe(0);
              const admission = page.getByRole("group", { name: "Workflow admission" });
              await admission.getByRole("button", { name: "Stop everything", exact: true }).click();
              await admission.getByRole("button", { name: "Resume", exact: true }).click();
              await admission.getByText("▶ New work allowed", { exact: true }).waitFor();
            });
        }),
      ),
    );
  },
  120_000,
);

test("keeps the run-figures live region mounted across an initial failure and retry at phone width", async () => {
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
        const now = Date.now();
        const deadline = now + 90_000;
        const countedSince = now - 3 * 24 * 60 * 60_000;
        let stepStatsMode: "fail" | "ok" = "fail";
        let pendingStepStats = Promise.resolve();

        const checkPhoneLayout = async ({
          stopped,
          button,
          live,
          expectStatusVisible,
        }: {
          readonly stopped: Locator;
          readonly button: Locator;
          readonly live: Locator;
          readonly expectStatusVisible: boolean;
        }) => {
          const viewport = windowOf(page);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          const stoppedBox = await boxOf(stopped);
          const buttonBox = await boxOf(button);
          expect(stoppedBox.x).toBeGreaterThanOrEqual(-1);
          expect(stoppedBox.x + stoppedBox.width).toBeLessThanOrEqual(viewport.width + 1);
          expect(buttonBox.x).toBeGreaterThanOrEqual(-1);
          expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(viewport.width + 1);
          if (expectStatusVisible) {
            const statusBox = await boxOf(live);
            expect(statusBox.x).toBeGreaterThanOrEqual(-1);
            expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(viewport.width + 1);
            expect(statusBox.y + statusBox.height).toBeLessThanOrEqual(buttonBox.y + 1);
          }
        };

        yield* inBrowser("open a workflow whose initial run-figures read fails", async () => {
          await page.setViewportSize({ width: 360, height: 844 });
          await page.emulateMedia({ colorScheme: "light" });
          await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "workflow-page-fixture"));
          await playServers(page, {
            origin,
            answer: async ({ name: called, args }) => {
              const asked = textArg({ args }, "workflow");
              switch (called) {
                case "sessions:renew":
                  return { username: "fixture-user", sessionExpiresAt: deadline };
                case "accounts:me":
                  return { username: "fixture-user", createdAt: 0, passkeys: [] };
                case "accounts:preferences":
                  return { appearance: "system", tabStyle: "flat" };
                case "organizations:list":
                  return [{ name, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
                case "connectors:groups":
                  return { canConnect: true, categories: [] };
                case "workflowView:workflowPause":
                  return false;
                case "workflowView:spendingLimit":
                  return { limit: { limit: 500, setAt: now }, reading: ABSENT, failedSince: ABSENT, holds: false };
                case "workflowView:list":
                  return [
                    {
                      name: "skillRefinement",
                      usesAgents: true,
                      usesCode: false,
                      registered: {
                        version: "v1",
                        queued: 1,
                        inSteps: 2,
                        ends: counts.ends,
                        budgets: { agents: { inUse: 1, limit: 3 }, cpu: { inUse: 0, limit: 0 } },
                        runLimit: { inProgress: 2, limit: 3, overridden: true, per: { field: "group", limit: 1 } },
                      },
                    },
                  ];
                case "workflows:requirements":
                  return [];
                case "workflowView:workflow":
                  return asked === "skillRefinement" ? { graph: graphs.today, version: "v1" } : ABSENT;
                case "workflowView:activityNow":
                case "workflowView:activityFinished": {
                  const asOf = called === "workflowView:activityNow" ? Date.now() : Number(args["asOf"]);
                  const whole = finishedActivityRuntime(
                    {
                      workflow: activityOfGraph(graphs.today),
                      asOf,
                      modelGroups: memberModels(graphs.today),
                      running: [],
                      queued: [],
                      attempts: [],
                      completions: [],
                    },
                    { localCounts: "available" },
                  );
                  return answerActivity({ name: called, isSplit: true, whole });
                }
                case "workflowView:counts":
                  return counts;
                case "workflowView:stepRuns":
                  return { page: [], isDone: true, continueCursor: "" };
                case "workflowView:stepStats": {
                  expect(args["since"]).toBe(0);
                  await pendingStepStats;
                  if (stepStatsMode === "fail") return fail("Fixture stepStats unavailable");
                  const stats = Option.getOrElse(
                    Option.filter(Option.fromUndefinedOr(refinementStats[textArg({ args }, "step")]), () => asked === "skillRefinement"),
                    () => NO_STATS,
                  );
                  return stats === JUDGE_STATS ? { ...stats, countedSince } : stats;
                }
                case "proposals:list":
                case "workflowComments:list":
                  return [];
                default:
                  return UNREACHABLE;
              }
            },
          });
          await page.goto(origin + "/organizations?name=" + name + "&tab=workflows&workflow=skillRefinement");
        });

        yield* inBrowser("verify the polite live region stays mounted across failure, retry failure, recovery, and phone widths", async () => {
          const stopped = page.getByRole("group", { name: "Where runs stopped" });
          await stopped.getByText(/^Couldn’t load where runs stopped\./).waitFor();
          const live = stopped.locator('[aria-live="polite"]');
          await live.waitFor({ state: "attached" });
          expect(await textOf(live)).toBe("");
          const liveHandle = await handleOf(live);
          const refreshButton = stopped.getByRole("button", { name: "Refresh run figures", exact: true });
          const refreshingButton = stopped.getByRole("button", { name: "Refreshing…", exact: true });
          await refreshButton.scrollIntoViewIfNeeded();
          await checkPhoneLayout({ stopped, button: refreshButton, live, expectStatusVisible: false });

          // First retry: stays failed, announcing both refresh start and retry failure through the same live node.
          const retryFailureGate = Promise.withResolvers<void>();
          pendingStepStats = retryFailureGate.promise;
          await refreshButton.click();
          await stopped.getByText("Refreshing run figures…", { exact: true }).waitFor();
          expect(await textOf(live)).toBe("Refreshing run figures…");
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);
          expect(await refreshingButton.isDisabled()).toBe(true);
          await checkPhoneLayout({ stopped, button: refreshingButton, live, expectStatusVisible: true });

          retryFailureGate.resolve();
          await stopped.getByText("Couldn’t refresh run figures.", { exact: true }).waitFor();
          expect(await textOf(live)).toBe("Couldn’t refresh run figures.");
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);
          await refreshButton.waitFor();
          await checkPhoneLayout({ stopped, button: refreshButton, live, expectStatusVisible: true });

          // Second retry: recovers from Failed into Ready while keeping the exact same live-region DOM element mounted.
          stepStatsMode = "ok";
          const retrySuccessGate = Promise.withResolvers<void>();
          pendingStepStats = retrySuccessGate.promise;
          await refreshButton.click();
          await stopped.getByText("Refreshing run figures…", { exact: true }).waitFor();
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);

          retrySuccessGate.resolve();
          await stopped.getByText("Most stopped at judge: 5 of 12 runs", { exact: true }).waitFor();
          await stopped.getByText(/^Every run the server keeps, except older runs of judge, as of /).waitFor();
          expect(await textOf(live)).toMatch(/^Every run the server keeps, except older runs of judge, as of /);
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);
          await refreshButton.scrollIntoViewIfNeeded();
          await checkPhoneLayout({ stopped, button: refreshButton, live, expectStatusVisible: true });

          // Refresh again at 412px in Ready state with the longest wrapped status line.
          await page.setViewportSize({ width: 412, height: 915 });
          await refreshButton.scrollIntoViewIfNeeded();
          const readyRefreshGate = Promise.withResolvers<void>();
          pendingStepStats = readyRefreshGate.promise;
          await refreshButton.click();
          await stopped.getByText(/^Every run the server keeps, except older runs of judge, as of .* · Refreshing…$/).waitFor();
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);
          await checkPhoneLayout({ stopped, button: refreshingButton, live, expectStatusVisible: true });

          readyRefreshGate.resolve();
          await refreshButton.waitFor();
          expect(await textOf(live)).toMatch(/^Every run the server keeps, except older runs of judge, as of /);
          expect(await textOf(live)).not.toContain("Refreshing…");
          expect(await live.evaluate((node, original) => node === original, liveHandle)).toBe(true);
          await checkPhoneLayout({ stopped, button: refreshButton, live, expectStatusVisible: true });
        });

        expect(pageErrors).toEqual([]);
      }),
    ),
  );
}, 60_000);
