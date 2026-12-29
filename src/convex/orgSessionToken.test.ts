import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { deriveOrgMasterKey, deriveOrgSessionToken, ORG_MASTER_LABEL, ORG_SESSION_LABEL_PREFIX, ORG_SESSION_TOKEN_PREFIX } from "./orgSessionToken";

const nodeDerive = (sessionToken: string, organization: string): string => {
  const orgMaster = createHmac("sha256", Buffer.from(sessionToken, "utf8")).update(ORG_MASTER_LABEL, "utf8").digest();
  const derived = createHmac("sha256", orgMaster)
    .update(ORG_SESSION_LABEL_PREFIX + organization, "utf8")
    .digest();
  return ORG_SESSION_TOKEN_PREFIX + derived.toString("base64url");
};

describe("deriveOrgSessionToken (Hermes-safe pure JS)", () => {
  test("matches the native passkey providers' master key and organization session vector", () => {
    expect(deriveOrgMasterKey("jive_session_short")).toBe("wok5IeT3wvAYmiM5Rco3pIvGa4d0tDiyUz4uDEVlpbM");
    expect(deriveOrgSessionToken("jive_session_short", "acme")).toBe("jive_org_XEmyoEzpgAojbDI2BtW1bmtaVHPMuHRtZhVXKREp4uk");
  });

  test("matches Node crypto HMAC-SHA256 byte-for-byte across short, long, and UTF-8 inputs", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["jive_session_short", "acme"],
      ["jive_session_" + "x".repeat(120), "jive-sh"],
      ["session-with-unicode-🔑-é", "org-beta-42"],
      ["", "empty-session"],
    ];
    for (const [sessionToken, organization] of cases) {
      const derived = deriveOrgSessionToken(sessionToken, organization);
      expect(derived).toBe(nodeDerive(sessionToken, organization));
      expect(derived.startsWith(ORG_SESSION_TOKEN_PREFIX)).toBe(true);
    }
  });

  test("domain-separates organizations so Org A token differs from Org B token and raw session token", () => {
    const session = "jive_session_super_secret_token";
    const orgA = deriveOrgSessionToken(session, "org-a");
    const orgB = deriveOrgSessionToken(session, "org-b");
    expect(orgA).not.toBe(orgB);
    expect(orgA).not.toBe(session);
    expect(orgB).not.toBe(session);
  });
});
