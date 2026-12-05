import { api } from "@jive-sh/server-client";
import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { Effect, Option } from "effect";
import { Linking, Platform } from "react-native";
import { useOrganizationServerQuery, type OrganizationServerRead } from "./organizationConnectorsData";
import { AccessTokenRefused, createOrganizationServers } from "./organizationServer";
import type { BillingCard } from "./billingTexts";
import { Problem } from "./problem";
import { serverWithoutRenewal } from "./server";
import { onSessionEnded, readSessionToken } from "./sessionState";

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

/** The one organization whose server is the billing server; its clients are kept apart from its members' clients. */
const BILLING_CLIENT_KEY = "billing";

const billingServers = createOrganizationServers({
  readSessionToken: function* () {
    return Option.fromUndefinedOr(yield* Effect.promise(() => readSessionToken()));
  },
  requestAccessToken: function* ({ sessionToken }) {
    return yield* Effect.tryPromise({
      try: () => serverWithoutRenewal.action(api.billing.accessToken, { sessionToken }),
      catch: (cause) => new AccessTokenRefused({ cause }),
    });
  },
  onSessionEnded,
});

const billingServerOf = (url: string | undefined): ConvexReactClient | undefined =>
  url === undefined ? undefined : billingServers.clientFor({ organization: BILLING_CLIENT_KEY, url });

/** The signed-in account's saved card, live from the billing server at `url` (from `billing:mine`). */
export const useBillingCard = (url: string | undefined): OrganizationServerRead<BillingCard | null> =>
  useOrganizationServerQuery({ client: billingServerOf(url), query: card, enabled: url !== undefined });

/** Where the provider sends the person back to: this page on the web, jive.sh's home in the app. */
const returnUrl = (): string => Platform.OS === "web" && typeof window !== "undefined" ? window.location.href : "https://jive.sh/";

const openProviderPage = async (url: string, action: typeof setupCard | typeof manageCard): Promise<void> => {
  const client = billingServerOf(url);
  if (client === undefined) throw new Problem("Billing unavailable");
  const page = await client.action(action, { returnUrl: returnUrl() });
  await Linking.openURL(page.url);
};

/** Opens the provider's page to save a card for the signed-in account. */
export const openCardSetup = (url: string): Promise<void> => openProviderPage(url, setupCard);

/** Opens the provider's page to change the signed-in account's saved card. */
export const openCardManagement = (url: string): Promise<void> => openProviderPage(url, manageCard);

