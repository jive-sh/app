import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";

export type Billing = NonNullable<FunctionReturnType<typeof api.organizations.billingSnapshot>>;
export type MeasuredUsage = Extract<Extract<Billing, { hosting: "managed" }>["usage"], { status: "measured" }>;
export type BillingLine = MeasuredUsage["lines"][number];
