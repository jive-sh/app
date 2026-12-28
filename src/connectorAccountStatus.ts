import { Option, Schema } from "effect";
import type { AccountSetupStep } from "./connectorPasskeySetup";

const AccountStatus = Schema.Literals(["Connected", "SetupIncomplete", "SignInExpired"]);
/**
 * Whether a connected account works, as its connector says (`connectors:groups`, `status`): connected, still missing a
 * step a person does at the outside system, or no longer accepted by it.
 */
export type AccountStatus = typeof AccountStatus.Type;

export const accountStatusLabel: Readonly<Record<AccountStatus, string>> = {
  Connected: "Connected",
  SetupIncomplete: "Setup incomplete",
  SignInExpired: "Sign-in expired",
};

const readStatus = Schema.decodeUnknownOption(Schema.Struct({ _tag: AccountStatus }));

/**
 * The status a server sent. A server older than jive-abstract-organization 0.36.0 sends none, and a newer one may send
 * one this app doesn't know: then a setup step that isn't done says what is known.
 */
export const decodeAccountStatus = ({
  maybeStatus,
  setup,
}: {
  readonly maybeStatus: Option.Option<unknown>;
  readonly setup: ReadonlyArray<AccountSetupStep>;
}): AccountStatus =>
  Option.match(Option.flatMap(maybeStatus, readStatus), {
    onNone: () => (setup.some(({ verified }) => !verified) ? "SetupIncomplete" : "Connected"),
    onSome: ({ _tag }) => _tag,
  });
