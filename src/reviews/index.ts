import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import * as skillRefinement from "./skillRefinement";

/**
 * Workflow designs anyone can review at `/review/<name>` on the website, with no sign-in: today's version and a
 * proposed one, each a workflow graph by name (the proposed one with the sub-workflows its steps run). They are designs
 * of Jive's own public workflows, so nothing here is private to an organization.
 */
export interface PublicReview {
  readonly title: string;
  readonly workflow: string;
  readonly today: Readonly<Record<string, WorkflowGraph>>;
  readonly proposed: Readonly<Record<string, WorkflowGraph>>;
  /**
   * Where each version's comments are kept: the organization whose server keeps these versions as proposals, and each
   * version's ref there. Tapping an element offers its comment thread on that organization's Workflows tab.
   */
  readonly comments: { readonly organization: string; readonly today: string; readonly proposed: string };
}

export const PUBLIC_REVIEWS: Readonly<Record<string, PublicReview>> = {
  "skill-refinement": {
    title: "Skill refinement",
    workflow: "skillRefinement",
    today: { skillRefinement: skillRefinement.today },
    proposed: { skillRefinement: skillRefinement.proposed, draft: skillRefinement.proposedDraft },
    comments: { organization: "jive-sh", today: "main", proposed: "mock/skill-refinement-proposed" },
  },
};
