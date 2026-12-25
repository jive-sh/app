import { describe, expect, test } from "bun:test";
import { getFunctionName } from "./convex/functions";
import {
  decodePasskeySetup,
  interpretPasskeyVerifyReply,
  markPasskeyVerifiedOnClient,
  markPasskeyVerifiedRef,
  passkeySetupUrl,
  passkeySetupView,
  type MarkPasskeyVerifiedResult,
  type PasskeySetup,
} from "./connectorPasskeySetup";

const unverifiedSetup = (overrides: Partial<PasskeySetup> = {}): PasskeySetup => ({
  rpId: "example.com",
  tfaSetupUrl: "https://example.com/settings/alice/tfa",
  instructions: "Click Add Security Key and choose Jive (acme)",
  signerConfigured: true,
  verified: false,
  verifiedAt: null,
  ...overrides,
});

describe("passkeySetupUrl", () => {
  test("accepts clean https URLs whose origin matches rpId", () => {
    expect(passkeySetupUrl({ rpId: "www.npmjs.com", tfaSetupUrl: "https://www.npmjs.com/settings/jive-bot/tfa" }))
      .toBe("https://www.npmjs.com/settings/jive-bot/tfa");
    expect(passkeySetupUrl({ rpId: "WWW.NPMJS.COM", tfaSetupUrl: "https://www.npmjs.com/settings/jive-bot/tfa?tab=keys" }))
      .toBe("https://www.npmjs.com/settings/jive-bot/tfa?tab=keys");
    expect(passkeySetupUrl({ rpId: "github.com", tfaSetupUrl: "https://github.com:443/settings/security#passkeys" }))
      .toBe("https://github.com/settings/security#passkeys");
  });

  test.each([
    { name: "null URL", rpId: "example.com", tfaSetupUrl: null },
    { name: "empty URL", rpId: "example.com", tfaSetupUrl: "" },
    { name: "leading whitespace", rpId: "example.com", tfaSetupUrl: " https://example.com/tfa" },
    { name: "control character", rpId: "example.com", tfaSetupUrl: "https://example.com/tfa\n" },
    { name: "http scheme", rpId: "example.com", tfaSetupUrl: "http://example.com/tfa" },
    { name: "javascript scheme", rpId: "example.com", tfaSetupUrl: "javascript:alert(1)" },
    { name: "data scheme", rpId: "example.com", tfaSetupUrl: "data:text/html,hi" },
    { name: "different host", rpId: "example.com", tfaSetupUrl: "https://evil.com/tfa" },
    { name: "suffix spoof host", rpId: "example.com", tfaSetupUrl: "https://example.com.evil.com/tfa" },
    { name: "subdomain mismatch", rpId: "www.npmjs.com", tfaSetupUrl: "https://sub.www.npmjs.com/tfa" },
    { name: "apex when rpId has www", rpId: "www.npmjs.com", tfaSetupUrl: "https://npmjs.com/tfa" },
    { name: "non-default port", rpId: "example.com", tfaSetupUrl: "https://example.com:8443/tfa" },
    { name: "embedded username", rpId: "example.com", tfaSetupUrl: "https://user@example.com/tfa" },
    { name: "embedded credentials", rpId: "example.com", tfaSetupUrl: "https://user:pass@example.com/tfa" },
    { name: "invalid URL syntax", rpId: "example.com", tfaSetupUrl: "not-a-url" },
    { name: "empty rpId", rpId: "", tfaSetupUrl: "https://example.com/tfa" },
    { name: "single-label rpId", rpId: "localhost", tfaSetupUrl: "https://localhost/tfa" },
    { name: "path in rpId", rpId: "example.com/tfa", tfaSetupUrl: "https://example.com/tfa" },
    { name: "port in rpId", rpId: "example.com:443", tfaSetupUrl: "https://example.com/tfa" },
  ])("rejects $name", ({ rpId, tfaSetupUrl }) => {
    expect(passkeySetupUrl({ rpId, tfaSetupUrl })).toBeUndefined();
  });
});

describe("decodePasskeySetup", () => {
  test("returns undefined when omitted or null for backward compatibility with older org servers", () => {
    expect(decodePasskeySetup(undefined)).toBeUndefined();
    expect(decodePasskeySetup(null)).toBeUndefined();
    expect(decodePasskeySetup("invalid")).toBeUndefined();
    expect(decodePasskeySetup({ rpId: "example.com" })).toBeUndefined();
  });

  test("decodes valid verified and unverified payloads", () => {
    const pending = unverifiedSetup();
    expect(decodePasskeySetup(pending)).toEqual(pending);

    const verified: PasskeySetup = {
      rpId: "www.npmjs.com",
      tfaSetupUrl: null,
      instructions: "Click Add Security Key and choose Jive (jive-sh)",
      signerConfigured: true,
      verified: true,
      verifiedAt: 1_700_000_000_000,
    };
    expect(decodePasskeySetup(verified)).toEqual(verified);
  });
});

describe("markPasskeyVerifiedOnClient", () => {
  test("invokes connectors:markPasskeyVerified and returns verified status", async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const expected: MarkPasskeyVerifiedResult = {
      status: "verified",
      connectionId: "npm:conn-1",
      account: "jive-bot",
      passkeyId: "pk_123",
      verifiedAt: 1_700_000_000_000,
    };
    const result = await markPasskeyVerifiedOnClient(
      {
        async mutation(ref, args) {
          calls.push({ name: getFunctionName(ref), args });
          return expected;
        },
      },
      "npm:conn-1",
    );
    expect(getFunctionName(markPasskeyVerifiedRef)).toBe("connectors:markPasskeyVerified");
    expect(calls).toEqual([{ name: "connectors:markPasskeyVerified", args: { connectionId: "npm:conn-1" } }]);
    expect(result).toEqual(expected);
  });

  test("preserves refused.reason when the org passkey has not been created yet", async () => {
    const refused: MarkPasskeyVerifiedResult = {
      status: "refused",
      reason: "No passkey found for www.npmjs.com yet. Add a security key first.",
    };
    const result = await markPasskeyVerifiedOnClient(
      {
        async mutation() {
          return refused;
        },
      },
      "npm:conn-1",
    );
    expect(result).toEqual(refused);
  });

  test("interprets verified, refused with reason, and blank refusal replies", () => {
    expect(interpretPasskeyVerifyReply({
      status: "verified",
      connectionId: "npm:conn-1",
      account: "jive-bot",
      passkeyId: "pk_1",
      verifiedAt: 123,
    })).toEqual({ verified: true });

    expect(interpretPasskeyVerifyReply({
      status: "refused",
      reason: "No passkey found for example.com yet.",
    })).toEqual({ verified: false, error: "No passkey found for example.com yet." });

    expect(interpretPasskeyVerifyReply({
      status: "refused",
      reason: "   ",
    })).toEqual({ verified: false, error: "Passkey not verified" });
  });
});

describe("passkeySetupView", () => {
  test("returns verified status indicator when passkeySetup.verified is true", () => {
    expect(passkeySetupView({
      connectorName: "Registry",
      passkeySetup: unverifiedSetup({ verified: true, verifiedAt: 123 }),
      canConnect: true,
    })).toEqual({
      mode: "verified",
      badge: "✓ Passkey registered",
      detail: "Automated 2FA ready",
    });
  });

  test("returns read-only pending state for non-owners when unverified", () => {
    expect(passkeySetupView({
      connectorName: "Registry",
      passkeySetup: unverifiedSetup(),
      canConnect: false,
    })).toEqual({
      mode: "member-pending",
      status: "Not registered",
      detail: "Owners only",
    });
  });

  test("builds generic setup card model from connectorName and passkeySetup", () => {
    const view = passkeySetupView({
      connectorName: "GitHub",
      passkeySetup: unverifiedSetup({
        rpId: "github.com",
        tfaSetupUrl: "https://github.com/settings/security",
        instructions: "Click Add passkey and choose Jive (acme)",
      }),
      canConnect: true,
    });
    expect(view).toEqual({
      mode: "setup",
      title: "Register passkey for automated 2FA",
      setupUrl: "https://github.com/settings/security",
      openLabel: "Open GitHub 2FA settings",
      steps: [
        "Open GitHub 2FA settings.",
        "Click Add passkey and choose Jive (acme)",
        "Return here and select \"I've added the key\".",
      ],
      signerWarning: undefined,
      confirmLabel: "I've added the key",
    });
  });

  test("omits invalid deep links and surfaces signer warning when signerConfigured is false", () => {
    const view = passkeySetupView({
      connectorName: "Example",
      passkeySetup: unverifiedSetup({
        rpId: "example.com",
        tfaSetupUrl: "https://evil.com/phish",
        signerConfigured: false,
      }),
      canConnect: true,
    });
    expect(view.mode).toBe("setup");
    if (view.mode === "setup") {
      expect(view.setupUrl).toBeUndefined();
      expect(view.steps).toEqual([
        "Click Add Security Key and choose Jive (acme)",
        "Return here and select \"I've added the key\".",
      ]);
      expect(view.signerWarning).toBe("Passkey signer isn’t configured on this organization’s server yet.");
    }
  });
});
