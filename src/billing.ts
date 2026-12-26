import { Option, type Schema } from "effect";
import { Linking, Platform } from "react-native";
import type { BillingCard } from "./billingTexts";
import { billingServerAt, callsTo } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { dataOf, useServerQuery } from "./liveQueries";

/**
 * Billing details before a managed organization. Jive's billing organization's own server (jive-sh's) holds the payment
 * provider's credential and each account's card; Jive's server keeps only the account's billing status
 * (`billing:mine`). The app reaches the billing server with a ten-minute token Jive's server signs for any signed-in
 * account (`billing:accessToken`), which names only the account, and opens the provider's own pages to save or change a
 * card. Its functions there:
 * - `billing:card`: the caller's saved card, or null;
 * - `billing:setupCard({ returnUrl })`: the provider's page to save a card, charging nothing;
 * - `billing:manageCard({ returnUrl })`: the provider's page to change the saved card.
 */

/** The server answers null for an account that saved no card. */
const card = makeFunctionReference<"query", Record<string, never>, Schema.NullOr<typeof BillingCard>["Encoded"]>("billing:card");
const setupCard = makeFunctionReference<"action", { returnUrl: string }, { url: string }>("billing:setupCard");
const manageCard = makeFunctionReference<"action", { returnUrl: string }, { url: string }>("billing:manageCard");

/**
 * The signed-in account's saved card, live from the billing server at that address (from `billing:mine`), and never kept.
 * None without one, and while it isn't known.
 */
export const useBillingCard = (maybeUrl: Option.Option<string>): Option.Option<BillingCard> =>
  Option.flatMap(dataOf(useServerQuery(Option.map(maybeUrl, billingServerAt), { query: card, args: {}, cache: false })), Option.fromNullOr);

/** Where the provider sends the person back to: this page on the web, jive.sh's home in the app. */
const returnUrl = (): string => Platform.OS === "web" && "window" in globalThis ? window.location.href : "https://jive.sh/";

const openProviderPage = async (url: string, action: typeof setupCard | typeof manageCard): Promise<void> => {
  const page = await callsTo(billingServerAt(url)).action(action, { returnUrl: returnUrl() });
  await Linking.openURL(page.url);
};

/** Opens the provider's page to save a card for the signed-in account. */
export const openCardSetup = (url: string): Promise<void> => openProviderPage(url, setupCard);

/** Opens the provider's page to change the signed-in account's saved card. */
export const openCardManagement = (url: string): Promise<void> => openProviderPage(url, manageCard);

