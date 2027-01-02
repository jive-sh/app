import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Option } from "effect";
import { holds } from "../appUpdate/holds";
import { ABSENT } from "../testDoubles/absent";
import {
  announcements,
  arrival,
  cancelled,
  diagramCalls,
  fetched,
  openApp,
  opened,
  platform,
  pressBack,
  resetApp,
  returnToApp,
  screen,
  servers,
  sites,
  type DrawnApp,
} from "../testDoubles/drawnApp";
import { nothing, refusing, unreachable, walk } from "../testDoubles/walk";

/** An organization's Workflows tab, drawn whole in each of its states. The diagram is a box that keeps what it is given. */

const NOW = Date.UTC(2026, 10, 30, 12, 0);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const STUDIO = { name: "studio", codeRepositories: [], convexServer: { hosting: "managed", url: "https://studio.convex.cloud" } };
const GITHUB = {
  mount: "github",
  system: "github",
  name: "GitHub",
  connectHosts: ["app"],
  connect: { inputs: [], steps: [{ kind: "device-code" }, { kind: "done" }] },
  resourceTypes: ["repository"],
  offers: [{ provider: "git-host", resourceType: "repository", label: "Repositories", description: "", permissions: [] }],
  connections: [
    { connectionId: "github:one", accountName: "first", resources: [{ type: "repository", id: "7", name: "studio/infra" }], enabled: [] },
    { connectionId: "github:two", accountName: ABSENT, resources: ABSENT, enabled: [] },
  ],
  repositories: [{ id: "7", name: "studio/infra", connectionId: "github:one" }],
};
const GROUPS = { canConnect: true, categories: [{ kind: "git-host", name: "Git host", connectors: [GITHUB] }] };

const graph = (steps: ReadonlyArray<object>, more: object = {}) => ({
  description: "Answers comments.",
  events: [{ id: "arrived", kind: "http" }],
  steps,
  lines: [
    { id: "start", from: { event: "arrived" }, to: { step: "draftReply" } },
    { id: "done", from: { step: "draftReply", endState: "done" }, to: { end: "posted" } },
  ],
  ends: [{ id: "posted" }],
  ...more,
});
const DRAFT = { id: "draftReply", kind: "agent", endStates: ["done"], retention: { days: 3 } };
const CHILD = { id: "checkCase", kind: "workflow", endStates: ["done"], workflow: { name: "caseCheck" } };
const RUNNING = graph([DRAFT, CHILD]);
const PROPOSED = graph([DRAFT], { description: "  " });
const INNER = graph([{ id: "readCase", kind: "code", endStates: ["done"] }, CHILD], { description: "Checks a case." });

const FIGURES = {
  version: "1.2.0",
  package: {
    name: "jive-agentic-workflow-comment-answering",
    version: "0.4.0",
    repository: "https://github.com/jive-sh/jive-agentic-workflow-comment-answering",
  },
  queued: 1,
  inSteps: 2,
  ends: [
    { end: "posted", tasks: 8 },
    { end: "refused", tasks: 0 },
  ],
  budgets: { agents: { inUse: 1, limit: 3 }, cpu: { inUse: 0, limit: 0 } },
  runLimit: { inProgress: 2, limit: 5, overridden: true, per: { field: "comment", limit: 1 } },
};
const INSTALLED = { name: "commentAnswering", usesAgents: true, usesCode: true, registered: FIGURES };
const PLAIN = { name: "nightly", usesAgents: false, usesCode: false, registered: ABSENT };
const proposal = (ref: string, title: string) => ({ workflow: "commentAnswering", ref, title, source: "branch", updatedAt: NOW });

const COMMENTS = [
  {
    element: "step:draftReply",
    conversations: [
      {
        conversation: "one",
        comments: [
          {
            id: "c1",
            author: { kind: "person", account: "a" },
            text: "Why?",
            createdAt: NOW - DAY,
            reactions: [{ emoji: "👀", by: { kind: "agent", agent: "clanker" } }],
          },
          {
            id: "c0",
            author: { kind: "agent", agent: "clanker", workflow: "commentAnswering", run: "r" },
            text: "🤖: Because.",
            createdAt: NOW - DAY,
            reactions: [],
          },
          {
            id: "c2",
            author: { kind: "agent", agent: "clanker" },
            text: "🤖: **Plan** Do it",
            createdAt: NOW,
            editedAt: NOW,
            reactions: [{ emoji: "👍", by: { kind: "person", account: "a" } }],
          },
        ],
      },
    ],
  },
];

beforeEach(async () => {
  setSystemTime(NOW);
  await resetApp();
  servers.answer("organizations:list", [STUDIO]);
  servers.answer("organizations:requiredResources", []);
  servers.answer("organizationMemberships:list", { role: "owner", users: [] });
  servers.answer("connectors:groups", GROUPS);
  servers.answer("workflowView:list", [INSTALLED, PLAIN]);
  servers.answer("workflowView:workflowPause", false);
  servers.answer("workflowView:spendingLimit", { limit: ABSENT, reading: ABSENT, failedSince: ABSENT, holds: false });
  servers.answerWith("workflowView:workflow", ({ workflow }) => ({ graph: workflow === "commentAnswering" ? RUNNING : INNER, version: "1.2.0" }));
  servers.answer("workflows:requirements", []);
  servers.answer("proposals:list", []);
  servers.answerWith("proposals:get", ({ ref }) => ({ ...proposal(String(ref), "A proposal"), graph: PROPOSED }));
  servers.answer("workflowComments:list", COMMENTS);
  servers.answer("workflowView:counts", { lines: [{ line: "start", tasks: 1200 }] });
  servers.answer("workflowView:stepRuns", { page: [] });
  servers.answer("workflowView:stepStats", {
    calls: 0,
    running: 0,
    failed: 0,
    endStates: [],
    filesWritten: 0,
    tasks: 0,
    perTask: { wallSeconds: { median: 0 } },
  });
});
afterAll(() => {
  setSystemTime();
});

const openWorkflows = async () => {
  const app = await openApp();
  await app.press("Organizations");
  await app.press("Workflows");
  return app;
};
const openAt = async (query: string) => {
  arrival.maybeUrl = Option.some("https://jive.sh/organizations?name=studio&tab=workflows" + query);
  return await openApp();
};

describe("the workflows", () => {
  test("are listed under the organization's controls", async () => {
    const app = await openWorkflows();
    expect(app.tree()).toMatchSnapshot();
    await walk(app, [
      [
        "none",
        async () => {
          servers.answer("workflowView:list", []);
          await app.settle();
        },
      ],
      [
        "out of reach",
        async () => {
          servers.fail("workflowView:list", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
  });

  test("are chosen from the strip", async () => {
    const app = await openWorkflows();
    await app.press("All workflows");
    expect(app.tree()).toMatchSnapshot();
    await app.press("nightly");
    expect(app.tree()).toMatchSnapshot();
    await app.close();
  });

  test("stop and go on for an owner, who is told why they didn't", async () => {
    servers.reply("workflowView:setWorkflowPause", refusing("Only an owner can do that."));
    const app = await openWorkflows();
    await walk(app, [
      ["not stopped", () => app.press("Stop everything")],
      [
        "stopped",
        async () => {
          servers.reply("workflowView:setWorkflowPause", async () => ABSENT);
          servers.answer("workflowView:workflowPause", true);
          servers.answer("workflowView:spendingLimit", {
            limit: { limit: 20 },
            reading: { used: 12.5, readAt: NOW, resetsAt: NOW + DAY },
            failedSince: { at: NOW - DAY },
            holds: true,
          });
          await app.press("Stop everything");
        },
      ],
    ]);
    expect(servers.callsOf("workflowView:setWorkflowPause")).toEqual([{ paused: true }, { paused: true }]);
  });

  test("have a spending limit an owner sets", async () => {
    servers.reply("workflowView:setSpendingLimit", unreachable);
    const app = await openWorkflows();
    await walk(app, [
      ["typing one", () => app.press("Set spending limit")],
      [
        "no number",
        async () => {
          for (const refused of ["", "1e3", "1,000"]) {
            await app.type("Limit", refused);
            await app.press("Save limit");
          }
        },
      ],
      [
        "not saved",
        async () => {
          await app.type("Limit", " 12.5 ");
          await app.press("Save limit");
        },
      ],
      ["given up", () => app.press("Cancel")],
      [
        "one that holds",
        async () => {
          servers.answer("workflowView:spendingLimit", { limit: { limit: 20 }, reading: { used: 20, readAt: NOW }, failedSince: ABSENT, holds: true });
          await app.settle();
        },
      ],
      ["changing it", () => app.press("Change spending limit")],
    ]);
    expect(servers.callsOf("workflowView:setSpendingLimit")).toEqual([{ limit: 12.5 }]);
  });

  test("offer a member nothing to change, and say what can't be read", async () => {
    servers.answer("connectors:groups", { ...GROUPS, canConnect: false });
    const app = await openWorkflows();
    await walk(app, [
      ["a member", nothing],
      [
        "out of reach",
        async () => {
          servers.fail("workflowView:workflowPause", new TypeError("Network request failed"));
          servers.fail("workflowView:spendingLimit", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
  });
});

describe("one workflow", () => {
  test("shows its diagram, tasks, limits, runs and connections", async () => {
    servers.answer("workflows:requirements", [
      {
        name: "source",
        provider: "git-host",
        type: "repository",
        status: "bound",
        binding: { connection: "github:one", provider: "git-host", type: "repository", instance: "7" },
        use: { status: "worked", at: NOW, step: "draftReply", endState: "done" },
      },
      {
        name: "target",
        provider: "git-host",
        type: "repository",
        status: "bound",
        binding: { connection: "github:two", provider: "git-host", type: "repository", instance: "8" },
        use: { status: "failed", at: NOW, by: "step", name: "draftReply", reason: "refused" },
      },
      {
        name: "other",
        provider: "task-board",
        type: "board",
        status: "bound",
        binding: { connection: "jira:one", provider: "task-board", type: "board", instance: "b" },
        use: { status: "unused" },
      },
      {
        name: "older",
        provider: "task-board",
        type: "board",
        status: "bound",
        binding: { connection: "jira:one", provider: "task-board", type: "board", instance: "b" },
      },
      { name: "missing", provider: "compute", type: "worker", status: "unbound", reason: "Choose a worker" },
    ]);
    servers.answerWith("workflowView:stepRuns", ({ step }) => ({
      page:
        step === "draftReply"
          ? [
              { task: "t1", call: 1, status: "running", startedAt: NOW - MINUTE },
              { task: "t2", call: 1, status: "ended", startedAt: NOW - DAY, endedAt: NOW, endState: "done" },
            ]
          : [{ task: "t1", call: 1, status: "ended", startedAt: NOW - 2 * MINUTE, error: "boom" }],
    }));
    servers.answerWith("workflowView:stepStats", ({ step }) =>
      step === "draftReply"
        ? { calls: 5, running: 1, failed: 1, endStates: [{ endState: "done", runs: 2 }], filesWritten: 3, tasks: 4, perTask: { wallSeconds: { median: 130 } } }
        : { calls: 0, running: 0, failed: 0, endStates: [], filesWritten: 0, tasks: 0, perTask: { wallSeconds: { median: 0 } } },
    );
    servers.reply("workflowView:setBudgets", refusing("Only an owner can do that."));
    servers.reply("workflowView:setRunLimit", async () => ABSENT);
    const app = await openWorkflows();
    await walk(app, [
      ["all of it", () => app.press("Open commentAnswering, 11 tasks")],
      ["a limit that isn't changed", () => app.press("Raise commentAnswering's agent limit")],
      ["its package opened", () => app.press("jive-agentic-workflow-comment-answering")],
      [
        "the run limits",
        async () => {
          await app.press("Lower commentAnswering's run limit");
          await app.press("Use definition");
        },
      ],
      [
        "no overall limit",
        async () => {
          servers.answer("workflowView:list", [
            { ...INSTALLED, registered: { ...FIGURES, runLimit: { inProgress: 0, limit: ABSENT, overridden: false, per: ABSENT } } },
          ]);
          await app.settle();
        },
      ],
      ["one set", () => app.press("Set run limit")],
      [
        "a package from elsewhere",
        async () => {
          servers.answer("workflowView:list", [
            { ...INSTALLED, registered: { ...FIGURES, package: { ...FIGURES.package, repository: "https://github.com/jive-sh/.." } } },
          ]);
          await app.settle();
        },
      ],
      [
        "an older server's figures",
        async () => {
          const { runLimit: _, package: __, ...older } = FIGURES;
          servers.answer("workflowView:list", [{ ...INSTALLED, registered: older }]);
          await app.settle();
        },
      ],
      [
        "runs out of reach",
        async () => {
          servers.fail("workflowView:stepRuns", new TypeError("Network request failed"));
          servers.fail("workflowView:stepStats", new TypeError("Network request failed"));
          servers.fail("workflowView:counts", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
    expect(servers.callsOf("workflowView:setBudgets")).toEqual([{ workflow: "commentAnswering", budgets: { agents: 4, cpu: 0 } }]);
    expect(servers.callsOf("workflowView:setRunLimit")).toEqual([
      { workflow: "commentAnswering", limit: 4 },
      { workflow: "commentAnswering", limit: ABSENT },
      { workflow: "commentAnswering", limit: 1 },
    ]);
    expect(opened).toEqual(["https://github.com/jive-sh/jive-agentic-workflow-comment-answering"]);
  });

  test("whose graph can't be read says so, and opens after Retry", async () => {
    servers.answer("workflowView:workflow", { graph: { name: "commentAnswering" }, version: "1.2.0" });
    const app = await openAt("&workflow=commentAnswering");
    expect(app.tree()).toContain("Workflows couldn’t open.");
    servers.answer("workflowView:workflow", { graph: RUNNING, version: "1.2.0" });
    await app.press("Retry");
    expect(app.tree()).not.toContain("Workflows couldn’t open.");
    expect(app.tree()).toContain("diagram {");
    await app.close();
  });

  test("reads where its runs stopped and what they produced once, not on each change, and again when asked", async () => {
    const app = await openAt("&workflow=commentAnswering");
    // One read is a query for each of its two steps.
    const reads = () => servers.asked.filter(({ name }) => name === "workflowView:stepStats").length;
    expect(reads()).toBe(2);
    expect(app.texts()).toContain("Every run the server keeps, as of 12:00 PM");
    for (let change = 1; change <= 60; change++) {
      servers.answer("workflowView:stepStats", {
        calls: change,
        running: 0,
        failed: 0,
        endStates: [{ endState: "done", runs: change }],
        filesWritten: 0,
        tasks: change,
        perTask: { wallSeconds: { median: 0 } },
      });
      servers.answer("workflowView:counts", { lines: [{ line: "start", tasks: 1200 + change }] });
      await app.settle();
    }
    await returnToApp();
    await app.settle();
    expect(reads()).toBe(2);
    expect(app.texts()).not.toContain("■ done · 60 runs");
    await app.press("Refresh run figures");
    expect(reads()).toBe(4);
    expect(app.texts()).toContain("■ done · 60 runs");
    await app.close();
  });

  test("says which step's older runs a newer server left out, and counts a task moved to an agent step by hand", async () => {
    servers.answerWith("workflowView:stepStats", ({ step }) => ({
      calls: 1,
      running: 0,
      failed: 0,
      endStates: [{ endState: "done", runs: 1 }],
      filesWritten: 0,
      tasks: 1,
      perTask: { wallSeconds: { median: 0 } },
      cpuSeconds: { own: 1, child: 0, childUnknownRuns: 1 },
      ...(step === "draftReply" ? { countedSince: NOW - DAY } : {}),
    }));
    servers.answer("workflowView:counts", { lines: [{ line: "start", tasks: 2 }], manual: [{ step: "draftReply", tasks: 1 }] });
    const app = await openAt("&workflow=commentAnswering");
    // Under where runs stopped and under what they produced.
    const coverage = "Every run the server keeps, except older runs of draftReply, as of 12:00 PM";
    expect(app.texts().filter((text) => text === coverage)).toHaveLength(2);
    expect(app.texts()).toContain("3 queue entries");
    await app.close();
  });

  test.each(["android", "ios"])("announces the start and end of a run figures refresh on %s", async (os) => {
    platform.OS = os;
    const app = await openAt("&workflow=commentAnswering");
    expect(announcements).toEqual([]);
    // The line a screen reader follows: what it says is `aria-live` on the website and Android, and told to iOS.
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Every run the server keeps, as of 12:00 PM"/);
    servers.forget("workflowView:stepStats");
    await app.press("Refresh run figures");
    expect(app.texts()).toContain("Every run the server keeps, as of 12:00 PM · Refreshing…");
    expect(app.texts()).toContain("Refreshing…");
    const status = "Every run the server keeps, as of 12:00 PM";
    const refreshing = `${status} · Refreshing…`;
    expect(announcements).toEqual(os === "ios" ? [refreshing] : []);
    servers.answer("workflowView:stepStats", {
      calls: 1,
      running: 0,
      failed: 0,
      endStates: [{ endState: "done", runs: 1 }],
      filesWritten: 0,
      tasks: 1,
      perTask: { wallSeconds: { median: 0 } },
    });
    await app.settle();
    expect(app.texts()).toContain("Every run the server keeps, as of 12:00 PM");
    expect(app.texts()).not.toContain("Every run the server keeps, as of 12:00 PM · Refreshing…");
    expect(app.texts()).toContain("■ done · 1 run");
    expect(announcements).toEqual(os === "ios" ? [refreshing, status] : []);
    await app.close();
  });

  test.each(["android", "ios"])("keeps the live region mounted and announces retry after an initial run-figures failure on %s", async (os) => {
    platform.OS = os;
    servers.fail("workflowView:stepStats", new Error("Stats unavailable"));
    const app = await openAt("&workflow=commentAnswering");
    expect(announcements).toEqual([]);
    // The polite live region is already mounted on the initial failure branch before the person taps Refresh.
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*button /);
    servers.forget("workflowView:stepStats");
    await app.press("Refresh run figures");
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Refreshing run figures…"/);
    expect(app.texts()).toContain("Refreshing…");
    expect(announcements).toEqual(os === "ios" ? ["Refreshing run figures…"] : []);
    servers.fail("workflowView:stepStats", new Error("Still unavailable"));
    await app.settle();
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Couldn’t refresh run figures\."/);
    expect(app.texts()).toContain("Refresh run figures");
    expect(announcements).toEqual(os === "ios" ? ["Refreshing run figures…", "Couldn’t refresh run figures."] : []);
    servers.forget("workflowView:stepStats");
    await app.press("Refresh run figures");
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Refreshing run figures…"/);
    expect(announcements).toEqual(os === "ios" ? ["Refreshing run figures…", "Couldn’t refresh run figures.", "Refreshing run figures…"] : []);
    servers.answer("workflowView:stepStats", {
      calls: 1,
      running: 0,
      failed: 0,
      endStates: [{ endState: "done", runs: 1 }],
      filesWritten: 0,
      tasks: 1,
      perTask: { wallSeconds: { median: 0 } },
    });
    await app.settle();
    const status = "Every run the server keeps, as of 12:00 PM";
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Every run the server keeps, as of 12:00 PM"/);
    expect(app.texts()).toContain("■ done · 1 run");
    expect(announcements).toEqual(os === "ios" ? ["Refreshing run figures…", "Couldn’t refresh run figures.", "Refreshing run figures…", status] : []);
    await app.close();
  });

  test("shows its proposals, one compared with today's", async () => {
    servers.answer("proposals:list", [proposal("pull/2", "Shorter replies"), proposal("mock/later", "Later")]);
    const app = await openWorkflows();
    await walk(app, [
      ["today's", () => app.press("Open commentAnswering, 11 tasks")],
      ["the proposed one", () => app.press("Proposed")],
      ["the others", () => app.press("Other proposals")],
      ["another", () => app.press("Later")],
      ["back to today's", () => app.press("Current")],
    ]);
  });

  test("pans beside the version it is compared with", async () => {
    Object.assign(screen, { width: 1280, height: 800 });
    servers.answer("proposals:list", [proposal("pull/2", "Shorter replies")]);
    const app = await openWorkflows();
    await app.press("Open commentAnswering, 11 tasks");
    await app.press("Side by side");
    await app.tell("diagram", "onPan", { dx: 3, dy: -4 });
    expect(diagramCalls).toEqual(["pan 3 -4"]);
    await app.close();
  });

  test("is drawn side by side on a wide screen", async () => {
    Object.assign(screen, { width: 1280, height: 800 });
    servers.answer("proposals:list", [proposal("pull/2", "Shorter replies")]);
    const app = await openWorkflows();
    await app.press("Open commentAnswering, 11 tasks");
    await walk(app, [
      ["both", () => app.press("Side by side")],
      ["with comments beside them", () => app.tell("diagram", "onElement", { workflow: "commentAnswering", key: "step:draftReply" })],
      [
        "on a screen that became narrow",
        async () => {
          Object.assign(screen, { width: 412, height: 915 });
          await app.press("Close comments");
        },
      ],
    ]);
  });

  test("has comments on its elements, which are answered and approved", async () => {
    servers.reply("workflowComments:add", unreachable);
    servers.reply("workflowComments:react", async () => ABSENT);
    const app = await openAt("&workflow=commentAnswering&element=step%3AdraftReply&comment=c2");
    await walk(app, [
      ["the comments", nothing],
      ["an agent tagged", () => app.type("Reply", "Thanks @cl")],
      ["its name filled in", () => app.press("Tag clanker")],
      ["not sent", () => app.press("Send")],
      [
        "sent",
        async () => {
          servers.reply("workflowComments:add", async () => ({ comment: "c3" }));
          await app.press("Send");
        },
      ],
      ["the plan approved", () => app.press("👍 Approve plan")],
      [
        "a new conversation",
        async () => {
          await app.type("New comment", "Another");
          await app.pressLast("Send");
        },
      ],
      ["closed", () => app.press("Close comments")],
      [
        "on an element nobody commented on",
        () => app.tell("diagram", "onElement", { workflow: "commentAnswering", key: "line:step.draftReply.done>end.posted" }),
      ],
      [
        "out of reach",
        async () => {
          servers.fail("workflowComments:list", new TypeError("Network request failed"));
          await app.settle();
        },
      ],
    ]);
    const on = { workflow: "commentAnswering", version: { kind: "current" }, element: "step:draftReply" };
    const reply = { ...on, conversation: "one", text: "Thanks @clanker" };
    expect(servers.callsOf("workflowComments:add")).toEqual([reply, reply, { ...on, text: "Another" }]);
    expect(servers.callsOf("workflowComments:react")).toEqual([{ comment: "c2", emoji: "👍", on: true }]);
  });

  test("keeps what is typed for one step off another, and has it again on the first", async () => {
    const app = await openAt("&workflow=commentAnswering");
    const open = (key: string) => app.tell("diagram", "onElement", { workflow: "commentAnswering", key });
    await open("step:draftReply");
    await app.type("New comment", "Half a thought");
    await open("line:step.draftReply.done>end.posted");
    expect(app.tree()).not.toContain("Half a thought");
    await app.type("New comment", "Another one");
    await open("step:draftReply");
    expect(app.tree()).toContain(`"value":"Half a thought"`);
    expect(app.tree()).not.toContain("Another one");
    await app.close();
  });

  test("a comment being written holds off a restart into an update", async () => {
    const app = await openAt("&workflow=commentAnswering&element=step%3AdraftReply");
    expect(holds.getHolding()).toEqual([]);
    await app.type("New comment", "Half a thought");
    expect(holds.getHolding()).toEqual(["form"]);
    await app.type("New comment", "");
    expect(holds.getHolding()).toEqual([]);
    await app.close();
  });

  const tapStep = (app: DrawnApp) => app.tell("diagram", "onElement", { workflow: "commentAnswering", key: "step:draftReply" });

  test.each([
    { OS: "android", where: "the page", query: "", key: "step:draftReply", workflow: "commentAnswering", step: "Draft reply" },
    { OS: "ios", where: "the page", query: "", key: "step:draftReply", workflow: "commentAnswering", step: "Draft reply" },
    { OS: "android", where: "a step's workflow", query: "&subworkflow=checkCase", key: "step:readCase", workflow: "caseCheck", step: "Read case" },
  ])("on $OS, comments opened from $where are drawn over it, and it stays as it was", async ({ OS, query, key, workflow, step }) => {
    platform.OS = OS;
    const app = await openAt("&workflow=commentAnswering" + query);
    const before = app.tree();
    await app.tell("diagram", "onElement", { workflow, key });
    // They come after the page and its scroller, which hold nothing of them.
    const lines = app.tree().split("\n");
    const start = lines.findIndex((line) => line.includes(`"aria-label":"Comments on Step: ${step}"`));
    expect(lines.slice(0, start).join("\n")).toBe(before);
    await app.press("Close comments");
    expect(app.tree()).toBe(before);
    await app.close();
  });

  test("Back closes the comments before it leaves the page", async () => {
    const app = await openAt("&workflow=commentAnswering");
    const before = app.tree();
    await tapStep(app);
    expect(await pressBack()).toBe(true);
    await app.settle();
    expect(app.tree()).toBe(before);
    expect(await pressBack()).toBe(false);
    await app.close();
  });

  test("comments stay open, with what was typed, on a phone that is turned or unfolded", async () => {
    const app = await openAt("&workflow=commentAnswering&element=step%3AdraftReply&comment=c2");
    await app.type("New comment", "Half a thought");
    for (const { width, comments, drawn } of [
      { width: 740, comments: [], drawn: /"aria-label":"Comments on Step: Draft reply"[^\n]*"width":400/ },
      { width: 412, comments: COMMENTS, drawn: /"aria-label":"Comments on Step: Draft reply"[^\n]*"width":"100%"/ },
    ]) {
      Object.assign(screen, { width });
      // The page reads the phone's new size as it is drawn again, here for an answer that changed.
      servers.answer("workflowComments:list", comments);
      await app.settle();
      expect(app.tree()).toMatch(drawn);
      expect(app.tree()).toContain(`"value":"Half a thought"`);
    }
    await app.close();
  });

  test("the list of organizations is never under the comments", async () => {
    const app = await openAt("&workflow=commentAnswering");
    await tapStep(app);
    await app.type("New comment", "Half a thought");
    await app.press("studio");
    expect(app.pressable()).not.toContain("Close comments");
    await app.press("studio");
    expect(app.pressable()).toContain("Close comments");
    expect(app.tree()).toContain(`"value":"Half a thought"`);
    await app.close();
  });

  test("opens the workflow of a step, and the one in that", async () => {
    const app = await openAt("&workflow=commentAnswering");
    await walk(app, [
      ["the step's workflow", () => app.press("Open Check case")],
      ["its link copied", () => app.press("Copy link")],
      ["the one in it", () => app.press("Open Check case")],
      ["its comments", () => app.tell("diagram", "onElement", { workflow: "caseCheck", key: "step:readCase" })],
      [
        "back",
        async () => {
          await app.press("Close comments");
          await app.press("‹ Back to Check case");
        },
      ],
      [
        "one that is gone",
        async () => {
          servers.answer("workflowView:workflow", ABSENT);
          await app.settle();
        },
      ],
    ]);
    expect(opened).toEqual(["copied https://jive.sh/organizations?name=studio&tab=workflows&workflow=commentAnswering&subworkflow=checkCase"]);
  });

  test("fills the screen with its diagram, and keeps doing so in a step's workflow", async () => {
    const app = await openAt("&workflow=commentAnswering");
    await app.tell("diagram", "onFullscreenChange", true);
    expect(app.tree()).toMatchSnapshot();
    await app.tell("diagram", "onElement", { workflow: "commentAnswering", key: "step:draftReply" });
    expect(app.tree()).toMatchSnapshot();
    await app.tell("diagram", "onOpenSubWorkflow", "checkCase");
    expect(app.tree()).toMatchSnapshot();
    await app.tell("diagram", "onFullscreenChange", false);
    expect(app.tree()).toMatchSnapshot();
    await app.close();
  });

  test.each([
    { name: "a proposal's step", query: "&workflow=commentAnswering&version=pull%2F2&subworkflow=checkCase" },
    { name: "a comment in a proposal", query: "&workflow=commentAnswering&version=pull%2F2&element=end%3Aposted&comment=c1" },
    { name: "a workflow that isn't installed", query: "&workflow=elsewhere" },
  ])("$name opens from its address", async ({ name, query }) => {
    servers.answer("proposals:list", [proposal("pull/2", "Shorter replies"), proposal("main", "Main")]);
    servers.answerWith("proposals:get", ({ workflow, ref }) => ({ ...proposal(String(ref), "A proposal"), graph: workflow === "caseCheck" ? INNER : RUNNING }));
    const app = await openAt(query);
    await walk(app, [[name, nothing]]);
  });

  const titledDraft = (title: string) => graph([{ ...DRAFT, activity: { title, description: "", effects: [] } }]);
  const elsewhere = (ref: string, title: string) => ({ ...proposal(ref, title), workflow: "elsewhere" });

  test.each([
    { name: "a proposal gives a different title", proposed: titledDraft("Write a shorter reply"), heading: "Step: Write a shorter reply" },
    { name: "a proposal gives no title", proposed: graph([DRAFT]), heading: "Step: Draft reply" },
    { name: "a proposal removes the step", proposed: graph([{ id: "other", kind: "code", endStates: ["done"] }]), heading: "Step: Draft reply" },
  ])("on an uninstalled workflow's Today (main) view, comments take step titles from main when $name", async ({ proposed, heading }) => {
    const main = titledDraft("Write the reply");
    servers.answer("proposals:list", [elsewhere("pull/2", "Shorter replies"), elsewhere("main", "Main")]);
    servers.answerWith("proposals:get", ({ ref }) => ({
      ...elsewhere(String(ref), ref === "main" ? "Main" : "Shorter replies"),
      graph: ref === "main" ? main : proposed,
    }));
    const app = await openAt("&workflow=elsewhere&version=main&element=step%3AdraftReply");
    expect(app.texts()).toContain("Step: Write the reply");
    expect(app.texts()).not.toContain(heading);
    expect(app.tree()).toContain(`"aria-label":"Comments on Step: Write the reply"`);

    await app.press("Close comments");
    await app.press("Proposed");
    await app.tell("diagram", "onElement", { workflow: "elsewhere", key: "step:draftReply" });
    expect(app.texts()).toContain(heading);
    expect(app.texts()).not.toContain("Step: Write the reply");
    expect(app.tree()).toContain(`"aria-label":"Comments on ${heading}"`);

    await app.press("Close comments");
    await app.press("Today (main)");
    await app.tell("diagram", "onElement", { workflow: "elsewhere", key: "step:draftReply" });
    expect(app.texts()).toContain("Step: Write the reply");
    expect(app.texts()).not.toContain(heading);
    await app.close();
  });

  test("on an uninstalled workflow with only main, comments take step titles from main", async () => {
    const main = titledDraft("Write the reply");
    servers.answer("proposals:list", [elsewhere("main", "Main")]);
    servers.answer("proposals:get", { ...elsewhere("main", "Main"), graph: main });
    const app = await openAt("&workflow=elsewhere");
    await app.tell("diagram", "onElement", { workflow: "elsewhere", key: "step:draftReply" });
    expect(app.texts()).toContain("Step: Write the reply");
    expect(app.texts()).not.toContain("Step: Draft reply");
    expect(app.tree()).toContain(`"aria-label":"Comments on Step: Write the reply"`);
    await app.close();
  });

  test.each([
    { name: "loading", answer: () => {} },
    { name: "a version that is gone", answer: () => servers.answer("workflowView:workflow", ABSENT) },
    { name: "out of reach", answer: () => servers.fail("workflowView:workflow", new TypeError("Network request failed")) },
  ])("$name", async ({ name, answer }) => {
    servers.forget("workflowView:workflow");
    answer();
    const app = await openAt("&workflow=commentAnswering");
    await walk(app, [[name, nothing]]);
  });
});

describe("adding a workflow", () => {
  const PACKAGE = "jive-agentic-workflow-triage";
  const resource = (name: string, provider: string, type: string, connectorPresent: boolean) => ({ name, provider, type, connectorPresent, binding: ABSENT });
  const READY = {
    name: PACKAGE,
    npmUrl: "https://example.com",
    status: "ready",
    version: "1.0.0",
    workflows: [{ name: "triage", resources: [resource("source", "git-host", "repository", true), resource("board", "task-board", "board", false)] }],
  };

  const indexed = (name: string, kind: unknown) => ({ name, kind, firstSeenAt: 1, npmUrl: "https://example.com" });
  /** Jive's public package index, with these connectors. */
  const indexConnectors = (...systems: ReadonlyArray<string>) => {
    servers.answerWith("packageIndex:list", ({ kind }) =>
      kind === "workflow"
        ? [indexed(PACKAGE, kind)]
        : kind === "connector"
          ? systems.map((system) => indexed("jive-connector-" + system, kind))
          : ["git-host", "object-store", "static-site-host", "task-board"].map((provided) => indexed("jive-resource-provider-" + provided, kind)),
    );
  };
  const npmPage = (system: string) => `https://registry.npmjs.org/jive-connector-${system}/latest`;
  const release = (...dependencies: ReadonlyArray<string>) =>
    Response.json({ version: "0.5.0", dependencies: Object.fromEntries(dependencies.map((name) => [name, "1.0.0"])) });
  /** Has npm answer for a connector with what its newest version depends on. */
  const publish = (system: string, ...dependencies: ReadonlyArray<string>) => {
    sites.set(npmPage(system), () => release(...dependencies));
  };
  /** Has the request for a connector's npm record fail. */
  const cutOff = (system: string) => {
    sites.set(npmPage(system), () => {
      throw new TypeError("Network request failed");
    });
  };

  beforeEach(() => {
    indexConnectors("jira");
    publish("jira", "effect", "jive-resource-provider-task-board");
    servers.answer("organizations:workflowCatalog", { canManage: true, packages: [READY] });
    servers.reply("dependencies:installAvailability", async () => ({ available: true }));
    servers.answer("dependencies:additions", { status: "read", additions: [] });
    servers.answer("connectors:request", { warning: "It can read and write boards." });
  });
  const COMMIT = { package: PACKAGE, version: "1.0.0", commit: "0123456789abcdef0123456789abcdef01234567", repository: "studio/infra" };
  const openSetup = async () => {
    const app = await openWorkflows();
    await app.press("All workflows");
    await app.press("+ Add workflow");
    return app;
  };

  test("shows what it needs, commits it and says when it runs", async () => {
    servers.reply("dependencies:add", async () => ({ status: "refused", reason: "Only an owner can add packages." }));
    const app = await openSetup();
    await walk(app, [
      ["choosing", nothing],
      ["the packages", () => app.pressLast("Workflow")],
      ["one chosen", () => app.press("Triage")],
      ["refused", () => app.press("Add workflow")],
      [
        "added",
        async () => {
          servers.reply("dependencies:add", async () => ({ status: "committed", ...COMMIT }));
          await app.press("Add workflow");
        },
      ],
      [
        "deployed",
        async () => {
          servers.answer("dependencies:additions", {
            status: "read",
            additions: [{ ...COMMIT, kind: "workflow", addedBy: "amber", addedAt: NOW, deployed: true }],
          });
          await app.settle();
        },
      ],
      ["closed", () => app.press("Close")],
    ]);
  });

  const JIRA_COMMIT = { ...COMMIT, package: "jive-connector-jira" };
  const JIRA_DEPLOYED = { status: "read", additions: [{ ...JIRA_COMMIT, kind: "connector", addedBy: "amber", addedAt: NOW, deployed: true }] };
  const BOARDS = { provider: "task-board", resourceType: "board" };
  const JIRA = {
    mount: "jira",
    system: "jira",
    name: "Jira",
    connectHosts: ["app"],
    connect: GITHUB.connect,
    resourceTypes: ["board"],
    offers: [{ ...BOARDS, label: "Boards", description: "", permissions: [] }],
    connections: [],
  };
  /** Has the organization's server run these connectors for task boards, beside GitHub for git hosts. */
  const installTaskBoards = (...connectors: ReadonlyArray<object>) => {
    servers.answer("connectors:groups", { ...GROUPS, categories: [...GROUPS.categories, { kind: "task-board", name: "Task board", connectors }] });
  };
  const openAddConnector = async () => {
    const app = await openSetup();
    await app.pressLast("Workflow");
    await app.press("Triage");
    await app.press("Add task board connector");
    return app;
  };
  /** Opens the list of connectors, answers which of these it has, and closes it. */
  const choicesAmong = async (app: DrawnApp, labels: ReadonlyArray<string>) => {
    await app.press("Connector");
    const pressable = app.pressable();
    await app.press("Connector");
    return labels.filter((label) => pressable.includes(label));
  };
  /** Every request for a connector's npm record, in order. */
  const npmReads = () => fetched.filter((address) => address.startsWith("https://registry.npmjs.org/"));
  const NOTHING_CHECKED =
    "Couldn’t check which connectors you can install. npm didn’t return their details. Check your internet connection, then go back and try again.";

  test("adds a connector it needs first", async () => {
    servers.reply("dependencies:add", async () => ({ status: "committed", ...JIRA_COMMIT }));
    const app = await openSetup();
    await app.pressLast("Workflow");
    await app.press("Triage");
    await walk(app, [
      ["the connector", () => app.press("Add task board connector")],
      ["its version read", nothing],
      ["installed", () => app.press("+ Install connector")],
      [
        "starting",
        async () => {
          servers.answer("dependencies:additions", JIRA_DEPLOYED);
          await app.settle();
        },
      ],
      ["back", () => app.press("Back to Triage")],
    ]);
  });

  test("signs in to a connector it installed", async () => {
    servers.reply("dependencies:add", async () => ({ status: "committed", ...JIRA_COMMIT }));
    servers.reply("connectors:startSignIn", async () => ({ status: "completed", step: { kind: "done", connectionId: "jira:1" } }));
    const app = await openAddConnector();
    await app.press("+ Install connector");
    expect(servers.callsOf("dependencies:add")).toEqual([{ package: "jive-connector-jira" }]);
    servers.answer("dependencies:additions", JIRA_DEPLOYED);
    installTaskBoards(JIRA);
    await app.settle();
    await app.press("Connect jira");
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ mount: "jira", inputs: {}, requested: [BOARDS] }]);
    // Signed in, the page is back at the workflow.
    expect(app.pressable()).not.toContain("Back to Triage");
    await app.close();
  });

  test("lists the connector's permissions first, with what the workflow needs checked, and asks for exactly what stays checked", async () => {
    const COMMENTS_TYPE = { provider: "task-board", resourceType: "comment" };
    const boards = {
      ...BOARDS,
      label: "Boards",
      description: "",
      permissions: ["write:board"],
      permissionCapabilities: { "write:board": ["Move cards on a board"] },
      neededBy: { workflows: ["nightly"], repositories: [] },
    };
    const comments = { ...COMMENTS_TYPE, label: "Comments", description: "", permissions: ["write:comment"], neededBy: { workflows: [], repositories: [] } };
    installTaskBoards({ ...JIRA, offers: [boards, comments] });
    servers.forget("connectors:request");
    servers.reply("connectors:startSignIn", async () => ({ status: "completed", step: { kind: "done", connectionId: "jira:1" } }));
    const app = await openAddConnector();
    // Until the warning is read, nobody can sign in past it.
    expect(app.texts()).toContain("Connect jira");
    expect(app.pressable()).not.toContain("Connect jira");
    servers.answer("connectors:request", { warning: "It can read and write boards." });
    await app.settle();
    const texts = app.texts();
    const start = texts.indexOf("Permissions");
    expect(texts.slice(start, texts.indexOf("Back to Triage") + 1)).toEqual([
      "Permissions",
      "✓",
      "Boards",
      "write:board",
      "•",
      "Move cards on a board",
      "Needed by",
      "Workflows",
      "•",
      "triage",
      "•",
      "nightly",
      "Comments",
      "write:comment",
      "Jira will grant",
      "It can read and write boards.",
      "Connect jira",
      "Back to Triage",
    ]);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Boards"[^}]*"checked":true/);
    expect(app.page()).toMatch(/checkbox \{[^}]*"aria-label":"Comments"[^}]*"checked":false/);
    expect(app.pressable()).toContain("Connect jira");

    const unmet = "⚠ Boards won’t work for triage, because they aren’t checked.";
    expect(texts).not.toContain(unmet);
    await app.tick("Boards");
    expect(app.texts()).toContain(unmet);
    expect(app.pressable()).not.toContain("Connect jira");
    await app.tick("Comments");
    expect(app.texts()).toContain(unmet);
    await app.press("Connect jira");
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ mount: "jira", inputs: {}, requested: [COMMENTS_TYPE] }]);
    const warnings = servers.asked.filter(({ name }) => name === "connectors:request").map(({ args }) => args);
    expect(warnings).toContainEqual({ mount: "jira", requested: [BOARDS] });
    expect(warnings).toContainEqual({ mount: "jira", requested: [COMMENTS_TYPE] });
    await app.close();
  });

  test("offers another connector after installing one", async () => {
    servers.reply("dependencies:add", async () => ({ status: "committed", ...JIRA_COMMIT }));
    indexConnectors("jira", "linear");
    publish("linear", "jive-resource-provider-task-board");
    const app = await openAddConnector();
    await app.press("Connector");
    await app.press("jira");
    await app.press("+ Install connector");
    servers.answer("dependencies:additions", JIRA_DEPLOYED);
    installTaskBoards(JIRA);
    await app.settle();
    expect(app.pressable()).toContain("Connect jira");
    await app.press("Connector");
    await app.press("linear");
    expect(app.pressable()).not.toContain("Connect jira");
    servers.reply("dependencies:add", async () => ({ status: "committed", ...COMMIT, package: "jive-connector-linear" }));
    await app.press("+ Install connector");
    expect(servers.callsOf("dependencies:add")).toEqual([{ package: "jive-connector-jira" }, { package: "jive-connector-linear" }]);
    expect(app.texts()).toContain("linear");
    expect(app.texts()).toContain("◌ Deploying");
    await app.close();
  });

  test("goes straight to sign-in for a connector the organization has, in the index or not, without asking npm", async () => {
    installTaskBoards(JIRA);
    const app = await openAddConnector();
    expect(app.pressable()).toContain("Connect jira");
    indexConnectors();
    await app.settle();
    expect(app.pressable()).toContain("Connect jira");
    expect(npmReads()).toEqual([]);
    await app.close();
  });

  test("keeps a sign-in open while npm's answers arrive", async () => {
    const answer = Promise.withResolvers<Response>();
    sites.set(npmPage("linear"), () => answer.promise);
    indexConnectors("linear");
    installTaskBoards(JIRA);
    servers.reply("connectors:startSignIn", async () => ({
      status: "waiting",
      requestId: "r1",
      step: {
        kind: "device-code",
        verificationUrl: "https://example.com/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + 10 * MINUTE,
        pollAfterMs: 5 * MINUTE,
      },
    }));
    const app = await openAddConnector();
    await app.press("Connect jira");
    answer.resolve(release("jive-resource-provider-task-board"));
    await app.settle();
    expect(app.texts()).toContain("ABCD-1234");
    await app.close();
  });

  test("tells two installed connectors for one system apart", async () => {
    servers.reply("connectors:startSignIn", async () => ({ status: "completed", step: { kind: "done", connectionId: "taskBoardJira:1" } }));
    installTaskBoards(JIRA, { ...JIRA, mount: "taskBoardJira" });
    const app = await openAddConnector();
    expect(app.texts()).toContain("Choose a connector");
    await app.press("Connector");
    await app.press("jira (taskBoardJira)");
    await app.press("Connect jira");
    expect(servers.callsOf("connectors:startSignIn")).toEqual([{ mount: "taskBoardJira", inputs: {}, requested: [BOARDS] }]);
    await app.close();
  });

  test("offers a connector for every kind it provides, and for no other, reading npm once for each package", async () => {
    const systems = ["cloudflare", "github", "jira", "maple", "task-board-jira"];
    indexConnectors(...systems);
    publish("cloudflare", "effect", "jive-resource-provider-object-store", "jive-resource-provider-static-site-host");
    publish("maple", "jive-resource-provider-observability");
    // The retired layout, a package for one kind and system.
    publish("task-board-jira", "jive-abstract-connector", "jive-abstract-connector-task-board");
    const app = await openAddConnector();
    const offeredFor = async (kind: string) => {
      await app.press("Kind");
      await app.press(kind);
      return await choicesAmong(app, systems);
    };
    expect(await choicesAmong(app, systems)).toEqual(["jira"]);
    expect(await offeredFor("object-store")).toEqual(["cloudflare"]);
    expect(await offeredFor("static-site-host")).toEqual(["cloudflare"]);
    expect(await offeredFor("git-host")).toEqual(["github"]);
    expect(app.pressable()).toContain("Connect github");
    expect(await offeredFor("task-board")).toEqual(["jira"]);
    expect(npmReads()).toEqual(["cloudflare", "jira", "maple", "task-board-jira"].map(npmPage));
    await app.close();
  });

  test("doesn't offer to install what the organization has for another kind, or what left npm", async () => {
    indexConnectors("github", "jira");
    publish("github", "jive-resource-provider-git-host", "jive-resource-provider-task-board");
    sites.set(npmPage("jira"), () => new Response('"Not Found"', { status: 404 }));
    const app = await openAddConnector();
    expect(app.texts()).toContain("None yet");
    expect(app.texts()).not.toContain(NOTHING_CHECKED);
    expect(npmReads()).toEqual([npmPage("jira")]);
    await app.close();
  });

  test("doesn't offer to install the skill-sync connector, and still signs in to an installed one", async () => {
    indexConnectors("jira", "skill-sync");
    publish("skill-sync", "jive-resource-provider-task-board");
    const app = await openAddConnector();
    expect(await choicesAmong(app, ["jira", "skill-sync"])).toEqual(["jira"]);
    expect(npmReads()).toEqual([npmPage("jira")]);
    installTaskBoards({ ...JIRA, mount: "skill-sync", system: "skill-sync", name: "Skill Sync" });
    await app.settle();
    expect(await choicesAmong(app, ["jira", "skill-sync"])).toEqual(["jira", "skill-sync"]);
    await app.press("Connector");
    await app.press("skill-sync");
    expect(app.pressable()).toContain("Connect skill-sync");
    await app.close();
  });

  test("reads as loading until npm answered for every connector, and cancels what it still waits for when left", async () => {
    const answer = Promise.withResolvers<Response>();
    sites.set(npmPage("linear"), () => answer.promise);
    sites.set(npmPage("maple"), () => Promise.withResolvers<Response>().promise);
    indexConnectors("jira", "linear");
    const app = await openAddConnector();
    expect(app.texts()).toContain("Loading…");
    expect(app.pressable()).not.toContain("+ Install connector");
    expect(await choicesAmong(app, ["jira", "linear"])).toEqual(["jira"]);
    answer.resolve(release("jive-resource-provider-task-board"));
    await app.settle();
    expect(app.texts()).toContain("Choose a connector");
    expect(await choicesAmong(app, ["jira", "linear"])).toEqual(["jira", "linear"]);
    indexConnectors("jira", "linear", "maple");
    await app.settle();
    expect(npmReads()).toEqual(["jira", "linear", "maple"].map(npmPage));
    expect(cancelled).not.toContain(npmPage("maple"));
    await app.press("Back to Triage");
    expect(cancelled).toContain(npmPage("maple"));
    await app.close();
  });

  test("says that npm is out of reach, and still offers what the organization has", async () => {
    indexConnectors("linear", "maple");
    cutOff("linear");
    cutOff("maple");
    const app = await openAddConnector();
    expect(app.texts()).toContain("Unavailable");
    expect(app.texts()).not.toContain("None yet");
    expect(app.texts()).toContain(NOTHING_CHECKED);
    installTaskBoards(JIRA);
    await app.settle();
    expect(app.pressable()).toContain("Connect jira");
    expect(app.texts()).toContain(NOTHING_CHECKED);
    await app.close();
  });

  test("names the connector npm said nothing readable about, and still offers the others", async () => {
    indexConnectors("jira", "linear");
    sites.set(npmPage("linear"), () => new Response("{}", { status: 503 }));
    const app = await openAddConnector();
    expect(app.pressable()).toContain("+ Install connector");
    expect(app.texts()).toContain(
      "Couldn’t check every connector you can install. npm didn’t return the details of linear. Check your internet connection, then go back and try again.",
    );
    await app.close();
  });

  test("doesn't say there is none when the list of connectors can't be read", async () => {
    servers.answerWith("packageIndex:list", ({ kind }) => (kind === "workflow" ? [indexed(PACKAGE, kind)] : new TypeError("Network request failed")));
    const app = await openAddConnector();
    expect(app.texts()).toContain("Unavailable");
    expect(app.texts()).not.toContain("None yet");
    await app.close();
  });

  test("says why nothing can be added", async () => {
    servers.reply("dependencies:installAvailability", unreachable);
    servers.answer("organizations:workflowCatalog", { canManage: true, packages: [{ ...READY, status: "unavailable", version: ABSENT, workflows: [] }] });
    const app = await openSetup();
    await app.pressLast("Workflow");
    await walk(app, [["no access to the repository", () => app.press("Triage")]]);
  });
});
