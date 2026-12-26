import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import type { DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { Option } from "effect";
import type { Organization } from "../session";
import type { Content } from "../theme/content";

/** What tapping an element of the diagram reports: its workflow, its graph key (`step:judge`) and its drawn name. */
export interface TappedElement {
  readonly workflow: string;
  /** Parent step IDs within a public review, used to address the child's own comment thread. Empty anywhere else. */
  readonly subSteps: ReadonlyArray<string>;
  readonly key: string;
  readonly label: string;
}

export type WorkflowGraphs = Readonly<Record<string, WorkflowGraph>>;

/** Two versions of a workflow, and which of them is drawn. */
export interface WorkflowComparison {
  readonly current: WorkflowGraph;
  readonly proposed: WorkflowGraph;
  readonly side: "current" | "proposed";
  /** The other version's graphs by workflow name, so the workflow of a step is compared too. Empty when it isn't. */
  readonly otherGraphs: WorkflowGraphs;
}

/** What a tap opened, drawn over the diagram while it is fullscreen. Escape and Android's Back close it. */
export interface DiagramPanel {
  readonly content: Content;
  readonly close: () => void;
}

/**
 * One workflow's diagram. `live` draws the version the organization's server runs, with its tasks; `graphs` draws a
 * version that isn't running, such as a proposal, from its graphs by workflow name. A comparison marks what one version
 * lacks or has differently from the other, by shape and label. Tapping an element calls `onElement`, and `commentCounts`
 * (by element key) puts a count beside each commented element. `address` is the page's own address on jive.sh, where
 * a platform that can't draw the diagram opens it.
 */
export interface WorkflowDiagramProps {
  /** The organization whose server draws a `live` source; a `static` one needs none. */
  readonly maybeOrganization: Option.Option<Pick<Organization, "name" | "convexServer">>;
  readonly workflow: string;
  readonly source: { readonly kind: "live"; readonly graph: WorkflowGraph } | { readonly kind: "static"; readonly graphs: WorkflowGraphs };
  readonly maybeCompare: Option.Option<WorkflowComparison>;
  /** Diagrams in one group pan together. */
  readonly maybePanGroup: Option.Option<DiagramPanGroup>;
  readonly commentCounts: ReadonlyMap<string, number>;
  readonly onElement: (element: TappedElement) => void;
  /** The app opens the address of this parent step. Without it the diagram opens the step's workflow in its own place. */
  readonly maybeOnOpenSubWorkflow: Option.Option<(step: string) => void>;
  /** Open in fullscreen, as the diagram this one replaces was. Read once, when it is first drawn. */
  readonly startFullscreen: boolean;
  /** Where a sub-workflow is and the way back to its parent. Drawn over the diagram while it is fullscreen. */
  readonly path: Content;
  readonly maybePanel: Option.Option<DiagramPanel>;
  readonly dark: boolean;
  readonly address: string;
}
