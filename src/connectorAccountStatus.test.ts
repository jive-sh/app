import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { accountStatusLabel, decodeAccountStatus } from "./connectorAccountStatus";
import { SetupCompletion, type PasskeySetup } from "./connectorPasskeySetup";

const setup = (verified: boolean): PasskeySetup => ({
  _tag: "OrganizationPasskey",
  completion: SetupCompletion.MarkVerified(),
  rpId: "www.npmjs.com",
  maybeSetupUrl: Option.none(),
  instructions: "",
  signerConfigured: true,
  verified,
});

describe("an account's status", () => {
  test.each([
    { status: { _tag: "Connected" }, label: "Connected" },
    { status: { _tag: "SetupIncomplete", missing: ["passkey"] }, label: "Setup incomplete" },
    { status: { _tag: "SignInExpired" }, label: "Sign-in expired" },
  ])("is what the server sent: $label", ({ status, label }) => {
    expect(accountStatusLabel[decodeAccountStatus({ maybeStatus: Option.some(status), setup: [setup(true)] })]).toBe(label);
  });

  test.each([
    { name: "a server older than statuses", maybeStatus: Option.none() },
    { name: "a status newer than this app", maybeStatus: Option.some({ _tag: "Paused" }) },
    { name: "something that is no status", maybeStatus: Option.some({ _tag: "toString" }) },
  ])("of $name goes by the setup it can read", ({ maybeStatus }) => {
    expect(decodeAccountStatus({ maybeStatus, setup: [] })).toBe("Connected");
    expect(decodeAccountStatus({ maybeStatus, setup: [setup(true)] })).toBe("Connected");
    expect(decodeAccountStatus({ maybeStatus, setup: [setup(true), setup(false)] })).toBe("SetupIncomplete");
  });
});
