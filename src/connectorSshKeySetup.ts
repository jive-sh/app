import { Option, pipe, Predicate, Schema } from "effect";
import { setupAccountName, type SetupAccount, type SetupStepText } from "./accountSetup";
import type { CompleteSetupStepResult, completeSetupStepRef } from "./connectorPasskeySetup";
import { makeFunctionReference } from "./convex/functions";
import { Problem, userError } from "./problem";

/**
 * The organization server lists SSH key setup on the account. Only connectors that offer temporary approval
 * can add the key automatically. Every connector can verify the key after the owner adds it manually.
 */

export interface SshKeySetup {
  readonly _tag: "OrganizationSshKey";
  readonly step: string;
  readonly keyTitle: string;
  /** Where the outside system takes the SSH key, as the server sent it. `getSshKeySetupUrl` says whether it may be opened. */
  readonly maybeSetupUrl: Option.Option<string>;
  readonly instructions: string;
  /** The organization's OpenSSH public key line, populated by the organization server once keys are initialized. */
  readonly maybeSshPublicKey: Option.Option<string>;
  readonly canAutomate: boolean;
  readonly verified: boolean;
}

const LAST_CONTROL = 31;
const DELETE = 127;
const isControl = (character: string): boolean => character.charCodeAt(0) <= LAST_CONTROL || character.charCodeAt(0) === DELETE;

/** An `https:` address written cleanly, with no embedded credentials or non-default port. None for any other text. */
export const getSshKeySetupUrl = (maybeSetupUrl: Option.Option<string>): Option.Option<string> =>
  pipe(
    maybeSetupUrl,
    Option.filter((address) => address !== "" && address.trim() === address && !Array.from(address).some(isControl)),
    Option.flatMap(Option.liftThrowable((address) => new URL(address))),
    Option.filter((url) => url.protocol === "https:" && url.username === "" && url.password === "" && url.port === ""),
    Option.map((url) => url.href),
  );

const SshKeySetupStepSchema = pipe(
  Schema.Struct({
    _tag: Schema.Literal("OrganizationSshKey"),
    step: Schema.String,
    keyTitle: Schema.String,
    instructions: Schema.String,
    maybeUrl: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeSshPublicKey: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeCanAutomate: Schema.OptionFromOptionalKey(Schema.Unknown),
    maybeCompletedAt: Schema.OptionFromOptionalKey(Schema.Unknown),
  }),
  Schema.encodeKeys({ maybeUrl: "url", maybeSshPublicKey: "sshPublicKey", maybeCanAutomate: "canAutomate", maybeCompletedAt: "completedAt" }),
);
const readSshKeyStep = Schema.decodeUnknownOption(SshKeySetupStepSchema);

const getNonEmptyText = (maybeText: Option.Option<string>): Option.Option<string> =>
  pipe(
    maybeText,
    Option.map((text) => text.trim()),
    Option.filter((text) => text !== ""),
  );

export const decodeSshKeySetupStep = (raw: unknown): Option.Option<SshKeySetup> =>
  Option.map(readSshKeyStep(raw), ({ step, keyTitle, instructions, maybeUrl, maybeSshPublicKey, maybeCanAutomate, maybeCompletedAt }) => ({
    _tag: "OrganizationSshKey",
    step,
    keyTitle,
    instructions,
    maybeSetupUrl: Option.filter(maybeUrl, Predicate.isString),
    maybeSshPublicKey: getNonEmptyText(Option.filter(maybeSshPublicKey, Predicate.isString)),
    canAutomate: Option.contains(maybeCanAutomate, true),
    verified: Option.exists(maybeCompletedAt, Predicate.isNumber),
  }));

type SetupStepArgs = { readonly connectionId: string; readonly step: string };
export const startSetupStepRef = makeFunctionReference<"action", SetupStepArgs, unknown>("connectors:startSetupStep");
export const pollSetupStepRef = makeFunctionReference<"action", SetupStepArgs & { readonly requestId: string }, unknown>("connectors:pollSetupStep");

const SshKeyAutomationWaitingStep = Schema.Struct({
  kind: Schema.Literal("device-code"),
  userCode: Schema.NonEmptyString.check(Schema.isTrimmed()),
  verificationUrl: Schema.String,
  expiresAt: Schema.Finite,
  pollAfterMs: Schema.Finite.check(Schema.isGreaterThan(0)),
});
export type SshKeyAutomationWaitingStep = typeof SshKeyAutomationWaitingStep.Type;
const SshKeyAutomationReply = Schema.Union([
  Schema.Struct({ status: Schema.Literal("waiting"), requestId: Schema.NonEmptyString, step: SshKeyAutomationWaitingStep }),
  Schema.Struct({ status: Schema.Literal("completed") }),
  Schema.Struct({ status: Schema.Literal("refused"), reason: Schema.String }),
]);
export type SshKeyAutomationReply = typeof SshKeyAutomationReply.Type;
const decodeAutomationReply = Schema.decodeUnknownOption(SshKeyAutomationReply);

export function readSshKeyAutomationReply(raw: unknown): SshKeyAutomationReply {
  const maybeReply = decodeAutomationReply(raw);
  if (Option.isNone(maybeReply)) {
    throw new Problem({
      why: "The connector returned an unrecognized SSH setup response.",
      recoveryAction: "Update Jive or add the SSH keys manually.",
    });
  }
  const reply = maybeReply.value;
  if (reply.status !== "waiting") return reply;
  const maybeUrl = getSshKeySetupUrl(Option.some(reply.step.verificationUrl));
  if (Option.isNone(maybeUrl)) {
    throw new Problem({
      why: "The connector’s approval link isn’t a valid HTTPS address.",
      recoveryAction: "Check the connector settings or add the SSH keys manually.",
    });
  }
  return { ...reply, step: { ...reply.step, verificationUrl: maybeUrl.value } };
}

export function interpretSshKeyAutomationRefusal(reason: string, connectorName: string): string {
  const whatFailed = "Couldn’t set up the SSH keys automatically.";
  const why = reason.trim();
  if (why === "expired") return userError(whatFailed, `The ${connectorName} approval code expired.`, "Start again to get a new code.");
  if (why === "denied") {
    return userError(whatFailed, `Permission wasn’t granted in ${connectorName}.`, "Try again and approve the request, or add the keys manually.");
  }
  return userError(whatFailed, why === "" ? `${connectorName} didn’t approve the request.` : why, "Try again or add the keys manually.");
}

/** The key signs in over SSH and signs commits, so the step is done only once the account has it for both. */
export const sshKeyStepText = (account: SetupAccount): SetupStepText => ({
  name: "Add the SSH key",
  purpose: `Lets ${account.organizationName} connect over SSH and sign commits as ${setupAccountName(account)}.`,
  doneDetail: "SSH key verified. Authentication and signing ready",
});

export interface SshKeySetupView {
  readonly keyTitle: string;
  readonly maybeSshPublicKey: Option.Option<string>;
  readonly maybeMissingKeyWarning: Option.Option<string>;
  readonly maybeSetupUrl: Option.Option<string>;
  readonly openLabel: string;
  readonly maybeInstructions: Option.Option<string>;
  readonly confirmLabel: "Verify SSH keys";
}

/** What `ConnectorSshKeySetup` shows an owner while the step is to do, driven strictly by `connectorName` and `sshKeySetup`. */
export function sshKeySetupView({ connectorName, sshKeySetup }: { readonly connectorName: string; readonly sshKeySetup: SshKeySetup }): SshKeySetupView {
  const trimmedName = connectorName.trim();
  const maybeSshPublicKey = getNonEmptyText(sshKeySetup.maybeSshPublicKey);
  return {
    keyTitle: sshKeySetup.keyTitle,
    maybeSshPublicKey,
    maybeMissingKeyWarning: Option.isNone(maybeSshPublicKey)
      ? Option.some("This organization’s SSH key isn’t initialized on its server yet. Deploy the organization to initialize keys, then return here.")
      : Option.none(),
    maybeSetupUrl: getSshKeySetupUrl(sshKeySetup.maybeSetupUrl),
    openLabel: trimmedName === "" ? "Open SSH settings" : `Open ${trimmedName} SSH settings`,
    maybeInstructions: getNonEmptyText(Option.some(sshKeySetup.instructions)),
    confirmLabel: "Verify SSH keys",
  };
}

export interface SshKeyActionClient {
  action(action: typeof completeSetupStepRef, args: { connectionId: string; step: string }): Promise<CompleteSetupStepResult>;
}

/** Interprets the server's reply for UI state updates. */
export function interpretSshKeyVerifyReply(reply: CompleteSetupStepResult): { readonly verified: true } | { readonly verified: false; readonly error: string } {
  if (reply.status !== "refused") return { verified: true };
  const reason = reply.reason.trim();
  const why = reason === "" ? "The organization’s SSH key wasn’t found as both an Authentication Key and a Signing Key yet." : reason;
  return {
    verified: false,
    error: userError("Couldn’t verify the SSH keys.", why, "Add the key as both an Authentication Key and a Signing Key, then tap “Verify SSH keys” again."),
  };
}
