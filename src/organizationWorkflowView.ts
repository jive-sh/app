import type { SpendingLimit } from "@jive-sh/workflow-platform";
import { makeFunctionReference } from "convex/server";
import { organizationServerOf, useOrganizationServerQuery, type OrganizationServerRead } from "./organizationConnectorsData";
import { Problem } from "./problem";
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

/** A workflow's graph, as the workflow platform keeps it; the diagram reads it, the page only passes it on. */
export type WorkflowGraphData = { readonly name: string } & Readonly<Record<string, unknown>>;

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
const proposal = makeFunctionReference<"query", { workflow: string; ref: string }, (ProposalSummary & { readonly graph: WorkflowGraphData }) | null>("proposals:get");
const registered = makeFunctionReference<"query", { workflow: string }, { readonly graph: WorkflowGraphData; readonly version: string } | null>("workflowView:workflow");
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
  workflow: "workflowView:workflow",
  counts: "workflowView:counts",
  tasksAt: "workflowView:tasksAt",
  stepStats: "workflowView:stepStats",
  stepRuns: "workflowView:stepRuns",
  task: "workflowView:task",
} as const;

type Org = Pick<Organization, "name" | "convexServer">;

const unavailable = <T>(read: OrganizationServerRead<T>, client: unknown, enabled: boolean): OrganizationServerRead<T> =>
  client === undefined && enabled ? { status: "error", error: new Problem("Workflows unavailable") } : read;

export function useInstalledWorkflows(organization: Org): OrganizationServerRead<ReadonlyArray<InstalledWorkflow>> {
  const client = organizationServerOf(organization);
  return unavailable(useOrganizationServerQuery({ client, query: installedWorkflows, enabled: true }), client, true);
}

export function useOrganizationWorkflowPause(organization: Org) {
  const client = organizationServerOf(organization);
  return unavailable(useOrganizationServerQuery({ client, query: workflowPause, enabled: true }), client, true);
}

export async function setOrganizationWorkflowPause(organization: Org, paused: boolean): Promise<void> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  await client.mutation(setWorkflowPause, { paused });
}

export function useWorkflowRequirements(organization: Org, workflow: string | undefined): OrganizationServerRead<ReadonlyArray<ResourceRequirement>> {
  const client = organizationServerOf(organization);
  const enabled = workflow !== undefined;
  return unavailable(useOrganizationServerQuery({ client, query: requirements, enabled, args: { workflow: workflow ?? "" } }), client, enabled);
}

export function useWorkflowProposals(organization: Org, workflow: string | undefined): OrganizationServerRead<ReadonlyArray<ProposalSummary>> {
  const client = organizationServerOf(organization);
  const enabled = workflow !== undefined;
  return unavailable(useOrganizationServerQuery({ client, query: proposals, enabled, args: { workflow: workflow ?? "" } }), client, enabled);
}

/** A proposal's graph, or, for every workflow its sub-workflow steps run, the proposal of that workflow under the same ref. */
export function useProposal(organization: Org, input: { readonly workflow: string; readonly ref: string } | undefined) {
  const client = organizationServerOf(organization);
  const enabled = input !== undefined;
  return unavailable(useOrganizationServerQuery({ client, query: proposal, enabled, args: { workflow: input?.workflow ?? "", ref: input?.ref ?? "" } }), client, enabled);
}

/** The graph a workflow runs now, as registered on the organization's server. */
export function useRegisteredGraph(organization: Org, workflow: string | undefined) {
  const client = organizationServerOf(organization);
  const enabled = workflow !== undefined;
  return unavailable(useOrganizationServerQuery({ client, query: registered, enabled, args: { workflow: workflow ?? "" } }), client, enabled);
}

/** Reads the graph of one workflow under a proposal's ref, for its sub-workflows; null when there is none. */
export async function readProposalGraph(organization: Org, input: { readonly workflow: string; readonly ref: string }): Promise<WorkflowGraphData | null> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  return (await client.query(proposal, input))?.graph ?? null;
}

export function useWorkflowComments(organization: Org, input: { readonly workflow: string; readonly version: CommentVersion } | undefined): OrganizationServerRead<ReadonlyArray<ElementComments>> {
  const client = organizationServerOf(organization);
  const enabled = input !== undefined;
  return unavailable(useOrganizationServerQuery({ client, query: comments, enabled, args: { workflow: input?.workflow ?? "", version: input?.version ?? { kind: "current" } } }), client, enabled);
}

export async function postComment(organization: Org, input: { readonly workflow: string; readonly version: CommentVersion; readonly element: string; readonly conversation?: string; readonly text: string }): Promise<string> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  return (await client.mutation(addComment, input)).comment;
}

export async function setReaction(organization: Org, input: { readonly comment: string; readonly emoji: string; readonly on: boolean }): Promise<void> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  await client.mutation(react, input);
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
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  await client.mutation(setBudgets, { workflow: input.workflow, budgets: { ...input.budgets } });
}

export async function setWorkflowRunLimit(organization: Org, input: { readonly workflow: string; readonly limit: number | null }): Promise<void> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  await client.mutation(setRunLimit, input);
}
export function useOrganizationSpendingLimit(organization: Org) {
  const client = organizationServerOf(organization);
  return unavailable(useOrganizationServerQuery({ client, query: spendingLimit, enabled: true }), client, true);
}

export function useWorkflowCounts(organization: Org, workflow: string) {
  const client = organizationServerOf(organization);
  return unavailable(useOrganizationServerQuery({ client, query: workflowCounts, enabled: true, args: { workflow } }), client, true);
}

export async function setOrganizationSpendingLimit(organization: Org, limit: number): Promise<void> {
  const client = organizationServerOf(organization);
  if (client === undefined) throw new Problem("Workflows unavailable");
  await client.mutation(setSpendingLimit, { limit });
}
