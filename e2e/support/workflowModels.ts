import { activityModelGroups, type WorkflowGraph } from "@jive-sh/workflow-platform";

/** The same model is installed on two accounts. Only the second can take new work. */
export function withAgentModels(graph: WorkflowGraph): WorkflowGraph {
  const inference = { provider: "agentic", type: "generative-inference", permissions: ["generate"] };
  const choices = [
    { resource: "primaryInference", model: "claude-opus-5-5" },
    { resource: "backupInference", model: "claude-opus-5-5" },
  ];
  return {
    ...graph,
    resources: { ...graph.resources, primaryInference: inference, backupInference: inference },
    modelGroups: { writing: { kind: "agent", title: "Writing", choices } },
    steps: graph.steps.map(step => step.kind !== "agent" ? step : {
      ...step, modelGroup: "writing",
      access: {
        ...(step.access ?? { services: [] }),
        resources: [...(step.access?.resources ?? []), ...choices.map(choice => choice.resource)],
      },
    }),
  };
}

export const memberModels = (graph: WorkflowGraph) => activityModelGroups({
  graph,
  resolve: ({ resource }) => {
    switch (resource) {
      case "primaryInference": return {
        icon: "anthropic", connector: "First account", plan: "Claude Max", available: false,
        windows: [{ window: "5h", remainingPercent: 0 }, { window: "7d", remainingPercent: null }],
      };
      case "backupInference": return {
        icon: "", connector: "Second account", plan: "Claude Max", available: true,
        windows: [{ window: "5h", remainingPercent: 62.5 }, { window: "7d", remainingPercent: 80, resetsAt: Date.now() + 78 * 60 * 60_000 }],
      };
      case "classifier": return { icon: "typesafe", connector: "Review account", available: true, windows: [] };
    }
  },
});
