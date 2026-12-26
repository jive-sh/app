import type { api } from "@jive-sh/server-client";
import { Option, Schema } from "effect";
import type { FunctionReturnType } from "./convex/functions";

/** The signed-in account's billing as `billing:mine` answers it. */
export type MyBilling = FunctionReturnType<typeof api.billing.mine>;

/** A saved card as the billing organization's server answers it (`billing:card`). */
export const BillingCard = Schema.Struct({ brand: Schema.String, last4: Schema.String, expMonth: Schema.Number, expYear: Schema.Number });
export type BillingCard = typeof BillingCard.Type;

/**
 * What New organization's Billing field shows for a managed organization: the account's billing once billing details are
 * required, for an account that needs them or has them. None for a platform admin, whom Jive pays for, or while it isn't known.
 */
export const getShownBilling = (maybeBilling: Option.Option<MyBilling>): Option.Option<MyBilling> => Option.filter(maybeBilling, (billing) =>
  billing.required && (billing.managed.status !== "allowed" || Option.contains(Option.fromUndefinedOr(billing.status), "cardOnFile")));

/** How a card reads on screen: "Visa •••• 4242". */
export const cardText = ({ brand, last4 }: BillingCard): string =>
  `${brand.length === 0 ? "Card" : brand.charAt(0).toUpperCase() + brand.slice(1)} •••• ${last4}`;
