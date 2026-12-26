import type { SpendingLimit, WorkflowGraph } from "@jive-sh/workflow-platform";
import { makeFunctionReference } from "./convex/functions";
import { organizationCalls } from "./convex";
import { useOrganizationQueries, useOrganizationQuery, type LiveRead } from "./liveQueries";
import type { Organization } from "./session";

/**
 * An organization's workflows as a member sees them, read from the organization's own server with the token Jive's
 * server signs for the signed-in account: the installed workflows with their counts (`workflowView:list`), each
 * workflow's resources (`workflows:requirements`), its proposed versions (`proposals:list`, `proposals:get`) and the
 * comments on its elements (`workflowComments:*`). Jive's own server keeps none of it.
 */

/** One installed workflow and its tasks now: queued on lines, in steps, and at each end state; null until it is registered. */
export interface InstalledWorkflow {
  readonly name: string;
  readonly usesAgents: boolean;
  readonly usesCode: boolean;
  readonly registered: null | {
    readonly version: string;
    readonly package?: { readonly name: string; readonly version: string; readonly repository?: string };
    readonly queued: number;
    readonly inSteps: number;
    readonly ends: ReadonlyArray<{ readonly end: string; readonly tasks: number }>;
    /** How many of its agent and code steps run now, and how many may run at once. */
    readonly budgets: WorkflowBudgets;
    readonly runLimit?: WorkflowRunLimit;
  };
}

export interface WorkflowRunLimit {
  readonly inProgress: number;
  readonly limit: number | null;
  readonly overridden: boolean;
  readonly per: { readonly field: string; readonly limit: number } | null;
}

/** A workflow's limits: its agent steps' and its code steps' runs now, and how many may run at once. */
export interface WorkflowBudgets {
  readonly agents: { readonly inUse: number; readonly limit: number };
  readonly cpu: { readonly inUse: number; readonly limit: number };
}

export type WorkflowResourceUse =
  | { readonly status: "worked"; readonly at: number; readonly step: string; readonly endState: string }
  | { readonly status: "failed"; readonly at: number; readonly by: "step" | "machine"; readonly name: string; readonly reason: string }
  | { readonly status: "unused" };

/** A declared resource, its binding and latest recorded use, or the reason it is unbound. */
export type ResourceRequirement = { readonly name: string; readonly provider: string; readonly type: string } & (
  | { readonly status: "bound"; readonly binding: { readonly connection: string; readonly provider: string; readonly type: string; readonly instance: string }; readonly use?: WorkflowResourceUse }
  | { readonly status: "unbound"; readonly reason: string }
);

/** A proposed version of a workflow, by its ref: a branch name or `pull/<number>`. */
export interface ProposalSummary {
  readonly workflow: string;
  readonly ref: string;
  readonly title: string;
  readonly source: string;
  readonly updatedAt: number;
}

/** Which version of a workflow a comment is on. */
export type CommentVersion = { readonly kind: "current" } | { readonly kind: "proposal"; readonly ref: string };

export type CommentAuthor =
  | { readonly kind: "person"; readonly account: string }
  | { readonly kind: "agent"; readonly agent: string; readonly workflow?: string; readonly run?: string };

export interface WorkflowComment {
  readonly id: string;
  readonly author: CommentAuthor;
  readonly text: string;
  readonly createdAt: number;
  readonly editedAt?: number;
  readonly reactions: ReadonlyArray<{ readonly emoji: string; readonly by: { readonly kind: "person"; readonly account: string } | { readonly kind: "agent"; readonly agent: string } }>;
}

/** One element's conversations, each its first comment and its replies, oldest first. */
export interface ElementComments {
  readonly element: string;
  readonly conversations: ReadonlyArray<{ readonly conversation: string; readonly comments: ReadonlyArray<WorkflowComment> }>;
}

const installedWorkflows = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<InstalledWorkflow>>("workflowView:list");
const workflowPause = makeFunctionReference<"query", Record<string, never>, boolean>("workflowView:workflowPause");
const setWorkflowPause = makeFunctionReference<"mutation", { paused: boolean }, null>("workflowView:setWorkflowPause");
const requirements = makeFunctionReference<"query", { workflow: string }, ReadonlyArray<ResourceRequirement>>("workflows:requirements");
const proposals = makeFunctionReference<"query", { workflow: string }, ReadonlyArray<ProposalSummary>>("proposals:list");
const proposal = makeFunctionReference<"query", { workflow: string; ref: string }, (ProposalSummary & { readonly graph: WorkflowGraph }) | null>("proposals:get");
const registered = makeFunctionReference<"query", { workflow: string }, { readonly graph: WorkflowGraph; readonly version: string } | null>("workflowView:workflow");
const comments = makeFunctionReference<"query", { workflow: string; version: CommentVersion }, ReadonlyArray<ElementComments>>("workflowComments:list");
const addComment = makeFunctionReference<"mutation", { workflow: string; version: CommentVersion; element: string; conversation?: string; text: string }, { readonly comment: string }>("workflowComments:add");
const setBudgets = makeFunctionReference<"mutation", { workflow: string; budgets: { agents: number; cpu: number } }, null>("workflowView:setBudgets");
const setRunLimit = makeFunctionReference<"mutation", { workflow: string; limit: number | null }, null>("workflowView:setRunLimit");
const spendingLimit = makeFunctionReference<"query", Record<string, never>, SpendingLimit.SpendingLimitState>("workflowView:spendingLimit");
const workflowCounts = makeFunctionReference<"query", { workflow: string }, {
  readonly lines: ReadonlyArray<{ readonly line: string; readonly tasks: number }>;
}>("workflowView:counts");
const setSpendingLimit = makeFunctionReference<"mutation", { limit: number }, null>("workflowView:setSpendingLimit");
const react = makeFunctionReference<"mutation", { comment: string; emoji: string; on: boolean }, null>("workflowComments:react");

/** The dashboard's reads on the organization's server, by the names the workflow platform's `WorkforceQueries` gives them. */
export const WORKFLOW_VIEW_QUERIES = {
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
export const WORKFLOWS_UNAVAILABLE = "Workflows unavailable";

export const useInstalledWorkflows = (organization: Org) =>
  useOrganizationQuery(organization, { query: installedWorkflows, args: {}, unavailable: WORKFLOWS_UNAVAILABLE });

export const useOrganizationWorkflowPause = (organization: Org) =>
  useOrganizationQuery(organization, { query: workflowPause, args: {}, unavailable: WORKFLOWS_UNAVAILABLE });

export async function setOrganizationWorkflowPause(organization: Org, paused: boolean): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setWorkflowPause, { paused });
}

export const useWorkflowRequirements = (organization: Org, workflow: string | undefined) =>
  useOrganizationQuery(organization, { query: requirements, args: workflow === undefined ? "skip" : { workflow }, unavailable: WORKFLOWS_UNAVAILABLE });

export const useWorkflowProposals = (organization: Org, workflow: string | undefined) =>
  useOrganizationQuery(organization, { query: proposals, args: workflow === undefined ? "skip" : { workflow }, unavailable: WORKFLOWS_UNAVAILABLE });

export const useProposal = (organization: Org, input: { readonly workflow: string; readonly ref: string } | undefined) =>
  useOrganizationQuery(organization, { query: proposal, args: input ?? "skip", unavailable: WORKFLOWS_UNAVAILABLE });

/** The proposals of several workflows under one ref, in their order, such as the ones a proposal's sub-workflow steps run. */
export const useProposals = (organization: Org, { workflows, ref }: { readonly workflows: ReadonlyArray<string>; readonly ref: string }) =>
  useOrganizationQueries(organization, { calls: workflows.map((workflow) => ({ query: proposal, args: { workflow, ref }, cache: true })), unavailable: WORKFLOWS_UNAVAILABLE });

/** The graph a workflow runs now, as registered on the organization's server. */
export const useRegisteredGraph = (organization: Org, workflow: string | undefined) =>
  useOrganizationQuery(organization, { query: registered, args: workflow === undefined ? "skip" : { workflow }, unavailable: WORKFLOWS_UNAVAILABLE });

export const useWorkflowComments = (organization: Org, input: { readonly workflow: string; readonly version: CommentVersion } | undefined): LiveRead<ReadonlyArray<ElementComments>> =>
  useOrganizationQuery(organization, { query: comments, args: input ?? "skip", unavailable: WORKFLOWS_UNAVAILABLE });

export async function postComment(organization: Org, input: { readonly workflow: string; readonly version: CommentVersion; readonly element: string; readonly conversation?: string; readonly text: string }): Promise<string> {
  return (await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(addComment, input)).comment;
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

/** An agent's post starts with "🤖:", as every comment source the comment-answering workflow posts to shows it. */
export const isAgentPost = (comment: WorkflowComment): boolean => comment.author.kind === "agent";

/** Sets how many of a workflow's agent steps and code steps may run at once; the organization's server lets only an owner. */
export async function setWorkflowBudgets(organization: Org, input: { readonly workflow: string; readonly budgets: { readonly agents: number; readonly cpu: number } }): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setBudgets, { workflow: input.workflow, budgets: { ...input.budgets } });
}

export async function setWorkflowRunLimit(organization: Org, input: { readonly workflow: string; readonly limit: number | null }): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setRunLimit, input);
}

export const useOrganizationSpendingLimit = (organization: Org) =>
  useOrganizationQuery(organization, { query: spendingLimit, args: {}, unavailable: WORKFLOWS_UNAVAILABLE });

export const useWorkflowCounts = (organization: Org, workflow: string) =>
  useOrganizationQuery(organization, { query: workflowCounts, args: { workflow }, unavailable: WORKFLOWS_UNAVAILABLE });

export async function setOrganizationSpendingLimit(organization: Org, limit: number): Promise<void> {
  await organizationCalls(organization, WORKFLOWS_UNAVAILABLE).mutation(setSpendingLimit, { limit });
}
