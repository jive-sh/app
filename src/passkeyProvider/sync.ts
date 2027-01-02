import { Option, pipe } from "effect";
import { deriveOrgMasterKey } from "../convex/orgSessionToken";
import { ignore } from "../ignore";
import type { SessionState } from "../sessionState";
import { bytesToBase64Url, utf8ToBytes } from "./bytes";
import type { CachedOrganization, PasskeyProviderBridge, PasskeyProviderStatus, ProviderPasskeyIdentity } from "./interface";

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
    const maybeUrl = pipe(
      maybeServerUrl,
      Option.map((url) => url.trim()),
      Option.filter((url) => url !== ""),
    );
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
  return Array.from(seen.values()).sort(
    (a, b) => a.organization.localeCompare(b.organization) || a.rpId.localeCompare(b.rpId) || a.credentialId.localeCompare(b.credentialId),
  );
}

export interface IdentityDiff {
  readonly toSave: ReadonlyArray<ProviderPasskeyIdentity>;
  readonly toRemove: ReadonlyArray<ProviderPasskeyIdentity>;
  readonly unchanged: ReadonlyArray<ProviderPasskeyIdentity>;
}

/** Computes incremental additions/removals between two snapshots of provider passkey identities. */
export function diffPasskeyIdentities(previous: ReadonlyArray<ProviderPasskeyIdentity>, next: ReadonlyArray<ProviderPasskeyIdentity>): IdentityDiff {
  const prevMap = new Map(previous.map((item) => [item.recordIdentifier, item]));
  const nextMap = new Map(next.map((item) => [item.recordIdentifier, item]));
  const toSave: ProviderPasskeyIdentity[] = [];
  const toRemove: ProviderPasskeyIdentity[] = [];
  const unchanged: ProviderPasskeyIdentity[] = [];

  for (const item of next) {
    const maybePrior = Option.fromUndefinedOr(prevMap.get(item.recordIdentifier));
    const isUnchanged = Option.exists(
      maybePrior,
      (prior) => prior.rpId === item.rpId && prior.displayName === item.displayName && prior.userHandle === item.userHandle,
    );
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
  readonly runForSession: SessionState["runForSession"];
  /** Whether the session's account owns the organization now. Fails when Jive's server doesn't say. */
  readonly isOwner: (input: { readonly sessionToken: string; readonly organization: string }) => Promise<boolean>;
  readonly listOrgPasskeys: (organization: CachedOrganization) => Promise<ReadonlyArray<OrgServerPasskey>>;
}

export interface PasskeySyncResult {
  readonly syncedOrganizations: number;
  readonly syncedIdentities: number;
  readonly failedOrganizations: ReadonlyArray<string>;
  readonly aborted: boolean;
}

/** What the last finished sync gave the native store: the passkeys of each organization the account owned. */
interface SyncedPasskeys {
  readonly sessionToken: string;
  readonly byOrganization: ReadonlyMap<string, ReadonlyArray<OrgServerPasskey>>;
}

/**
 * Synchronizes the organizations the current session's account owns and their registered passkeys (`keys:listPasskeys`)
 * into the native OS Passkey Provider store and `ASCredentialIdentityStore`. Only an owner may create or sign with an
 * organization's passkey, so the system never hears of the others.
 *
 * Every native write goes through `runForSession`: the session can't end or be replaced while one is under way, so a sync
 * for a previous session never overwrites a signed-out or newly signed-in state, however long its write takes. A sync
 * that a later one overtook writes nothing. Per-org fetch failures are isolated so one unreachable org server does not
 * prevent other orgs' passkeys from syncing: that org keeps what the last sync of this session read, since a phone coming
 * to the front may not be online yet.
 */
export function createPasskeyProviderSync(deps: PasskeyProviderSyncDeps) {
  let latestSync = 0;
  let maybeLastSync = Option.none<SyncedPasskeys>();

  return {
    async syncAll(input: { readonly sessionToken: string; readonly organizations: ReadonlyArray<OrganizationLike> }): Promise<PasskeySyncResult> {
      const { sessionToken } = input;
      const failed = new Set<string>();
      const resultSoFar = (): PasskeySyncResult => ({ syncedOrganizations: 0, syncedIdentities: 0, failedOrganizations: [...failed], aborted: false });
      if (!deps.bridge.isSupported) return resultSoFar();

      const thisSync = ++latestSync;
      /** Whether `run` was run: only while the session is the stored one and no later sync has started. */
      const write = async (run: () => Promise<void>): Promise<boolean> => {
        const maybeWritten = await deps.runForSession({
          token: sessionToken,
          run: async () => {
            if (thisSync !== latestSync) return false;
            await run();
            return true;
          },
        });
        return Option.contains(maybeWritten, true);
      };
      const lastPasskeysOf = (organization: string) =>
        pipe(
          maybeLastSync,
          Option.filter((last) => last.sessionToken === sessionToken),
          Option.flatMapNullishOr(({ byOrganization }) => byOrganization.get(organization)),
        );
      const readOrLast = async <A>({
        organization,
        read,
        last,
      }: {
        readonly organization: string;
        readonly read: () => Promise<A>;
        readonly last: () => A;
      }): Promise<A> => {
        try {
          return await read();
        } catch {
          failed.add(organization);
          return last();
        }
      };

      if (!(await write(() => deps.bridge.syncOrgMasterKey(deriveOrgMasterKey(sessionToken))))) return { ...resultSoFar(), aborted: true };

      const reachable = await Promise.all(
        extractCachedOrganizations(input.organizations).map(async (org) => ({
          org,
          isOwned: await readOrLast({
            organization: org.name,
            read: () => deps.isOwner({ sessionToken, organization: org.name }),
            last: () => Option.isSome(lastPasskeysOf(org.name)),
          }),
        })),
      );
      const owned = reachable.filter(({ isOwned }) => isOwned).map(({ org }) => org);
      if (!(await write(() => deps.bridge.syncOrganizations(owned)))) return { ...resultSoFar(), aborted: true };

      const fetched = await Promise.all(
        owned.map(async (org) => ({
          organization: org.name,
          passkeys: await readOrLast({
            organization: org.name,
            read: () => deps.listOrgPasskeys(org),
            last: () => Option.getOrElse(lastPasskeysOf(org.name), () => []),
          }),
        })),
      );
      const identities = buildPasskeyIdentities(fetched);
      if (!(await write(() => deps.bridge.syncPasskeys(identities)))) return { ...resultSoFar(), syncedOrganizations: owned.length, aborted: true };
      maybeLastSync = Option.some({ sessionToken, byOrganization: new Map(fetched.map(({ organization, passkeys }) => [organization, passkeys])) });
      return { ...resultSoFar(), syncedOrganizations: owned.length, syncedIdentities: identities.length };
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
        if (!(await deps.isCurrentSession(sessionToken))) return false;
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
      if (!(await deps.isCurrentSession(sessionToken))) return false;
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
