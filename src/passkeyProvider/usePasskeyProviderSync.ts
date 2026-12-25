import { api, convexUrl } from "@jive-sh/server-client";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { useEffect } from "react";
import { useLiveQuery } from "../liveQueries";
import { organizationServers } from "../server";
import type { Session } from "../session";
import { sessionIsCurrent } from "../sessionState";
import { passkeyProviderBridge } from "./index";
import { createPasskeyProviderSync, type OrgServerPasskey } from "./sync";

const listPasskeysRef = makeFunctionReference<"query", Record<string, never>, ReadonlyArray<OrgServerPasskey>>("keys:listPasskeys");

const passkeySync = createPasskeyProviderSync({
  bridge: passkeyProviderBridge,
  serverUrl: convexUrl,
  isCurrentSession: sessionIsCurrent,
  async listOrgPasskeys(org) {
    const token = await organizationServers.accessTokenFor(org.name);
    if (token === null) return [];
    const client = new ConvexHttpClient(org.convexUrl);
    client.setAuth(token);
    const result = await client.query(listPasskeysRef, {});
    return Array.isArray(result) ? result : [];
  },
});

/**
 * Keeps the native OS Passkey Provider's cached org list and `ASCredentialIdentityStore` entries synchronized with
 * the signed-in account's organizations and their `keys:listPasskeys` records. No-op on web and on older native builds
 * without `JivePasskeyProvider`.
 */
export function usePasskeyProviderSync(session: Session | undefined): void {
  const activeToken = passkeyProviderBridge.isSupported ? session?.token : undefined;
  const organizations = useLiveQuery(api.organizations.list, activeToken === undefined ? "skip" : { sessionToken: activeToken });
  const orgList = organizations.status === "success" ? organizations.data : undefined;

  useEffect(() => {
    if (activeToken === undefined || orgList === undefined) return;
    void passkeySync.syncAll({ sessionToken: activeToken, organizations: orgList }).catch(() => undefined);
  }, [activeToken, orgList]);
}
