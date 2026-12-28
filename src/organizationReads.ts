import { api } from "@jive-sh/server-client";
import { Schema } from "effect";
import { makeFunctionReference, type FunctionReturnType } from "./convex/functions";

export type Billing = NonNullable<FunctionReturnType<typeof api.organizations.billingSnapshot>>;
export type MeasuredUsage = Extract<Extract<Billing, { hosting: "managed" }>["usage"], { status: "measured" }>;
export type BillingLine = MeasuredUsage["lines"][number];

export type BillingTierId = "free" | "pro" | "scale";
export type UsageLimitKey = "database-io" | "function-calls" | "data-egress" | "query-mutation-compute";

export interface BillingTierLimit {
  readonly key: UsageLimitKey;
  readonly label: string;
  readonly unit: string;
  readonly window: "month";
  readonly warning: number;
  readonly disable: number;
}

export interface BillingTierDefinition {
  readonly id: BillingTierId;
  readonly name: string;
  readonly description: string;
  readonly limits: ReadonlyArray<BillingTierLimit>;
}

export type UsageLimitsSync =
  | { readonly status: "synced"; readonly syncedAt: number }
  | { readonly status: "pending" }
  | { readonly status: "failed"; readonly attemptedAt: number; readonly reason: string };

type OptionalUsed = Schema.Struct<{ readonly used: Schema.optionalKey<typeof Schema.Number> }>["Encoded"];
type OptionalProjectedCost = Schema.Struct<{ readonly projectedCost: Schema.optionalKey<typeof Schema.Number> }>["Encoded"];

export type TierUsageMetric = {
  readonly key: UsageLimitKey;
  readonly label: string;
  readonly unit: string;
  readonly warning: number;
  readonly limit: number;
} & OptionalUsed;

export type OrganizationBillingUsage =
  | ({
      readonly status: "measured";
      readonly complete: boolean;
      readonly monthEndsAt: number;
      readonly sampledAt: number;
      readonly metrics: ReadonlyArray<TierUsageMetric>;
      readonly lines: ReadonlyArray<BillingLine>;
      readonly prices: MeasuredUsage["prices"];
    } & OptionalProjectedCost)
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ownersOnly" };

export type OrganizationBillingSummary =
  | { readonly hosting: "none" }
  | { readonly hosting: "selfHosted" }
  | {
      readonly hosting: "managed";
      readonly tier: BillingTierId;
      readonly tiers: ReadonlyArray<BillingTierDefinition>;
      readonly limitsSync: UsageLimitsSync;
      readonly usage: OrganizationBillingUsage;
    };

export type ManagedOrganizationBilling = Extract<OrganizationBillingSummary, { hosting: "managed" }>;
export type MeasuredOrganizationBillingUsage = Extract<OrganizationBillingUsage, { status: "measured" }>;

/**
 * Queries `@jive-sh/server`'s `billing:organization` for hosting, active tier, server-configured tier limits,
 * Convex usage-limits sync state, and current billing-period usage.
 */
export const organizationBillingQuery = makeFunctionReference<"query", { sessionToken: string; name: string }, OrganizationBillingSummary>(
  "billing:organization",
);
