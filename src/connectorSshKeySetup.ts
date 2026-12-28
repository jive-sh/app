import { Option, pipe, Predicate, Schema } from "effect";
import type { CompleteSetupStepResult, completeSetupStepRef } from "./connectorPasskeySetup";
import { userError } from "./problem";

/**
 * Generic SSH key setup for a connector connection (`connectors:groups` -> `setup` with `_tag: "OrganizationSshKey"`,
 * completed via `connectors:completeSetupStep`). Driven by server-provided metadata (`keyTitle`, `sshPublicKey`,
 * `instructions`, and validated `https:` `url`).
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
    maybeCompletedAt: Schema.OptionFromOptionalKey(Schema.Unknown),
  }),
  Schema.encodeKeys({ maybeUrl: "url", maybeSshPublicKey: "sshPublicKey", maybeCompletedAt: "completedAt" }),
);
const readSshKeyStep = Schema.decodeUnknownOption(SshKeySetupStepSchema);

const getNonEmptyText = (maybeText: Option.Option<string>): Option.Option<string> =>
  pipe(
    maybeText,
    Option.map((text) => text.trim()),
    Option.filter((text) => text !== ""),
  );

export const decodeSshKeySetupStep = (raw: unknown): Option.Option<SshKeySetup> =>
  Option.map(readSshKeyStep(raw), ({ step, keyTitle, instructions, maybeUrl, maybeSshPublicKey, maybeCompletedAt }) => ({
    _tag: "OrganizationSshKey",
    step,
    keyTitle,
    instructions,
    maybeSetupUrl: Option.filter(maybeUrl, Predicate.isString),
    maybeSshPublicKey: getNonEmptyText(Option.filter(maybeSshPublicKey, Predicate.isString)),
    verified: Option.exists(maybeCompletedAt, Predicate.isNumber),
  }));

export type SshKeySetupView =
  | {
      readonly mode: "verified";
      readonly badge: "✓ SSH key verified";
      readonly detail: "Authentication and signing ready";
    }
  | {
      readonly mode: "member-pending";
      readonly status: "Not configured";
      readonly detail: "Owners only";
    }
  | {
      readonly mode: "setup";
      readonly title: "Add organization SSH key";
      readonly keyTitle: string;
      readonly maybeSshPublicKey: Option.Option<string>;
      readonly maybeMissingKeyWarning: Option.Option<string>;
      readonly maybeSetupUrl: Option.Option<string>;
      readonly openLabel: string;
      readonly maybeInstructions: Option.Option<string>;
      readonly confirmLabel: "Verify SSH keys";
    };

/** Pure view-model for `ConnectorSshKeySetup`, driven strictly by `connectorName`, `sshKeySetup` and `canConnect`. */
export function sshKeySetupView({
  connectorName,
  sshKeySetup,
  canConnect,
}: {
  readonly connectorName: string;
  readonly sshKeySetup: SshKeySetup;
  readonly canConnect: boolean;
}): SshKeySetupView {
  if (sshKeySetup.verified) return { mode: "verified", badge: "✓ SSH key verified", detail: "Authentication and signing ready" };
  if (!canConnect) return { mode: "member-pending", status: "Not configured", detail: "Owners only" };
  const trimmedName = connectorName.trim();
  const maybeSshPublicKey = getNonEmptyText(sshKeySetup.maybeSshPublicKey);
  return {
    mode: "setup",
    title: "Add organization SSH key",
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
