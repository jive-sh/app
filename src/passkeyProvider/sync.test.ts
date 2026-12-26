import { describe, expect, test } from "bun:test";
import { base64UrlToBytes } from "./bytes";
import type { CachedOrganization, PasskeyProviderBridge, ProviderPasskeyIdentity } from "./interface";
import {
  buildOrganizationUserHandle,
  buildPasskeyIdentities,
  buildRecordIdentifier,
  createPasskeyProviderSync,
  diffPasskeyIdentities,
  extractCachedOrganizations,
  formatPasskeyDisplayName,
  parseRecordIdentifier,
  type OrgServerPasskey,
} from "./sync";

function makeMemoryBridge(supported = true) {
  let session: { sessionToken: string; serverUrl: string } | undefined;
  let organizations: ReadonlyArray<CachedOrganization> = [];
  let passkeys: ReadonlyArray<ProviderPasskeyIdentity> = [];
  let clearCount = 0;

  const bridge: PasskeyProviderBridge = {
    isSupported: supported,
    canCheckProviderStatus: supported,
    canOpenProviderSettings: supported,
    async syncSession(input) { session = input; },
    async syncOrganizations(orgs) { organizations = orgs; },
    async syncPasskeys(ids) { passkeys = ids; },
    async clearAll() {
      clearCount++;
      session = undefined;
      organizations = [];
      passkeys = [];
    },
    async getProviderState() {
      return { enabled: supported, supportsIncrementalUpdates: true, supported };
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
    snapshot: () => ({ session, organizations, passkeys, clearCount }),
  };
}

describe("organization and identity formatting", () => {
  test("extractCachedOrganizations filters orgs without Convex URLs, trims trailing slashes, and sorts", () => {
    const result = extractCachedOrganizations([
      { name: "zeta", convexServer: { url: "https://zeta.convex.cloud///" } },
      { name: "no-server", convexServer: null },
      { name: "blank-url", convexServer: { url: "   " } },
      { name: "alpha", convexServer: { url: "https://alpha.convex.cloud/" } },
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
    expect(parseRecordIdentifier(recordId)).toEqual({ organization: "jive-sh", credentialId: "cred-abc" });
    expect(parseRecordIdentifier("missing-separator")).toBeUndefined();
    expect(parseRecordIdentifier(":leading")).toBeUndefined();
    expect(parseRecordIdentifier("trailing:")).toBeUndefined();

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

describe("createPasskeyProviderSync", () => {
  test("syncs session, cached organizations, and org passkeys while isolating single-org failures", async () => {
    const mem = makeMemoryBridge(true);
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      serverUrl: "https://server.jive.sh",
      isCurrentSession: async (token) => token === "sess-1",
      async listOrgPasskeys(org): Promise<ReadonlyArray<OrgServerPasskey>> {
        if (org.name === "broken") throw new Error("unreachable");
        return [{ credentialId: `cred-${org.name}`, publicKeySpki: "spki", rpId: "github.com" }];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [
        { name: "jive-sh", convexServer: { url: "https://jive-sh.convex.cloud" } },
        { name: "broken", convexServer: { url: "https://broken.convex.cloud" } },
        { name: "no-convex", convexServer: null },
      ],
    });

    expect(outcome).toEqual({
      syncedOrganizations: 2,
      syncedIdentities: 1,
      failedOrganizations: ["broken"],
      aborted: false,
    });
    expect(mem.snapshot().session).toEqual({ sessionToken: "sess-1", serverUrl: "https://server.jive.sh" });
    expect(mem.snapshot().organizations.map((o) => o.name)).toEqual(["broken", "jive-sh"]);
    expect(mem.snapshot().passkeys).toHaveLength(1);
    expect(mem.snapshot().passkeys[0]?.displayName).toBe("Jive (jive-sh)");
  });

  test("aborts without writing passkeys if session ends mid-flight", async () => {
    const mem = makeMemoryBridge(true);
    let activeSession: string | undefined = "sess-1";
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      serverUrl: "https://server.jive.sh",
      isCurrentSession: async (token) => token === activeSession,
      async listOrgPasskeys() {
        // Simulate sign-out occurring while org server queries are in flight.
        activeSession = undefined;
        await mem.bridge.clearAll();
        return [{ credentialId: "late-cred", publicKeySpki: "spki", rpId: "github.com" }];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [{ name: "jive-sh", convexServer: { url: "https://jive-sh.convex.cloud" } }],
    });

    expect(outcome.aborted).toBe(true);
    expect(mem.snapshot().session).toBeUndefined();
    expect(mem.snapshot().passkeys).toEqual([]);
  });

  test("is a no-op when native module is unavailable", async () => {
    const mem = makeMemoryBridge(false);
    let queried = false;
    const sync = createPasskeyProviderSync({
      bridge: mem.bridge,
      serverUrl: "https://server.jive.sh",
      isCurrentSession: async () => true,
      async listOrgPasskeys() {
        queried = true;
        return [];
      },
    });

    const outcome = await sync.syncAll({
      sessionToken: "sess-1",
      organizations: [{ name: "jive-sh", convexServer: { url: "https://jive-sh.convex.cloud" } }],
    });
    expect(outcome).toEqual({
      syncedOrganizations: 0,
      syncedIdentities: 0,
      failedOrganizations: [],
      aborted: false,
    });
    expect(queried).toBe(false);
  });
});
