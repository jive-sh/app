import { Array as Arr, Option } from "effect";
import type { AccountStatus } from "./connectorAccountStatus";
import type { Content } from "./theme/content";

/**
 * The Setup section of a connected account: what a person does at the connector's own system before the organization can
 * use the account in full. Every kind of step gives the same `SetupStep`, and the section knows nothing else of it.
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

export interface SetupStep extends SetupStepText {
  /** Unlike any other step's of the same account. */
  readonly id: string;
  /** Whether the organization's server says so. */
  readonly done: boolean;
  /**
   * Draws what an owner does to finish the step. It stays mounted while its row is closed, so a check that runs then keeps
   * its state: closed, it draws nothing and starts no check. It calls `onDone` once the connector's system confirms the step.
   */
  readonly drawToDo: (row: { readonly isOpen: boolean; readonly onDone: () => void }) => Content;
}

export interface SetupProgress {
  readonly summary: string;
  readonly isComplete: boolean;
  /** The step a person does next, which opens by itself. */
  readonly maybeNextId: Option.Option<string>;
}

/** How far an account's setup is. A step this app can't show leaves it unfinished, whatever the ones it shows say. */
export function setupProgress({
  steps,
  hasUnknownStep,
}: {
  readonly steps: ReadonlyArray<Pick<SetupStep, "id" | "done">>;
  readonly hasUnknownStep: boolean;
}): SetupProgress {
  const maybeNextId = Option.map(
    Arr.findFirst(steps, ({ done }) => !done),
    ({ id }) => id,
  );
  return {
    maybeNextId,
    isComplete: Option.isNone(maybeNextId) && !hasUnknownStep,
    summary: hasUnknownStep
      ? "This version of Jive can’t show every step. Update Jive to finish setup."
      : `${steps.filter(({ done }) => done).length} of ${steps.length} steps done`,
  };
}

/** Whether the server waits for a step of a kind this app doesn't know, which reading its answer leaves out. */
export const hasUnknownSetupStep = ({
  status,
  setup,
}: {
  readonly status: AccountStatus;
  readonly setup: ReadonlyArray<{ readonly verified: boolean }>;
}): boolean => status === "SetupIncomplete" && setup.every(({ verified }) => verified);
