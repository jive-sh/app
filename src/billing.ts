import { Option } from "effect";
import { Linking, Platform } from "react-native";
import type { BillingCard } from "./billingTexts";
import { billingServerAt, callsTo } from "./convex";
import { makeFunctionReference } from "./convex/functions";
import { useServerQuery, type LiveRead } from "./liveQueries";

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

const card = makeFunctionReference<"query", Record<string, never>, BillingCard | null>("billing:card");
const setupCard = makeFunctionReference<"action", { returnUrl: string }, { url: string }>("billing:setupCard");
const manageCard = makeFunctionReference<"action", { returnUrl: string }, { url: string }>("billing:manageCard");

/** The signed-in account's saved card, live from the billing server at `url` (from `billing:mine`), and never saved. */
export const useBillingCard = (url: string | undefined): LiveRead<BillingCard | null> =>
  useServerQuery(Option.map(Option.fromUndefinedOr(url), billingServerAt), { query: card, args: {}, cache: false });

/** Where the provider sends the person back to: this page on the web, jive.sh's home in the app. */
const returnUrl = (): string => Platform.OS === "web" && typeof window !== "undefined" ? window.location.href : "https://jive.sh/";

const openProviderPage = async (url: string, action: typeof setupCard | typeof manageCard): Promise<void> => {
  const page = await callsTo(billingServerAt(url)).action(action, { returnUrl: returnUrl() });
  await Linking.openURL(page.url);
};

/** Opens the provider's page to save a card for the signed-in account. */
export const openCardSetup = (url: string): Promise<void> => openProviderPage(url, setupCard);

/** Opens the provider's page to change the signed-in account's saved card. */
export const openCardManagement = (url: string): Promise<void> => openProviderPage(url, manageCard);

