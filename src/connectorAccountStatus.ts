import type { PasskeySetup } from "./connectorPasskeySetup";

/**
 * Whether a connected account works, as its connector says (`connectors:groups`, `status`): connected, still missing a
 * step a person does at the outside system, or no longer accepted by it.
 */
export type AccountStatus = "Connected" | "SetupIncomplete" | "SignInExpired";

export const accountStatusLabel: Readonly<Record<AccountStatus, string>> = {
  Connected: "Connected",
  SetupIncomplete: "Setup incomplete",
  SignInExpired: "Sign-in expired",
};

const isStatus = (tag: unknown): tag is AccountStatus => typeof tag === "string" && Object.hasOwn(accountStatusLabel, tag);

/**
 * The status a server sent. A server older than jive-abstract-organization 0.36.0 sends none, and a newer one may send
 * one this app doesn't know: then a setup step that isn't done says what is known.
 */
export function decodeAccountStatus(input: { readonly status: unknown; readonly setup: ReadonlyArray<PasskeySetup> }): AccountStatus {
  const { status, setup } = input;
  const tag = typeof status === "object" && status !== null && "_tag" in status ? status._tag : "None";
  if (isStatus(tag)) return tag;
  return setup.some(({ verified }) => !verified) ? "SetupIncomplete" : "Connected";
}
