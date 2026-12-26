import { api, convexUrl } from "@jive-sh/server-client";
import { Option } from "effect";
import { useEffect } from "react";
import { callsTo, organizationServerAt } from "../convex";
import { makeFunctionReference } from "../convex/functions";
import { onForeground } from "../foreground";
import { useLiveQuery } from "../liveQueries";
import { sessionIsCurrent } from "../sessionState";
import { passkeyProviderBridge } from "./index";
import { passkeyProviderReporter } from "./reporter";
import { createPasskeyProviderSync, type OrgServerPasskey } from "./sync";

const listPasskeysRef = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<OrgServerPasskey>>("keys:listPasskeys");

const passkeySync = createPasskeyProviderSync({
  bridge: passkeyProviderBridge,
  serverUrl: convexUrl,
  isCurrentSession: sessionIsCurrent,
  listOrgPasskeys: ({ name, convexUrl: url }) => callsTo(organizationServerAt({ organization: name, url })).query(listPasskeysRef, {}),
});

const ignore = () => {};

/**
 * Keeps the native OS Passkey Provider's cached org list and `ASCredentialIdentityStore` entries synchronized with
 * the signed-in account's organizations and their `keys:listPasskeys` records, and reports live OS passkey-provider
 * readiness (`sessions:reportPasskeyProvider`) on mount and foreground return. No-op on web and on older native builds
 * without `JivePasskeyProvider`. `maybeToken` is the same Option until the token changes.
 */
export function usePasskeyProviderSync(maybeToken: Option.Option<string>): void {
  const isSupported = passkeyProviderBridge.isSupported;
  const organizations = useLiveQuery(
    api.organizations.list,
    Option.match(Option.filter(maybeToken, () => isSupported), { onNone: () => "skip" as const, onSome: (sessionToken) => ({ sessionToken }) }),
  );

  useEffect(() => {
    // The system's own passkey list follows what the server says now, never a saved list.
    if (!isSupported || Option.isNone(maybeToken) || organizations._tag !== "Live") return;
    passkeySync.syncAll({
      sessionToken: maybeToken.value,
      organizations: organizations.data.map((organization) => ({
        name: organization.name, maybeServerUrl: Option.map(Option.fromUndefinedOr(organization.convexServer), ({ url }) => url),
      })),
    }).catch(ignore);
  }, [isSupported, maybeToken, organizations]);

  useEffect(() => {
    if (Option.isNone(maybeToken) || !passkeyProviderBridge.canCheckProviderStatus) return ignore;
    const report = () => { passkeyProviderReporter.checkAndReport(maybeToken.value); };
    report();
    return onForeground(report);
  }, [maybeToken]);
}
