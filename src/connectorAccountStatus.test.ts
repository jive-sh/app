import { describe, expect, test } from "bun:test";
import { accountStatusLabel, decodeAccountStatus } from "./connectorAccountStatus";
import type { PasskeySetup } from "./connectorPasskeySetup";

const setup = (verified: boolean): PasskeySetup => ({
  completion: { _tag: "MarkVerified" }, rpId: "www.npmjs.com", tfaSetupUrl: null, instructions: "", signerConfigured: true, verified, verifiedAt: null,
});

describe("an account's status", () => {
  test.each([
    { status: { _tag: "Connected" }, label: "Connected" },
    { status: { _tag: "SetupIncomplete", missing: ["passkey"] }, label: "Setup incomplete" },
    { status: { _tag: "SignInExpired" }, label: "Sign-in expired" },
  ])("is what the server sent: $label", ({ status, label }) => {
    expect(accountStatusLabel[decodeAccountStatus({ status, setup: [setup(true)] })]).toBe(label);
  });

  test.each([
    { name: "a server older than statuses", status: undefined },
    { name: "a status newer than this app", status: { _tag: "Paused" } },
    { name: "something that is no status", status: { _tag: "toString" } },
  ])("of $name goes by the setup it can read", ({ status }) => {
    expect(decodeAccountStatus({ status, setup: [] })).toBe("Connected");
    expect(decodeAccountStatus({ status, setup: [setup(true)] })).toBe("Connected");
    expect(decodeAccountStatus({ status, setup: [setup(true), setup(false)] })).toBe("SetupIncomplete");
  });
});
