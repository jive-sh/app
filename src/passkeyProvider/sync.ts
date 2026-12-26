import { Option, pipe } from "effect";
import { bytesToBase64Url, utf8ToBytes } from "./bytes";
import type {
  CachedOrganization,
  PasskeyProviderBridge,
  PasskeyProviderStatus,
  ProviderPasskeyIdentity,
} from "./interface";

/** Passkey record returned by an organization server's `keys:listPasskeys` query. */
export interface OrgServerPasskey {
  readonly credentialId: string;
  readonly publicKeySpki: string;
  readonly rpId: string;
}

export interface OrganizationLike {
  readonly name: string;
  /** Where its own Convex server is, none when it has none. */
  readonly maybeServerUrl: Option.Option<string>;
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

export interface PasskeyRecord {
  readonly organization: string;
  readonly credentialId: string;
}

/** What `buildRecordIdentifier` made one of, and none for any other text. */
export function readRecordIdentifier(recordIdentifier: string): Option.Option<PasskeyRecord> {
  const separator = recordIdentifier.indexOf(":");
  if (separator <= 0 || separator === recordIdentifier.length - 1) return Option.none();
  return Option.some({
    organization: recordIdentifier.slice(0, separator),
    credentialId: recordIdentifier.slice(separator + 1),
  });
}

/**
 * Extracts organizations that have a reachable Convex server URL, deduplicated by name and sorted deterministically.
 */
export function extractCachedOrganizations(organizations: ReadonlyArray<OrganizationLike>): ReadonlyArray<CachedOrganization> {
  const byName = new Map<string, CachedOrganization>();
  for (const { name, maybeServerUrl } of organizations) {
    const maybeUrl = pipe(maybeServerUrl, Option.map((url) => url.trim()), Option.filter((url) => url !== ""));
    if (Option.isNone(maybeUrl) || name.trim() === "") continue;
    byName.set(name, { name, convexUrl: maybeUrl.value.replace(/\/+$/, "") });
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
      if (pk.rpId.trim() === "" || pk.credentialId.trim() === "") continue;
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
    const maybePrior = Option.fromUndefinedOr(prevMap.get(item.recordIdentifier));
    const isUnchanged = Option.exists(maybePrior, (prior) =>
      prior.rpId === item.rpId && prior.displayName === item.displayName && prior.userHandle === item.userHandle);
    (isUnchanged ? unchanged : toSave).push(item);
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
            return { organization: org.name, passkeys: [] };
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

export interface PasskeyProviderReporterDeps {
  readonly bridge: Pick<PasskeyProviderBridge, "canCheckProviderStatus" | "getProviderStatus">;
  readonly isCurrentSession: (sessionToken: string) => Promise<boolean>;
  readonly report: (input: { readonly sessionToken: string; readonly enabled: boolean }) => Promise<unknown>;
}

export interface PasskeyProviderReporter {
  checkAndReport(sessionToken: string): Promise<boolean>;
  reportStatus(sessionToken: string, status: PasskeyProviderStatus): Promise<boolean>;
  reset(): void;
}

/**
 * Reports the native OS passkey provider state (`"enabled"` -> `true`, `"disabled"` -> `false`) to `@jive-sh/server`
 * (`sessions:reportPasskeyProvider`), deduplicating identical consecutive `(sessionToken, enabled)` mutations while
 * resetting on session change/sign-out and swallowing transient network failures cleanly.
 */
export function createPasskeyProviderReporter(deps: PasskeyProviderReporterDeps): PasskeyProviderReporter {
  let epoch = 0;
  let maybeLastReported = Option.none<{ readonly sessionToken: string; readonly enabled: boolean }>();
  let pending: Promise<void> = Promise.resolve();
  const ignore = () => {};

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = pending.then(task);
    pending = next.then(ignore, ignore);
    return next;
  };

  const reportStatus = (sessionToken: string, status: PasskeyProviderStatus): Promise<boolean> => {
    if (!deps.bridge.canCheckProviderStatus) return Promise.resolve(false);
    if (status !== "enabled" && status !== "disabled") return Promise.resolve(false);
    const enabled = status === "enabled";
    const callEpoch = epoch;
    return enqueue(async () => {
      try {
        if (callEpoch !== epoch) return false;
        if (Option.exists(maybeLastReported, (last) => last.sessionToken === sessionToken && last.enabled === enabled)) return false;
        if (!await deps.isCurrentSession(sessionToken)) return false;
        if (callEpoch !== epoch) return false;
        await deps.report({ sessionToken, enabled });
        if (callEpoch === epoch) maybeLastReported = Option.some({ sessionToken, enabled });
        return true;
      } catch {
        return false;
      }
    });
  };

  const checkAndReport = async (sessionToken: string): Promise<boolean> => {
    if (!deps.bridge.canCheckProviderStatus) return false;
    try {
      if (!await deps.isCurrentSession(sessionToken)) return false;
      const status = await deps.bridge.getProviderStatus();
      return await reportStatus(sessionToken, status);
    } catch {
      return false;
    }
  };

  return {
    checkAndReport,
    reportStatus,
    reset() {
      epoch++;
      maybeLastReported = Option.none();
    },
  };
}
