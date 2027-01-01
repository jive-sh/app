import { Option } from "effect";
import type { AccountStatus } from "./connectorAccountStatus";

/**
 * Shared copy and unknown-step detection for post-sign-in connector setup steps (passkeys, SSH keys).
 */

/** Whom a step is for, in the names a person knows. */
export interface SetupAccount {
  readonly organizationName: string;
  readonly connectorName: string;
  readonly maybeAccountName: Option.Option<string>;
}
export const setupAccountName = ({ maybeAccountName }: SetupAccount): string => Option.getOrElse(maybeAccountName, () => "this account");

/** What a step's row says. */
export interface SetupStepText {
  readonly name: string;
  /** What the step is for, in one line. */
  readonly purpose: string;
  /** What is so once the step is done. */
  readonly doneDetail: string;
}

/** Whether the server waits for a step of a kind this app doesn't know, which reading its answer leaves out. */
export const hasUnknownSetupStep = ({
  status,
  setup,
}: {
  readonly status: AccountStatus;
  readonly setup: ReadonlyArray<{ readonly verified: boolean }>;
}): boolean => status === "SetupIncomplete" && setup.every(({ verified }) => verified);
