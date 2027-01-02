import { activityModelGroups, MODEL_BINDING_DEFAULTS, type ActivityModelBinding, type WorkflowGraph } from "@jive-sh/workflow-platform";
import { Option, Schema } from "effect";

type Access = NonNullable<WorkflowGraph["steps"][number]["access"]>;
/** What a step may use already, and these resources too. */
const accessTo = ({ maybeAccess, resources }: { readonly maybeAccess: Option.Option<Access>; readonly resources: ReadonlyArray<string> }): Access => {
  const access: Access = Option.getOrElse(maybeAccess, () => ({ services: [] }));
  return { ...access, resources: [...Option.getOrElse(Option.fromUndefinedOr(access.resources), () => []), ...resources] };
};

/** The same model is installed on two accounts. Only the backup can take new work. */
export function withAgentModels(graph: WorkflowGraph, order: "primary-first" | "backup-first" | "skill-writers" = "primary-first"): WorkflowGraph {
  const inference = { provider: "agentic", type: "generative-inference", permissions: ["generate"] };
  const priority = [
    { resource: "primaryInference", model: "claude-opus-5-5" },
    { resource: "backupInference", model: "claude-opus-5-5" },
  ];
  if (order === "skill-writers") {
    priority.push({ resource: "thirdInference", model: "claude-opus-5-5" }, { resource: "codexInference", model: "gpt-6.2-sol" });
  }
  const choices = order === "backup-first" ? priority.toReversed() : priority;
  return {
    ...graph,
    resources: {
      ...Option.getOrElse(Option.fromUndefinedOr(graph.resources), () => ({})),
      ...Object.fromEntries(choices.map(({ resource }) => [resource, inference])),
    },
    modelGroups: { writing: { kind: "agent", title: order === "skill-writers" ? "Skill writers" : "Writing", choices } },
    steps: graph.steps.map((step) =>
      step.kind !== "agent"
        ? step
        : {
            ...step,
            modelGroup: "writing",
            access: accessTo({ maybeAccess: Option.fromUndefinedOr(step.access), resources: choices.map((choice) => choice.resource) }),
          },
    ),
  };
}

/** A window whose use nobody has measured, as the platform takes it. */
const unmeasured = (window: string) =>
  Schema.encodeSync(
    Schema.Struct({ window: Schema.String, maybeRemaining: Schema.OptionFromNullOr(Schema.Number) }).pipe(
      Schema.encodeKeys({ maybeRemaining: "remainingPercent" }),
    ),
  )({ window, maybeRemaining: Option.none() });

/** Which of a member's accounts gives a workflow its models, by the resource the workflow names. */
const accounts = (): ReadonlyMap<string, ActivityModelBinding> =>
  new Map([
    [
      "primaryInference",
      {
        ...MODEL_BINDING_DEFAULTS,
        icon: "anthropic",
        connector: "First account",
        maybePlan: Option.some("Claude Max"),
        available: false,
        maybeWindows: Option.some([{ window: "5h", remainingPercent: 0 }, unmeasured("7d")]),
      },
    ],
    [
      "backupInference",
      {
        ...MODEL_BINDING_DEFAULTS,
        icon: "",
        connector: "Second account",
        maybePlan: Option.some("Claude Max"),
        available: true,
        maybeWindows: Option.some([
          { window: "5h", remainingPercent: 62.5 },
          { window: "7d", remainingPercent: 80, resetsAt: Date.now() + 78 * 60 * 60_000 },
        ]),
      },
    ],
    ["classifier", { ...MODEL_BINDING_DEFAULTS, icon: "typesafe", connector: "Review account", available: true, maybeWindows: Option.some([]) }],
  ]);

/** What the published comment answering workflow calls the same accounts. Its other writers have none. */
const PUBLISHED_NAMES = new Map([
  ["writer1", "primaryInference"],
  ["writer2", "backupInference"],
  ["styleJudge", "classifier"],
]);

export const memberModels = (graph: WorkflowGraph) =>
  activityModelGroups({
    graph,
    resolve: ({ resource }) => Option.fromUndefinedOr(accounts().get(Option.getOrElse(Option.fromUndefinedOr(PUBLISHED_NAMES.get(resource)), () => resource))),
  });
