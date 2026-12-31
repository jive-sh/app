import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Option } from "effect";
import { ABSENT } from "../testDoubles/absent";
import { arrival, diagramCalls, openApp, opened, resetApp, returnToApp, screen, servers } from "../testDoubles/drawnApp";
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

  test("says in its live line when run figures are read again, and when the new ones were read", async () => {
    const app = await openAt("&workflow=commentAnswering");
    // The line a screen reader follows: what it says is `aria-live` on the website and Android, and told to iOS.
    expect(app.page()).toMatch(/text \{"aria-live":"polite","color":"muted-color"[^\n]*\}\n\s*"Every run the server keeps, as of 12:00 PM"/);
    servers.forget("workflowView:stepStats");
    await app.press("Refresh run figures");
    expect(app.texts()).toContain("Every run the server keeps, as of 12:00 PM · Refreshing…");
    expect(app.texts()).toContain("Refreshing…");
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
  const resource = (name: string, provider: string, connectorPresent: boolean) => ({ name, provider, type: "repository", connectorPresent, binding: ABSENT });
  const READY = {
    name: PACKAGE,
    npmUrl: "https://example.com",
    status: "ready",
    version: "1.0.0",
    workflows: [{ name: "triage", resources: [resource("source", "git-host", true), resource("board", "task-board", false)] }],
  };

  beforeEach(() => {
    servers.answerWith("packageIndex:list", ({ kind }) =>
      kind === "workflow"
        ? [{ name: PACKAGE, kind, firstSeenAt: 1, npmUrl: "https://example.com" }]
        : kind === "connector"
          ? [{ name: "jive-connector-task-board-jira", kind, firstSeenAt: 1, npmUrl: "https://example.com" }]
          : [{ name: "jive-resource-provider-task-board", kind, firstSeenAt: 1, npmUrl: "https://example.com" }],
    );
    servers.answer("organizations:workflowCatalog", { canManage: true, packages: [READY] });
    servers.reply("dependencies:installAvailability", async () => ({ available: true }));
    servers.answer("dependencies:additions", { status: "read", additions: [] });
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

  test("adds a connector it needs first", async () => {
    servers.reply("dependencies:add", async () => ({ status: "committed", ...COMMIT, package: "jive-connector-task-board-jira" }));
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
          servers.answer("dependencies:additions", {
            status: "read",
            additions: [{ ...COMMIT, package: "jive-connector-task-board-jira", kind: "connector", addedBy: "amber", addedAt: NOW, deployed: true }],
          });
          await app.settle();
        },
      ],
      ["back", () => app.press("Back to Triage")],
    ]);
  });

  test("says why nothing can be added", async () => {
    servers.reply("dependencies:installAvailability", unreachable);
    servers.answer("organizations:workflowCatalog", { canManage: true, packages: [{ ...READY, status: "unavailable", version: ABSENT, workflows: [] }] });
    const app = await openSetup();
    await app.pressLast("Workflow");
    await walk(app, [["no access to the repository", () => app.press("Triage")]]);
  });
});
