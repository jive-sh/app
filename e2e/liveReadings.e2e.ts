import { convexSiteUrl, convexUrl } from "@jive-sh/server-client";
import { activityOfGraph, finishedActivityRuntime } from "@jive-sh/workflow-platform";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { proposed, today } from "../src/reviews/skillRefinement";
import { ABSENT } from "../src/testDoubles/absent";
import { clickInDiagram } from "./support/activityCanvas";
import { answerActivity } from "./support/activityReads";
import { inBrowser, openWebsiteInBrowser } from "./support/browser";
import { setForeground } from "./support/foreground";
import { fail, LACKS_IN_PRODUCTION, playServers, UNREACHABLE, type ServerCall } from "./support/playServers";
import { serveWebsite } from "./support/website";

/**
 * New readings of a workflow change its counts and nothing else: its comments, what a proposal changes, the account's own
 * colors and what a tap opens all stay, and they stay when the readings can't be read any more.
 */
const organization = "fixture-organization";
const budgets = { agents: { inUse: 0, limit: 0 }, cpu: { inUse: 0, limit: 0 } };
const summary = { workflow: today.name, ref: "mock/proposed", title: "Proposed skill refinement", source: "mock", updatedAt: 1 };
const comment = { id: "comment", text: "Why judge twice?", author: { kind: "person", account: "fixture" }, createdAt: 0, reactions: [] };

test.each([
  { server: "a server that answers its tasks and its history apart", isSplit: true },
  { server: "an older server", isSplit: false },
])(
  "new readings from $server, and readings that fail, change the counts of a live workflow and nothing else",
  async ({ isSplit }) => {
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
          const server = { running: 1, isBroken: false };
          /** Where the windows end of each read of the finished figures alone. */
          const finishedEnds = new Array<unknown>();
          const answer = (call: ServerCall): unknown => {
            switch (call.name) {
              case "sessions:renew":
                return { username: "fixture", sessionExpiresAt: Date.now() + 3_600_000 };
              case "accounts:me":
                return { username: "fixture", createdAt: 0, passkeys: [] };
              case "accounts:preferences":
                return { appearance: "dark", tabStyle: "flat" };
              case "linkedDevices:list":
                return { activeWithinMs: 300_000, devices: [] };
              case "organizations:list":
                return [{ name: organization, codeRepositories: [], convexServer: { hosting: "managed", url: convexUrl } }];
              case "connectors:groups":
                return { canConnect: false, categories: [] };
              case "workflowView:list":
                return [{ name: today.name, usesAgents: true, usesCode: false, registered: { version: "v1", queued: 0, inSteps: 1, ends: [], budgets } }];
              case "workflowView:workflow":
                return { graph: today, version: "v1" };
              case "workflowView:activityNow":
              case "workflowView:activityFinished":
              case "workflowView:activityRuntime": {
                if (call.name === "workflowView:activityFinished") finishedEnds.push(call.args["asOf"]);
                const asOf = Date.now();
                const whole = finishedActivityRuntime(
                  {
                    asOf,
                    workflow: activityOfGraph(today),
                    queued: [],
                    arrivals: [],
                    attempts: [],
                    completions: [],
                    running: Array.from({ length: server.running }, (_, index) => ({
                      id: `task-${index}`,
                      step: "judge",
                      title: `Task ${index}`,
                      since: asOf - 3000,
                    })),
                  },
                  { localCounts: "available" },
                );
                const reply = answerActivity({ name: call.name, isSplit, whole });
                return server.isBroken && reply !== LACKS_IN_PRODUCTION ? fail("The readings broke") : reply;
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
                return {
                  calls: 0,
                  running: 0,
                  failed: 0,
                  tasks: 0,
                  endStates: [],
                  filesWritten: 0,
                  spend: { fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, costUsd: 0 },
                  perTask: { wallSeconds: { median: 0, p90: 0 } },
                };
              case "proposals:list":
                return [summary];
              case "proposals:get":
                return { ...summary, graph: proposed };
              case "workflowComments:list":
                return [{ element: "step:judge", conversations: [{ conversation: comment.id, comments: [comment] }] }];
              case "workflows:requirements":
                return [];
              default:
                return UNREACHABLE;
            }
          };
          const live = page.locator(".jive-workflow-diagram").first();
          const judge = live.locator(".flow:not(.measuring) [data-step=judge]");
          /** What the diagram shows beside its counts. */
          const shown = async () => ({
            comments: await judge.locator(":scope > button.comment").innerText(),
            marks: await live.locator(".flow:not(.measuring) :is(.jive-changed, .jive-removed)").count(),
            lightEditors: await live.locator(".editor.light").count(),
          });
          const readAgain = async () => {
            await setForeground(page, false);
            await setForeground(page, true);
          };
          yield* inBrowser("open a workflow beside its proposal, in the account's dark colors on a light computer", async () => {
            await page.setViewportSize({ width: 1280, height: 800 });
            await page.emulateMedia({ colorScheme: "light" });
            await page.addInitScript(() => sessionStorage.setItem("jive.session.token", "readings-fixture"));
            await playServers(page, { origin, answer });
            await page.goto(`${origin}/organizations?name=${organization}&tab=workflows&workflow=${today.name}`);
            await page.getByRole("radio", { name: "Side by side", exact: true }).click();
            await judge.getByText("1 running", { exact: true }).waitFor();
            await judge.locator(":scope > button.comment").filter({ hasText: "1" }).waitFor();
          });
          const before = yield* inBrowser("read what it shows", shown);
          expect(before).toMatchObject({ comments: "1", lightEditors: 0 });
          expect(before.marks).toBeGreaterThan(5);

          yield* inBrowser("get new readings", async () => {
            server.running = 2;
            await readAgain();
            await judge.getByText("2 running", { exact: true }).waitFor();
          });
          expect(yield* inBrowser("read what it shows with new readings", shown)).toEqual(before);

          expect(finishedEnds).toEqual([]);
          yield* inBrowser("open the finished figures, and get new readings while they show", async () => {
            await live.getByRole("button", { name: "Finished", exact: true }).click();
            await live.getByText("0 finished", { exact: true }).waitFor();
            server.running = 3;
            for (let times = 0; times < 2; times++) {
              await readAgain();
              await live.getByText("0 finished", { exact: true }).waitFor();
            }
            await live.getByRole("button", { name: "In progress", exact: true }).click();
            await judge.getByText("3 running", { exact: true }).waitFor();
          });
          // One read for each five-minute end, however often the tasks change or the page is left. An older server isn't asked.
          expect(finishedEnds.length > 0).toBe(isSplit);
          expect(new Set(finishedEnds).size).toBe(finishedEnds.length);

          yield* inBrowser("lose the readings", async () => {
            server.isBroken = true;
            await readAgain();
            await live.getByText("Task counts and metrics unavailable", { exact: true }).waitFor();
            await judge.getByText("3 running", { exact: true }).waitFor({ state: "detached" });
          });
          expect(yield* inBrowser("read what it shows without readings", shown)).toEqual(before);

          yield* inBrowser("get them back, and tap a step the proposal changes", async () => {
            server.isBroken = false;
            await readAgain();
            await judge.getByText("3 running", { exact: true }).waitFor();
            await clickInDiagram(judge.locator(".copy"));
            await page.getByRole("dialog", { name: "Comments on Step: Judge", exact: true }).getByText(comment.text, { exact: true }).waitFor();
            const panel = live.locator(".jive-panel .jive-difference");
            await panel.getByText("Changed in the proposed version:", { exact: true }).waitFor();
            await panel.getByText('New end states: "Jev has no credit".', { exact: true }).waitFor();
          });
          expect(pageErrors).toEqual([]);
        }),
      ),
    );
  },
  90_000,
);
