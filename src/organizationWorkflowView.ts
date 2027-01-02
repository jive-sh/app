import type { SpendingLimit, WorkflowGraph } from "@jive-sh/workflow-platform";
import { Option, pipe, Schema } from "effect";
import { makeFunctionReference, type OrNothing } from "./convex/functions";
import { organizationCalls } from "./convex";
import { useDecodedRead, useMappedRead, useMappedReads, useOrganizationQueries, useOrganizationQuery } from "./liveQueries";
import { serverUnavailableProblem } from "./problem";
import type { Organization } from "./session";
import { Graph } from "./workflowDiagram/graph";
import { WorkflowCounts } from "./workflowRuns";

/**
 * An organization's workflows as a member sees them, read from the organization's own server with a locally derived
 * organization session. These include the installed workflows with their counts (`workflowView:list`), each
 * workflow's resources (`workflows:requirements`), its proposed versions (`proposals:list`, `proposals:get`) and the
 * comments on its elements (`workflowComments:*`). Jive's own server keeps none of it.
 */

const Budget = Schema.Struct({ inUse: Schema.Number, limit: Schema.Number });
/** A workflow's limits: its agent steps' and its code steps' runs now, and how many may run at once. */
const WorkflowBudgets = Schema.Struct({ agents: Budget, cpu: Budget });
export type WorkflowBudgets = typeof WorkflowBudgets.Type;

/** How many of a workflow's tasks run at once: over all, none without such a limit, and for each value of a field. */
const WorkflowRunLimit = pipe(
  Schema.Struct({
    inProgress: Schema.Number,
    maybeLimit: Schema.OptionFromNullOr(Schema.Number),
    overridden: Schema.Boolean,
    maybePer: Schema.OptionFromNullOr(Schema.Struct({ field: Schema.String, limit: Schema.Number })),
  }),
  Schema.encodeKeys({ maybeLimit: "limit", maybePer: "per" }),
);
export type WorkflowRunLimit = typeof WorkflowRunLimit.Type;

const PackageSource = pipe(
  Schema.Struct({ name: Schema.String, version: Schema.String, maybeRepository: Schema.OptionFromOptionalKey(Schema.String) }),
  Schema.encodeKeys({ maybeRepository: "repository" }),
);
export type PackageSource = typeof PackageSource.Type;

/** A workflow's tasks now: queued on lines, in steps, and at each end state. An older server names no package or run limit. */
const WorkflowFigures = pipe(
  Schema.Struct({
    version: Schema.String,
    maybePackage: Schema.OptionFromOptionalKey(PackageSource),
    queued: Schema.Number,
    inSteps: Schema.Number,
    ends: Schema.Array(Schema.Struct({ end: Schema.String, tasks: Schema.Number })),
    /** How many of its agent and code steps run now, and how many may run at once. */
    budgets: WorkflowBudgets,
    maybeRunLimit: Schema.OptionFromOptionalKey(WorkflowRunLimit),
  }),
  Schema.encodeKeys({ maybePackage: "package", maybeRunLimit: "runLimit" }),
);

/** One installed workflow and its figures, none until it is registered. */
const InstalledWorkflow = pipe(
  Schema.Struct({ name: Schema.String, usesAgents: Schema.Boolean, usesCode: Schema.Boolean, maybeFigures: Schema.OptionFromNullOr(WorkflowFigures) }),
  Schema.encodeKeys({ maybeFigures: "registered" }),
);
export type InstalledWorkflow = typeof InstalledWorkflow.Type;
/** The same as the organization's server answers it. */
export type InstalledWorkflowAnswer = typeof InstalledWorkflow.Encoded;

const WorkflowResourceUse = Schema.Union([
  Schema.Struct({ status: Schema.Literal("worked"), at: Schema.Number, step: Schema.String, endState: Schema.String }),
  Schema.Struct({ status: Schema.Literal("failed"), at: Schema.Number, by: Schema.Literals(["step", "machine"]), name: Schema.String, reason: Schema.String }),
  Schema.Struct({ status: Schema.Literal("unused") }),
]);

export type WorkflowResourceUse = typeof WorkflowResourceUse.Type;

const declared = { name: Schema.String, provider: Schema.String, type: Schema.String };
const BoundRequirement = pipe(
  Schema.Struct({
    ...declared,
    status: Schema.Literal("bound"),
    binding: Schema.Struct({ connection: Schema.String, provider: Schema.String, type: Schema.String, instance: Schema.String }),
    maybeUse: Schema.OptionFromOptionalKey(WorkflowResourceUse),
  }),
  Schema.encodeKeys({ maybeUse: "use" }),
);
const UnboundRequirement = Schema.Struct({ ...declared, status: Schema.Literal("unbound"), reason: Schema.String });
/** A declared resource, its binding and latest recorded use, or the reason it is unbound. */
const ResourceRequirement = Schema.Union([BoundRequirement, UnboundRequirement]);
export type ResourceRequirement = typeof ResourceRequirement.Type;
type Declared = Pick<ResourceRequirement, keyof typeof declared>;
/** Written as its two parts, which the names of saved copies are made from. */
type RequirementAnswer = Declared & (Omit<typeof BoundRequirement.Encoded, keyof Declared> | Omit<typeof UnboundRequirement.Encoded, keyof Declared>);

/** A proposed version of a workflow, by its ref: a branch name or `pull/<number>`. */
export interface ProposalSummary {
  readonly workflow: string;
  readonly ref: string;
  readonly title: string;
  readonly source: string;
  readonly updatedAt: number;
}

/** A workflow's graph, as registered or as proposed. */
const Drawn = Schema.Struct({ graph: Graph });
export type DrawnWorkflow = typeof Drawn.Type;

/** Which version of a workflow a comment is on. */
export type CommentVersion = { readonly kind: "current" } | { readonly kind: "proposal"; readonly ref: string };

const Person = Schema.Struct({ kind: Schema.Literal("person"), account: Schema.String });
const Agent = Schema.Struct({ kind: Schema.Literal("agent"), agent: Schema.String });
const AgentAuthor = pipe(
  Schema.Struct({ ...Agent.fields, maybeWorkflow: Schema.OptionFromOptionalKey(Schema.String), maybeRun: Schema.OptionFromOptionalKey(Schema.String) }),
  Schema.encodeKeys({ maybeWorkflow: "workflow", maybeRun: "run" }),
);
const WorkflowComment = pipe(
  Schema.Struct({
    id: Schema.String,
    author: Schema.Union([Person, AgentAuthor]),
    text: Schema.String,
    createdAt: Schema.Number,
    maybeEditedAt: Schema.OptionFromOptionalKey(Schema.Number),
    reactions: Schema.Array(Schema.Struct({ emoji: Schema.String, by: Schema.Union([Person, Agent]) })),
  }),
  Schema.encodeKeys({ maybeEditedAt: "editedAt" }),
);
export type WorkflowComment = typeof WorkflowComment.Type;

/** One element's conversations, each its first comment and its replies, oldest first. */
const ElementComments = Schema.Struct({
  element: Schema.String,
  conversations: Schema.Array(Schema.Struct({ conversation: Schema.String, comments: Schema.Array(WorkflowComment) })),
});
export type ElementComments = typeof ElementComments.Type;

const installedWorkflows = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<typeof InstalledWorkflow.Encoded>>("workflowView:list");
const workflowPause = makeFunctionReference<"query", Record<string, never>, boolean>("workflowView:workflowPause");
const setWorkflowPause = makeFunctionReference<"mutation", { paused: boolean }, unknown>("workflowView:setWorkflowPause");
const requirements = makeFunctionReference<"query", { workflow: string }, ReadonlyArray<RequirementAnswer>>("workflows:requirements");
const proposals = makeFunctionReference<"query", { workflow: string }, ReadonlyArray<ProposalSummary>>("proposals:list");
const proposal = makeFunctionReference<"query", { workflow: string; ref: string }, OrNothing<ProposalSummary & { readonly graph: WorkflowGraph }>>(
  "proposals:get",
);
const registered = makeFunctionReference<"query", { workflow: string }, OrNothing<{ readonly graph: WorkflowGraph; readonly version: string }>>(
  "workflowView:workflow",
);
const comments = makeFunctionReference<"query", { workflow: string; version: CommentVersion }, ReadonlyArray<typeof ElementComments.Encoded>>(
  "workflowComments:list",
);
type NewComment = { readonly workflow: string; readonly version: CommentVersion; readonly element: string; readonly text: string };
const addComment = makeFunctionReference<"mutation", NewComment | (NewComment & { readonly conversation: string }), { readonly comment: string }>(
  "workflowComments:add",
);
const setBudgets = makeFunctionReference<"mutation", { workflow: string; budgets: { agents: number; cpu: number } }, unknown>("workflowView:setBudgets");
/** Null goes back to the workflow's own definition. */
const RunLimitChange = pipe(
  Schema.Struct({ workflow: Schema.String, maybeLimit: Schema.OptionFromNullOr(Schema.Number) }),
  Schema.encodeKeys({ maybeLimit: "limit" }),
);
const setRunLimit = makeFunctionReference<"mutation", typeof RunLimitChange.Encoded, unknown>("workflowView:setRunLimit");
const spendingLimit = makeFunctionReference<"query", Record<string, never>, SpendingLimit.SpendingLimitState>("workflowView:spendingLimit");
const workflowCounts = makeFunctionReference<"query", { workflow: string }, typeof WorkflowCounts.Encoded>("workflowView:counts");
const setSpendingLimit = makeFunctionReference<"mutation", { limit: number }, unknown>("workflowView:setSpendingLimit");
const react = makeFunctionReference<"mutation", { comment: string; emoji: string; on: boolean }, unknown>("workflowComments:react");

/** The dashboard's reads on the organization's server, by the names the workflow platform's `WorkforceQueries` gives them. */
export const WORKFLOW_VIEW_QUERIES = {
  activityNow: "workflowView:activityNow",
  activityFinished: "workflowView:activityFinished",
  activityRuntime: "workflowView:activityRuntime",
  workflow: "workflowView:workflow",
  counts: "workflowView:counts",
  tasksAt: "workflowView:tasksAt",
  stepStats: "workflowView:stepStats",
  stepRuns: "workflowView:stepRuns",
  task: "workflowView:task",
} as const;

type Org = Pick<Organization, "name" | "convexServer">;

/** What is shown when Jive records no server for the organization. */
export const WORKFLOWS_UNAVAILABLE = serverUnavailableProblem("workflows");

const readWorkflows = Schema.decodeUnknownResult(Schema.Array(InstalledWorkflow));
export const useInstalledWorkflows = (organization: Org) =>
  useDecodedRead(useOrganizationQuery(organization, { query: installedWorkflows, args: {}, unavailable: WORKFLOWS_UNAVAILABLE }), readWorkflows);

export const useOrganizationWorkflowPause = (organization: Org) =>
  useOrganizationQuery(organization, { query: workflowPause, args: {}, unavailable: WORKFLOWS_UNAVAILABLE });

export async function setOrganizationWorkflowPause(organization: Org, paused: boolean): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setWorkflowPause, { paused });
}

/** What a query about one workflow is asked with. It is skipped while there is none to ask about. */
const aboutWorkflow = (maybeWorkflow: Option.Option<string>) =>
  Option.match(maybeWorkflow, { onNone: () => "skip" as const, onSome: (workflow) => ({ workflow }) });

const readRequirements = Schema.decodeUnknownResult(Schema.Array(ResourceRequirement));
export const useWorkflowRequirements = (organization: Org, maybeWorkflow: Option.Option<string>) =>
  useDecodedRead(
    useOrganizationQuery(organization, { query: requirements, args: aboutWorkflow(maybeWorkflow), unavailable: WORKFLOWS_UNAVAILABLE }),
    readRequirements,
  );

export const useWorkflowProposals = (organization: Org, workflow: string) =>
  useOrganizationQuery(organization, { query: proposals, args: { workflow }, unavailable: WORKFLOWS_UNAVAILABLE });

export interface ProposalAddress {
  readonly workflow: string;
  readonly ref: string;
}
/** Throws for a graph this version can't read, as drawing it would: `WorkflowErrorBoundary` then says so and offers Retry. */
const readDrawn = Schema.decodeUnknownSync(Schema.OptionFromNullOr(Drawn));
/** One proposal's graph, none when that version isn't kept. */
export const useProposal = (organization: Org, maybeAddress: Option.Option<ProposalAddress>) =>
  useMappedRead(
    useOrganizationQuery(organization, { query: proposal, args: Option.getOrElse(maybeAddress, () => "skip" as const), unavailable: WORKFLOWS_UNAVAILABLE }),
    readDrawn,
  );

/** The proposals of several workflows under one ref, in their order, such as the ones a proposal's sub-workflow steps run. */
export const useProposals = (organization: Org, addresses: ReadonlyArray<ProposalAddress>) =>
  useMappedReads(
    useOrganizationQueries(organization, { calls: addresses.map((args) => ({ query: proposal, args, cache: true })), unavailable: WORKFLOWS_UNAVAILABLE }),
    readDrawn,
  );

/** The graph a workflow runs now, as registered on the organization's server. None when it isn't registered. */
export const useRegisteredGraph = (organization: Org, maybeWorkflow: Option.Option<string>) =>
  useMappedRead(useOrganizationQuery(organization, { query: registered, args: aboutWorkflow(maybeWorkflow), unavailable: WORKFLOWS_UNAVAILABLE }), readDrawn);

const readComments = Schema.decodeUnknownResult(Schema.Array(ElementComments));
export const useWorkflowComments = (organization: Org, args: { readonly workflow: string; readonly version: CommentVersion }) =>
  useDecodedRead(useOrganizationQuery(organization, { query: comments, args, unavailable: WORKFLOWS_UNAVAILABLE }), readComments);

/** Adds a comment to a conversation, or starts one. */
export async function postComment(
  organization: Org,
  { comment, maybeConversation }: { readonly comment: NewComment; readonly maybeConversation: Option.Option<string> },
): Promise<string> {
  const { text, ...on } = comment;
  const conversation = Option.match(maybeConversation, { onNone: () => ({}), onSome: (conversation) => ({ conversation }) });
  return (await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(addComment, { ...on, ...conversation, text })).comment;
}

export async function setReaction(organization: Org, input: { readonly comment: string; readonly emoji: string; readonly on: boolean }): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(react, input);
}

/** The version a page address names (`current`, or a proposal's ref) as a comment names it. */
export const commentVersionOf = (version: string): CommentVersion => (version === "current" ? { kind: "current" } : { kind: "proposal", ref: version });

/** How many comments each element has, its conversations' first comments and replies together. */
export const commentCountsOf = (elements: ReadonlyArray<ElementComments>): ReadonlyMap<string, number> =>
  new Map(elements.map((element) => [element.element, element.conversations.reduce((sum, conversation) => sum + conversation.comments.length, 0)]));

/** The agents a comment can tag: the one the organization's comment-answering workflow answers as. */
export const TAGGABLE_AGENTS: ReadonlyArray<string> = ["clanker"];

/** Sets how many of a workflow's agent steps and code steps may run at once; the organization's server lets only an owner. */
export async function setWorkflowBudgets(
  organization: Org,
  input: { readonly workflow: string; readonly budgets: { readonly agents: number; readonly cpu: number } },
): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setBudgets, { workflow: input.workflow, budgets: { ...input.budgets } });
}

/** Sets how many of a workflow's tasks may run at once, or with none goes back to what its definition says. */
export async function setWorkflowRunLimit(organization: Org, input: typeof RunLimitChange.Type): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setRunLimit, Schema.encodeSync(RunLimitChange)(input));
}

export const useOrganizationSpendingLimit = (organization: Org) =>
  useOrganizationQuery(organization, { query: spendingLimit, args: {}, unavailable: WORKFLOWS_UNAVAILABLE });

const readCounts = Schema.decodeUnknownResult(WorkflowCounts);
export const useWorkflowCounts = (organization: Org, workflow: string) =>
  useDecodedRead(useOrganizationQuery(organization, { query: workflowCounts, args: { workflow }, unavailable: WORKFLOWS_UNAVAILABLE }), readCounts);

export async function setOrganizationSpendingLimit(organization: Org, limit: number): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setSpendingLimit, { limit });
}
