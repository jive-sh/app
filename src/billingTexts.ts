import type { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "./convex/functions";

/** The signed-in account's billing as `billing:mine` answers it. */
export type MyBilling = FunctionReturnType<typeof api.billing.mine>;

/** A saved card as the billing organization's server answers it (`billing:card`). */
export type BillingCard = { readonly brand: string; readonly last4: string; readonly expMonth: number; readonly expYear: number };

/**
 * Whether New organization shows the Billing field for a managed organization: once billing details are required,
 * for an account that needs them or has them. A platform admin, whom Jive pays for, sees none.
 */
export const showsBilling = (billing: MyBilling | undefined): billing is MyBilling =>
  billing !== undefined && billing.required && (billing.managed.status !== "allowed" || billing.status === "cardOnFile");

/** How a card reads on screen: "Visa •••• 4242". */
export const cardText = ({ brand, last4 }: BillingCard): string =>
  `${brand.length === 0 ? "Card" : brand[0]!.toUpperCase() + brand.slice(1)} •••• ${last4}`;
