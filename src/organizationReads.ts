import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";

export type Workflows = NonNullable<FunctionReturnType<typeof api.organizations.workflowsSnapshot>>;
export type WorkflowSummary = Extract<Workflows, { status: "read" }>["workflows"][number];
export type Billing = NonNullable<FunctionReturnType<typeof api.organizations.billingSnapshot>>;
export type MeasuredUsage = Extract<Extract<Billing, { hosting: "managed" }>["usage"], { status: "measured" }>;
export type BillingLine = MeasuredUsage["lines"][number];
