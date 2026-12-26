import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { Predicate, Schema } from "effect";

/** A workflow's graph is the platform's own, handed to its renderer as it came. */
export const Graph = Schema.declare((value: unknown): value is WorkflowGraph => Predicate.hasProperty(value, "steps") && Array.isArray(value.steps));
