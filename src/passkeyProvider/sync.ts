import { bytesToBase64Url, utf8ToBytes } from "./bytes";
import type { CachedOrganization, PasskeyProviderBridge, ProviderPasskeyIdentity } from "./interface";

/** Passkey record returned by an organization server's `keys:listPasskeys` query. */
export interface OrgServerPasskey {
  readonly credentialId: string;
  readonly publicKeySpki: string;
  readonly rpId: string;
}

export interface OrganizationLike {
  readonly name: string;
  readonly convexServer?: { readonly url?: string | null } | null;
}

export function formatPasskeyDisplayName(organization: string): string {
  return `Jive (${organization})`;
}

export function buildOrganizationUserHandle(organization: string): string {
  return bytesToBase64Url(utf8ToBytes(`jive:${organization}`));
}

export function buildRecordIdentifier(organization: string, credentialId: string): string {
  return `${organization}:${credentialId}`;
}

export function parseRecordIdentifier(recordIdentifier: string): { readonly organization: string; readonly credentialId: string } | undefined {
  const separator = recordIdentifier.indexOf(":");
  if (separator <= 0 || separator === recordIdentifier.length - 1) return undefined;
  return {
    organization: recordIdentifier.slice(0, separator),
    credentialId: recordIdentifier.slice(separator + 1),
  };
}

/**
 * Extracts organizations that have a reachable Convex server URL, deduplicated by name and sorted deterministically.
 */
export function extractCachedOrganizations(organizations: ReadonlyArray<OrganizationLike>): ReadonlyArray<CachedOrganization> {
  const byName = new Map<string, CachedOrganization>();
  for (const org of organizations) {
    const rawUrl = org.convexServer?.url?.trim();
    if (!rawUrl || !org.name.trim()) continue;
    const convexUrl = rawUrl.replace(/\/+$/, "");
    byName.set(org.name, { name: org.name, convexUrl });
  }
  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Builds deterministic `ProviderPasskeyIdentity` entries from per-org `keys:listPasskeys` results, deduplicated by
 * `(organization, credentialId)` and sorted for stable `ASCredentialIdentityStore` replacement.
 */
export function buildPasskeyIdentities(
  entries: ReadonlyArray<{ readonly organization: string; readonly passkeys: ReadonlyArray<OrgServerPasskey> }>,
): ReadonlyArray<ProviderPasskeyIdentity> {
  const seen = new Map<string, ProviderPasskeyIdentity>();
  for (const entry of entries) {
    const displayName = formatPasskeyDisplayName(entry.organization);
    const userHandle = buildOrganizationUserHandle(entry.organization);
    for (const pk of entry.passkeys) {
      if (!pk.rpId.trim() || !pk.credentialId.trim()) continue;
      const recordIdentifier = buildRecordIdentifier(entry.organization, pk.credentialId);
      seen.set(recordIdentifier, {
        organization: entry.organization,
        displayName,
        rpId: pk.rpId.trim().toLowerCase(),
        credentialId: pk.credentialId.trim(),
        publicKeySpki: pk.publicKeySpki,
        userHandle,
        recordIdentifier,
      });
    }
  }
  return Array.from(seen.values()).sort((a, b) =>
    a.organization.localeCompare(b.organization)
    || a.rpId.localeCompare(b.rpId)
    || a.credentialId.localeCompare(b.credentialId),
  );
}

export interface IdentityDiff {
  readonly toSave: ReadonlyArray<ProviderPasskeyIdentity>;
  readonly toRemove: ReadonlyArray<ProviderPasskeyIdentity>;
  readonly unchanged: ReadonlyArray<ProviderPasskeyIdentity>;
}

/** Computes incremental additions/removals between two snapshots of provider passkey identities. */
export function diffPasskeyIdentities(
  previous: ReadonlyArray<ProviderPasskeyIdentity>,
  next: ReadonlyArray<ProviderPasskeyIdentity>,
): IdentityDiff {
  const prevMap = new Map(previous.map((item) => [item.recordIdentifier, item]));
  const nextMap = new Map(next.map((item) => [item.recordIdentifier, item]));
  const toSave: ProviderPasskeyIdentity[] = [];
  const toRemove: ProviderPasskeyIdentity[] = [];
  const unchanged: ProviderPasskeyIdentity[] = [];

  for (const item of next) {
    const prior = prevMap.get(item.recordIdentifier);
    if (prior === undefined || prior.rpId !== item.rpId || prior.displayName !== item.displayName || prior.userHandle !== item.userHandle) {
      toSave.push(item);
    } else {
      unchanged.push(item);
    }
  }
  for (const item of previous) {
    if (!nextMap.has(item.recordIdentifier)) {
      toRemove.push(item);
    }
  }
  return { toSave, toRemove, unchanged };
}

export interface PasskeyProviderSyncDeps {
  readonly bridge: PasskeyProviderBridge;
  readonly serverUrl: string;
  readonly isCurrentSession: (sessionToken: string) => Promise<boolean>;
  readonly listOrgPasskeys: (organization: CachedOrganization) => Promise<ReadonlyArray<OrgServerPasskey>>;
}

export interface PasskeySyncResult {
  readonly syncedOrganizations: number;
  readonly syncedIdentities: number;
  readonly failedOrganizations: ReadonlyArray<string>;
  readonly aborted: boolean;
}

/**
 * Synchronizes the current session's organizations and their registered passkeys (`keys:listPasskeys`) into the native
 * OS Passkey Provider store and `ASCredentialIdentityStore`.
 *
 * Every native write checks `isCurrentSession(sessionToken)` first so an in-flight sync for a previous session can
 * never overwrite a signed-out or newly signed-in state. Per-org fetch failures are isolated so one unreachable org
 * server does not prevent other orgs' passkeys from syncing.
 */
export function createPasskeyProviderSync(deps: PasskeyProviderSyncDeps) {
  return {
    async syncAll(input: {
      readonly sessionToken: string;
      readonly organizations: ReadonlyArray<OrganizationLike>;
    }): Promise<PasskeySyncResult> {
      if (!deps.bridge.isSupported) {
        return { syncedOrganizations: 0, syncedIdentities: 0, failedOrganizations: [], aborted: false };
      }
      if (!await deps.isCurrentSession(input.sessionToken)) {
        return { syncedOrganizations: 0, syncedIdentities: 0, failedOrganizations: [], aborted: true };
      }

      const cachedOrgs = extractCachedOrganizations(input.organizations);
      await deps.bridge.syncSession({ sessionToken: input.sessionToken, serverUrl: deps.serverUrl });
      if (!await deps.isCurrentSession(input.sessionToken)) {
        return { syncedOrganizations: 0, syncedIdentities: 0, failedOrganizations: [], aborted: true };
      }
      await deps.bridge.syncOrganizations(cachedOrgs);

      const failedOrganizations: string[] = [];
      const fetched = await Promise.all(
        cachedOrgs.map(async (org) => {
          try {
            const passkeys = await deps.listOrgPasskeys(org);
            return { organization: org.name, passkeys };
          } catch {
            failedOrganizations.push(org.name);
            return { organization: org.name, passkeys: [] as ReadonlyArray<OrgServerPasskey> };
          }
        }),
      );

      if (!await deps.isCurrentSession(input.sessionToken)) {
        return { syncedOrganizations: cachedOrgs.length, syncedIdentities: 0, failedOrganizations, aborted: true };
      }

      const identities = buildPasskeyIdentities(fetched);
      await deps.bridge.syncPasskeys(identities);
      return {
        syncedOrganizations: cachedOrgs.length,
        syncedIdentities: identities.length,
        failedOrganizations,
        aborted: false,
      };
    },
  };
}
