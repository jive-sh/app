import { convexUrl } from "@jive-sh/server-client";
import { Option } from "effect";
import { useEffect } from "react";
import { callsTo, organizationServerAt } from "../convex";
import { makeFunctionReference } from "../convex/functions";
import { onForeground } from "../foreground";
import { useLiveQuery } from "../liveQueries";
import { isOrganizationRefused } from "../problem";
import { getOrganizationRole } from "../server";
import { organizationsListQuery } from "../session";
import { sessionIsCurrent } from "../sessionState";
import { passkeyProviderBridge } from "./index";
import { passkeyProviderReporter } from "./reporter";
import { createPasskeyProviderSync, type OrgServerPasskey } from "./sync";

const listPasskeysRef = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<OrgServerPasskey>>("keys:listPasskeys");

const passkeySync = createPasskeyProviderSync({
  bridge: passkeyProviderBridge,
  serverUrl: convexUrl,
  isCurrentSession: sessionIsCurrent,
  // The list of organizations names no role. An account removed from one is refused, and owns it no more.
  isOwner: (asked) =>
    getOrganizationRole(asked).then(
      (role) => role === "owner",
      (cause) => {
        if (isOrganizationRefused(cause)) return false;
        throw cause;
      },
    ),
  listOrgPasskeys: ({ name, convexUrl: url }) => callsTo(organizationServerAt({ organization: name, url })).query(listPasskeysRef, {}),
});

const ignore = () => {};

/**
 * Keeps the native OS Passkey Provider's cached org list and `ASCredentialIdentityStore` entries synchronized with
 * the organizations the signed-in account owns and their `keys:listPasskeys` records, whenever its organizations change
 * and each time the app comes to the front: nothing tells the phone of a passkey made on another device or of a changed
 * role. Reports live OS passkey-provider readiness (`sessions:reportPasskeyProvider`) on mount and foreground return.
 * No-op on web and on older native builds without `JivePasskeyProvider`. `maybeToken` is the same Option until the token
 * changes.
 */
export function usePasskeyProviderSync(maybeToken: Option.Option<string>): void {
  const isSupported = passkeyProviderBridge.isSupported;
  const organizations = useLiveQuery(
    organizationsListQuery,
    Option.match(
      Option.filter(maybeToken, () => isSupported),
      { onNone: () => "skip" as const, onSome: (sessionToken) => ({ sessionToken }) },
    ),
  );

  useEffect(() => {
    // The system's own passkey list follows what the server says now, never a saved list.
    if (!isSupported || Option.isNone(maybeToken) || organizations._tag !== "Live") return ignore;
    const listed = organizations.data
      .filter((organization) => organization.awaitingFirstDeploy !== true)
      .map((organization) => ({
        name: organization.name,
        maybeServerUrl: Option.map(Option.fromUndefinedOr(organization.convexServer), ({ url }) => url),
      }));
    const sync = () => {
      passkeySync.syncAll({ sessionToken: maybeToken.value, organizations: listed }).catch(ignore);
    };
    sync();
    return onForeground(sync);
  }, [isSupported, maybeToken, organizations]);

  useEffect(() => {
    if (Option.isNone(maybeToken) || !passkeyProviderBridge.canCheckProviderStatus) return ignore;
    const report = () => {
      passkeyProviderReporter.checkAndReport(maybeToken.value);
    };
    report();
    return onForeground(report);
  }, [maybeToken]);
}
