import { describe, expect, test } from "bun:test";
import { deriveOrgMasterKey } from "../convex/orgSessionToken";
import { Option } from "effect";
import { base64UrlToBytes } from "./bytes";
import type { SessionState } from "../sessionState";
import type { CachedOrganization, PasskeyProviderBridge, PasskeyProviderStatus, ProviderPasskeyIdentity } from "./interface";
import {
  buildOrganizationUserHandle,
  buildPasskeyIdentities,
  buildRecordIdentifier,
  createPasskeyProviderReporter,
  createPasskeyProviderSync,
  diffPasskeyIdentities,
  extractCachedOrganizations,
  formatPasskeyDisplayName,
  readRecordIdentifier,
  type OrgServerPasskey,
} from "./sync";

function makeMemoryBridge(supported = true) {
  let maybeOrgMasterKey = Option.none<string>();
  let organizations: ReadonlyArray<CachedOrganization> = [];
  let passkeys: ReadonlyArray<ProviderPasskeyIdentity> = [];
  let clearCount = 0;

  const bridge: PasskeyProviderBridge = {
    isSupported: supported,
    canCheckProviderStatus: supported,
    canOpenProviderSettings: supported,
    async syncOrgMasterKey(input) {
      maybeOrgMasterKey = Option.some(input);
    },
    async syncOrganizations(orgs) {
      organizations = orgs;
    },
    async syncPasskeys(ids) {
      passkeys = ids;
    },
    async clearAll() {
      clearCount++;
      maybeOrgMasterKey = Option.none();
      organizations = [];
      passkeys = [];
    },
    async getProviderState() {
      return { enabled: supported, supportsIncrementalUpdates: true, maybeSupported: Option.some(supported) };
    },
    async getProviderStatus() {
      return supported ? "enabled" : "unavailable";
    },
    async openProviderSettings() {
      return supported;
    },
  };

  return {
    bridge,
    snapshot: () => ({
      maybeOrgMasterKey,
      organizations,
      passkeys,
      clearCount,
    }),
  };
}

describe("organization and identity formatting", () => {
  test("extractCachedOrganizations filters orgs without Convex URLs, trims trailing slashes, and sorts", () => {
    const result = extractCachedOrganizations([
      { name: "zeta", maybeServerUrl: Option.some("https://zeta.convex.cloud///") },
      { name: "no-server", maybeServerUrl: Option.none() },
      { name: "blank-url", maybeServerUrl: Option.some("   ") },
      { name: "  ", maybeServerUrl: Option.some("https://nameless.convex.cloud") },
      { name: "alpha", maybeServerUrl: Option.some(" https://alpha.convex.cloud/ ") },
    ]);
    expect(result).toEqual([
      { name: "alpha", convexUrl: "https://alpha.convex.cloud" },
      { name: "zeta", convexUrl: "https://zeta.convex.cloud" },
    ]);
  });

  test("builds and parses deterministic passkey identities labeled Jive (<org>)", () => {
    expect(formatPasskeyDisplayName("jive-sh")).toBe("Jive (jive-sh)");
    const handle = buildOrganizationUserHandle("jive-sh");
    expect(new TextDecoder().decode(base64UrlToBytes(handle))).toBe("jive:jive-sh");

    const recordId = buildRecordIdentifier("jive-sh", "cred-abc");
    expect(recordId).toBe("jive-sh:cred-abc");
    expect(readRecordIdentifier(recordId)).toEqual(Option.some({ organization: "jive-sh", credentialId: "cred-abc" }));
    for (const other of ["missing-separator", ":leading", "trailing:"]) expect(readRecordIdentifier(other)).toEqual(Option.none());

    const identities = buildPasskeyIdentities([
      {
        organization: "zeta",
        passkeys: [
          { credentialId: "c2", publicKeySpki: "spki2", rpId: "GitHub.com" },
          { credentialId: "c2", publicKeySpki: "spki2", rpId: "github.com" }, // duplicate
        ],
      },
      {
        organization: "alpha",
        passkeys: [
          { credentialId: "c1", publicKeySpki: "spki1", rpId: "npm.im" },
          { credentialId: "", publicKeySpki: "bad", rpId: "ignored.com" },
        ],
      },
    ]);
    expect(identities).toEqual([
      {
        organization: "alpha",
        displayName: "Jive (alpha)",
        rpId: "npm.im",
        credentialId: "c1",
        publicKeySpki: "spki1",
        userHandle: buildOrganizationUserHandle("alpha"),
        recordIdentifier: "alpha:c1",
      },
      {
        organization: "zeta",
        displayName: "Jive (zeta)",
        rpId: "github.com",
        credentialId: "c2",
        publicKeySpki: "spki2",
        userHandle: buildOrganizationUserHandle("zeta"),
        recordIdentifier: "zeta:c2",
      },
    ]);
  });

  test("diffPasskeyIdentities computes additions, removals, and unchanged entries", () => {
    const a: ProviderPasskeyIdentity = {
      organization: "acme",
      displayName: "Jive (acme)",
      rpId: "github.com",
      credentialId: "cred-a",
      publicKeySpki: "spki-a",
      userHandle: buildOrganizationUserHandle("acme"),
      recordIdentifier: "acme:cred-a",
    };
    const b: ProviderPasskeyIdentity = {
      organization: "acme",
      displayName: "Jive (acme)",
      rpId: "npmjs.com",
      credentialId: "cred-b",
      publicKeySpki: "spki-b",
      userHandle: buildOrganizationUserHandle("acme"),
      recordIdentifier: "acme:cred-b",
    };
    const c: ProviderPasskeyIdentity = {
      organization: "beta",
      displayName: "Jive (beta)",
      rpId: "cloudflare.com",
      credentialId: "cred-c",
      publicKeySpki: "spki-c",
      userHandle: buildOrganizationUserHandle("beta"),
      recordIdentifier: "beta:cred-c",
    };

    const diff = diffPasskeyIdentities([a, b], [a, c]);
    expect(diff.unchanged).toEqual([a]);
    expect(diff.toSave).toEqual([c]);
    expect(diff.toRemove).toEqual([b]);
  });
});

/** Runs what is given for a session while `isStored` says that it is the stored one. */
const runWhile =
  (isStored: (token: string) => boolean): SessionState["runForSession"] =>
  async ({ token, run }) =>
    isStored(token) ? Option.some(await run()) : Option.none();

describe("createPasskeyProviderSync", () => {
  test("syncs session, cached organizations, and org passkeys while isolating single-org failures", async () => {
    const mem = makeMemoryBridge(true);
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile((token) => token === "sess-1"),
      isOwner: async () => true,
      async listOrgPasskeys(org): Promise<ReadonlyArray<OrgServerPasskey>> {
        if (org.name === "broken") throw new Error("unreachable");
        return [{ credentialId: `cred-${org.name}`, publicKeySpki: "spki", rpId: "github.com" }];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [
        { name: "jive-sh", maybeServerUrl: Option.some("https://jive-sh.convex.cloud") },
        { name: "broken", maybeServerUrl: Option.some("https://broken.convex.cloud") },
        { name: "no-convex", maybeServerUrl: Option.none() },
      ],
    });

    expect(outcome).toEqual({
      syncedOrganizations: 2,
      syncedIdentities: 1,
      failedOrganizations: ["broken"],
      aborted: false,
    });
    expect(mem.snapshot().maybeOrgMasterKey).toEqual(Option.some(deriveOrgMasterKey("sess-1")));
    expect(mem.snapshot().organizations.map((o) => o.name)).toEqual(["broken", "jive-sh"]);
    expect(mem.snapshot().passkeys.map(({ displayName }) => displayName)).toEqual(["Jive (jive-sh)"]);
  });

  test("aborts without writing passkeys if session ends mid-flight", async () => {
    const mem = makeMemoryBridge(true);
    let maybeActiveSession = Option.some("sess-1");
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile((token) => Option.contains(maybeActiveSession, token)),
      isOwner: async () => true,
      async listOrgPasskeys() {
        // Simulate sign-out occurring while org server queries are in flight.
        maybeActiveSession = Option.none();
        await mem.bridge.clearAll();
        return [{ credentialId: "late-cred", publicKeySpki: "spki", rpId: "github.com" }];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [{ name: "jive-sh", maybeServerUrl: Option.some("https://jive-sh.convex.cloud") }],
    });

    expect(outcome.aborted).toBe(true);
    expect(mem.snapshot().maybeOrgMasterKey).toEqual(Option.none());
    expect(mem.snapshot().passkeys).toEqual([]);
  });

  test("is a no-op when native module is unavailable", async () => {
    const mem = makeMemoryBridge(false);
    let queried = false;
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile(() => true),
      async isOwner() {
        queried = true;
        return true;
      },
      async listOrgPasskeys() {
        queried = true;
        return [];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [{ name: "jive-sh", maybeServerUrl: Option.some("https://jive-sh.convex.cloud") }],
    });
    expect(outcome).toEqual({
      syncedOrganizations: 0,
      syncedIdentities: 0,
      failedOrganizations: [],
      aborted: false,
    });
    expect(queried).toBe(false);
  });

  const passkeyOf = (name: string): OrgServerPasskey => ({ credentialId: `cred-${name}`, publicKeySpki: "spki", rpId: "github.com" });
  const listed = (...names: ReadonlyArray<string>) => names.map((name) => ({ name, maybeServerUrl: Option.some(`https://${name}.convex.cloud`) }));

  test("offers only the organizations the account owns, and asks no other for its passkeys", async () => {
    const mem = makeMemoryBridge();
    const asked: Array<string> = [];
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile(() => true),
      isOwner: async ({ sessionToken, organization }) => {
        if (organization === "unknown") throw new Error("unreachable");
        return sessionToken === "sess-1" && organization === "owned";
      },
      async listOrgPasskeys({ name }) {
        asked.push(name);
        return [passkeyOf(name)];
      },
    });
    const outcome = await sync.syncAll({ sessionToken: "sess-1", organizations: listed("member-of", "owned", "unknown") });
    expect(outcome).toEqual({ syncedOrganizations: 1, syncedIdentities: 1, failedOrganizations: ["unknown"], aborted: false });
    expect(mem.snapshot().organizations.map(({ name }) => name)).toEqual(["owned"]);
    expect(mem.snapshot().passkeys.map(({ organization }) => organization)).toEqual(["owned"]);
    expect(asked).toEqual(["owned"]);
  });

  test("a later sync picks up a new passkey and a lost role, and one that can't read keeps this session's last answers", async () => {
    const mem = makeMemoryBridge();
    let online = true;
    let owned: ReadonlyArray<string> = ["alpha", "beta"];
    let ids: ReadonlyArray<string> = ["first"];
    const answering = <A>(answer: A) => {
      if (!online) throw new Error("offline");
      return answer;
    };
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile(() => true),
      isOwner: async ({ organization }) => answering(owned.includes(organization)),
      listOrgPasskeys: async () => answering(ids.map(passkeyOf)),
    });
    const syncAs = (sessionToken: string) => sync.syncAll({ sessionToken, organizations: listed("alpha", "beta") });
    const offered = () => ({
      organizations: mem.snapshot().organizations.map(({ name }) => name),
      passkeys: mem.snapshot().passkeys.map(({ recordIdentifier }) => recordIdentifier),
    });

    await syncAs("sess-1");
    expect(offered()).toEqual({ organizations: ["alpha", "beta"], passkeys: ["alpha:cred-first", "beta:cred-first"] });

    owned = ["alpha"];
    ids = ["first", "second"];
    await syncAs("sess-1");
    const latest = { organizations: ["alpha"], passkeys: ["alpha:cred-first", "alpha:cred-second"] };
    expect(offered()).toEqual(latest);

    online = false;
    expect((await syncAs("sess-1")).failedOrganizations).toEqual(["alpha", "beta"]);
    expect(offered()).toEqual(latest);

    // Another session starts from nothing: what this one could read says nothing of the next account.
    await syncAs("sess-2");
    expect(offered()).toEqual({ organizations: [], passkeys: [] });
  });

  test("a sync overtaken by a later one writes nothing more", async () => {
    const mem = makeMemoryBridge();
    const slow = Promise.withResolvers<ReadonlyArray<OrgServerPasskey>>();
    const slowAsked = Promise.withResolvers<void>();
    let reads = 0;
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      runForSession: runWhile(() => true),
      isOwner: async () => true,
      async listOrgPasskeys() {
        if (++reads > 1) return [passkeyOf("new")];
        slowAsked.resolve();
        return await slow.promise;
      },
    });
    const organizations = listed("alpha");
    const first = sync.syncAll({ sessionToken: "sess-1", organizations });
    await slowAsked.promise;
    expect((await sync.syncAll({ sessionToken: "sess-1", organizations })).aborted).toBe(false);
    slow.resolve([passkeyOf("old")]);
    expect((await first).aborted).toBe(true);
    expect(mem.snapshot().passkeys.map(({ credentialId }) => credentialId)).toEqual(["cred-new"]);
  });
});

describe("createPasskeyProviderReporter", () => {
  test("reports enabled/disabled status, deduplicates identical consecutive reports, and re-reports on flips or reset", async () => {
    let status: PasskeyProviderStatus = "disabled";
    let currentSession = "sess-1";
    const calls: Array<{ sessionToken: string; enabled: boolean }> = [];

    const reporter = createPasskeyProviderReporter({
      bridge: {
        canCheckProviderStatus: true,
        async getProviderStatus() {
          return status;
        },
      },
      isCurrentSession: async (token) => token === currentSession,
      async report(input) {
        calls.push(input);
      },
    });

    // First disabled report fires.
    expect(await reporter.checkAndReport("sess-1")).toBe(true);
    // Repeated disabled report for same session is deduplicated.
    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    expect(await reporter.reportStatus("sess-1", "disabled")).toBe(false);

    // Flipping to enabled fires once, then deduplicates.
    status = "enabled";
    expect(await reporter.checkAndReport("sess-1")).toBe(true);
    expect(await reporter.checkAndReport("sess-1")).toBe(false);

    // Flipping back to disabled fires again.
    status = "disabled";
    expect(await reporter.reportStatus("sess-1", "disabled")).toBe(true);

    // Resetting on session change / sign-out allows reporting again.
    reporter.reset();
    expect(await reporter.checkAndReport("sess-1")).toBe(true);

    // New session token always reports fresh.
    currentSession = "sess-2";
    expect(await reporter.checkAndReport("sess-2")).toBe(true);

    expect(calls).toEqual([
      { sessionToken: "sess-1", enabled: false },
      { sessionToken: "sess-1", enabled: true },
      { sessionToken: "sess-1", enabled: false },
      { sessionToken: "sess-1", enabled: false },
      { sessionToken: "sess-2", enabled: false },
    ]);
  });

  test("skips reporting for unavailable, unsupported-os, legacy runtimes, and non-current sessions", async () => {
    const calls: Array<{ sessionToken: string; enabled: boolean }> = [];
    let canCheck = true;
    let status: PasskeyProviderStatus = "unsupported-os";
    const currentSession = "sess-1";

    const reporter = createPasskeyProviderReporter({
      bridge: {
        get canCheckProviderStatus() {
          return canCheck;
        },
        async getProviderStatus() {
          return status;
        },
      },
      isCurrentSession: async (token) => token === currentSession,
      async report(input) {
        calls.push(input);
      },
    });

    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    status = "unavailable";
    expect(await reporter.checkAndReport("sess-1")).toBe(false);

    // Non-current session is ignored.
    status = "enabled";
    expect(await reporter.checkAndReport("stale-session")).toBe(false);

    // Older native builds (0.10.0 / 0.9.0) and web are complete no-ops.
    canCheck = false;
    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    expect(await reporter.reportStatus("sess-1", "enabled")).toBe(false);

    expect(calls).toEqual([]);
  });

  test("reports nothing for a session that ended while the system was asked", async () => {
    const calls: Array<{ sessionToken: string; enabled: boolean }> = [];
    let currentSession = "sess-1";
    const reporter = createPasskeyProviderReporter({
      bridge: {
        canCheckProviderStatus: true,
        async getProviderStatus() {
          currentSession = "sess-2";
          return "enabled";
        },
      },
      isCurrentSession: async (token) => token === currentSession,
      async report(input) {
        calls.push(input);
      },
    });
    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    expect(calls).toEqual([]);
  });

  test("swallows transient network errors and retries on the next check", async () => {
    let attempts = 0;
    const calls: Array<{ sessionToken: string; enabled: boolean }> = [];

    const reporter = createPasskeyProviderReporter({
      bridge: {
        canCheckProviderStatus: true,
        async getProviderStatus() {
          return "enabled";
        },
      },
      isCurrentSession: async () => true,
      async report(input) {
        attempts++;
        if (attempts === 1) throw new Error("network down");
        calls.push(input);
      },
    });

    // First attempt fails transiently and returns false without throwing.
    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    // Because the first report failed, the next attempt is NOT deduplicated and succeeds.
    expect(await reporter.checkAndReport("sess-1")).toBe(true);
    // Subsequent identical call is deduplicated.
    expect(await reporter.checkAndReport("sess-1")).toBe(false);
    expect(calls).toEqual([{ sessionToken: "sess-1", enabled: true }]);
  });

  test("deduplicates concurrent identical reports and serializes flipping updates in order", async () => {
    const calls: Array<{ sessionToken: string; enabled: boolean }> = [];
    const firstReport = Promise.withResolvers<void>();

    const reporter = createPasskeyProviderReporter({
      bridge: {
        canCheckProviderStatus: true,
        async getProviderStatus() {
          return "disabled";
        },
      },
      isCurrentSession: async () => true,
      async report(input) {
        if (calls.length === 0) await firstReport.promise;
        calls.push(input);
      },
    });

    const first = reporter.reportStatus("sess-1", "disabled");
    const duplicate = reporter.reportStatus("sess-1", "disabled");
    const flip = reporter.reportStatus("sess-1", "enabled");
    firstReport.resolve();

    expect(await Promise.all([first, duplicate, flip])).toEqual([true, false, true]);
    expect(calls).toEqual([
      { sessionToken: "sess-1", enabled: false },
      { sessionToken: "sess-1", enabled: true },
    ]);
  });
});
