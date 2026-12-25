import { api, convexUrl } from "@jive-sh/server-client";
import { useEffect } from "react";
import { callsTo, organizationServerAt } from "../convex";
import { makeFunctionReference } from "../convex/functions";
import { useLiveQuery } from "../liveQueries";
import type { Session } from "../session";
import { sessionIsCurrent } from "../sessionState";
import { passkeyProviderBridge } from "./index";
import { createPasskeyProviderSync, type OrgServerPasskey } from "./sync";

const listPasskeysRef = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<OrgServerPasskey>>("keys:listPasskeys");

const passkeySync = createPasskeyProviderSync({
  bridge: passkeyProviderBridge,
  serverUrl: convexUrl,
  isCurrentSession: sessionIsCurrent,
  listOrgPasskeys: ({ name, convexUrl: url }) => callsTo(organizationServerAt({ organization: name, url })).query(listPasskeysRef, {}),
});

/**
 * Keeps the native OS Passkey Provider's cached org list and `ASCredentialIdentityStore` entries synchronized with
 * the signed-in account's organizations and their `keys:listPasskeys` records. No-op on web and on older native builds
 * without `JivePasskeyProvider`.
 */
export function usePasskeyProviderSync(session: Session | undefined): void {
  const activeToken = passkeyProviderBridge.isSupported ? session?.token : undefined;
  const organizations = useLiveQuery(api.organizations.list, activeToken === undefined ? "skip" : { sessionToken: activeToken });
  // The system's own passkey list follows what the server says now, never a saved list.
  const orgList = organizations._tag === "Live" ? organizations.data : undefined;

  useEffect(() => {
    if (activeToken === undefined || orgList === undefined) return;
    void passkeySync.syncAll({ sessionToken: activeToken, organizations: orgList }).catch(() => undefined);
  }, [activeToken, orgList]);
}
