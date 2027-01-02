import { Array as Arr, Option, pipe, Predicate, Schema } from "effect";
import { hasUnknownSetupStep } from "./accountSetup";
import type { AccountStatus } from "./connectorAccountStatus";
import { SetupCompletion, type AccountSetupStep, type PasskeySetup } from "./connectorPasskeySetup";
import type { SshKeySetup } from "./connectorSshKeySetup";

/**
 * Generic data-driven flat setup steps for any connector (`New` and `Edit` / `Finish setup`).
 * Uses server-provided `flatSteps` from `connectors:groups` when present, and synthesizes an equivalent flat sequence
 * from `connectOptions` and `setup` for older organization servers.
 */

export const FlatSetupStepKind = Schema.Literals([
  "connection-type",
  "permissions",
  "inputs",
  "sign-in-code",
  "sign-in-approve",
  "sign-in-direct",
  "passkey-provider",
  "passkey-register",
  "passkey-verify",
  "ssh-key",
]);
export type FlatSetupStepKind = typeof FlatSetupStepKind.Type;

export const FlatSetupStepSchema = pipe(
  Schema.Struct({
    id: Schema.String,
    kind: FlatSetupStepKind,
    title: Schema.String,
    doneTitle: Schema.String,
    maybeDescription: Schema.OptionFromOptionalKey(Schema.String),
    maybeSetupStep: Schema.OptionFromOptionalKey(Schema.String),
    maybeRpId: Schema.OptionFromOptionalKey(Schema.String),
    maybeCanAutomate: Schema.OptionFromOptionalKey(Schema.Boolean),
  }),
  Schema.encodeKeys({
    maybeDescription: "description",
    maybeSetupStep: "setupStep",
    maybeRpId: "rpId",
    maybeCanAutomate: "canAutomate",
  }),
);
export type FlatSetupStepDescriptor = typeof FlatSetupStepSchema.Type;

const readFlatStep = Schema.decodeUnknownOption(FlatSetupStepSchema);

/** Decodes server-provided `flatSteps`, ignoring unknown future step kinds. None when empty. */
export function decodeFlatSteps(raw: ReadonlyArray<unknown>): Option.Option<ReadonlyArray<FlatSetupStepDescriptor>> {
  const steps = Arr.getSomes(raw.map((item) => readFlatStep(item)));
  return steps.length === 0 ? Option.none() : Option.some(steps);
}

/** A connector's declared post-sign-in setup step preview from `connectOptions[].setupSteps`, before an account exists. */
export type SetupStepPreview =
  | { readonly _tag: "OrganizationPasskey"; readonly step: string; readonly maybeRpId: Option.Option<string> }
  | { readonly _tag: "OrganizationSshKey"; readonly step: string; readonly canAutomate: boolean };

const PasskeyPreviewSchema = pipe(
  Schema.Struct({
    _tag: Schema.Literal("OrganizationPasskey"),
    step: Schema.String,
    maybeRpId: Schema.OptionFromOptionalKey(Schema.Unknown),
  }),
  Schema.encodeKeys({ maybeRpId: "rpId" }),
);
const SshKeyPreviewSchema = pipe(
  Schema.Struct({
    _tag: Schema.Literal("OrganizationSshKey"),
    step: Schema.String,
    maybeCanAutomate: Schema.OptionFromOptionalKey(Schema.Unknown),
  }),
  Schema.encodeKeys({ maybeCanAutomate: "canAutomate" }),
);
const readPasskeyPreview = Schema.decodeUnknownOption(PasskeyPreviewSchema);
const readSshKeyPreview = Schema.decodeUnknownOption(SshKeyPreviewSchema);

const decodeSetupStepPreview = (raw: unknown): Option.Option<SetupStepPreview> =>
  Option.orElse(
    Option.map(readPasskeyPreview(raw), ({ step, maybeRpId }): SetupStepPreview => ({
      _tag: "OrganizationPasskey",
      step,
      maybeRpId: Option.filter(maybeRpId, Predicate.isString),
    })),
    () =>
      Option.map(readSshKeyPreview(raw), ({ step, maybeCanAutomate }): SetupStepPreview => ({
        _tag: "OrganizationSshKey",
        step,
        canAutomate: Option.contains(maybeCanAutomate, true),
      })),
  );

export const decodeSetupStepPreviews = (raw: ReadonlyArray<unknown>): ReadonlyArray<SetupStepPreview> => Arr.getSomes(raw.map(decodeSetupStepPreview));

export const isSignInStepKind = (kind: FlatSetupStepKind): boolean => kind === "sign-in-code" || kind === "sign-in-approve" || kind === "sign-in-direct";

export const isPasskeyStepKind = (kind: FlatSetupStepKind): boolean => kind === "passkey-provider" || kind === "passkey-register" || kind === "passkey-verify";

export const isPostSignInStepKind = (kind: FlatSetupStepKind): boolean => isPasskeyStepKind(kind) || kind === "ssh-key";

export const passkeySetupStepId = (passkey: PasskeySetup): string =>
  SetupCompletion.$match(passkey.completion, { CompleteStep: ({ step }) => step, MarkVerified: () => passkey.rpId });

/** Applies setup step IDs confirmed completed by the server locally, before the live query reflects them. */
export function applyCompletedSetupSteps<A extends Pick<FlatSetupAccountShape, "status" | "setup">>(account: A, completedStepIds: ReadonlySet<string>): A {
  if (completedStepIds.size === 0) return account;
  const hadUnknownStep = hasUnknownSetupStep({ status: account.status, setup: account.setup });
  const setup = account.setup.map((step) => {
    const id = step._tag === "OrganizationPasskey" ? passkeySetupStepId(step) : step.step;
    return completedStepIds.has(id) ? { ...step, verified: true } : step;
  });
  const allVerified = !hadUnknownStep && setup.every(({ verified }) => verified);
  const status: AccountStatus = account.status === "SetupIncomplete" && allVerified ? "Connected" : account.status;
  return { ...account, setup, status };
}

const isPasskeySetup = (step: AccountSetupStep): step is PasskeySetup => step._tag === "OrganizationPasskey";
const isSshKeySetup = (step: AccountSetupStep): step is SshKeySetup => step._tag === "OrganizationSshKey";

/** Matches a passkey flat step to its live `OrganizationPasskey` metadata on the account. */
export function findPasskeySetupForStep(setup: ReadonlyArray<AccountSetupStep>, step: FlatSetupStepDescriptor): Option.Option<PasskeySetup> {
  const passkeys = setup.filter(isPasskeySetup);
  return Option.firstSomeOf([
    Option.flatMap(step.maybeSetupStep, (stepName) => Arr.findFirst(passkeys, (candidate) => passkeySetupStepId(candidate) === stepName)),
    Option.flatMap(step.maybeRpId, (rpId) => Arr.findFirst(passkeys, (candidate) => candidate.rpId === rpId)),
    Arr.head(passkeys),
  ]);
}

/** Matches an SSH key flat step to its live `OrganizationSshKey` metadata on the account. */
export function findSshKeySetupForStep(setup: ReadonlyArray<AccountSetupStep>, step: FlatSetupStepDescriptor): Option.Option<SshKeySetup> {
  const sshKeys = setup.filter(isSshKeySetup);
  return Option.firstSomeOf([
    Option.flatMap(step.maybeSetupStep, (stepName) => Arr.findFirst(sshKeys, (candidate) => candidate.step === stepName)),
    Arr.findFirst(sshKeys, (candidate) => candidate.step === step.id),
    Arr.head(sshKeys),
  ]);
}

const trimNonEmpty = (maybeText: Option.Option<string>): Option.Option<string> =>
  pipe(
    maybeText,
    Option.map((value) => value.trim()),
    Option.filter((value) => value !== ""),
  );

/** Canonical display identifier for a connection: `canonicalId`, falling back to `accountName`, then `connectionId`. */
export function accountCanonicalLabel(account: {
  readonly connectionId: string;
  readonly maybeCanonicalId: Option.Option<string>;
  readonly maybeAccountName: Option.Option<string>;
}): string {
  return Option.getOrElse(Option.firstSomeOf([trimNonEmpty(account.maybeCanonicalId), trimNonEmpty(account.maybeAccountName)]), () => account.connectionId);
}

type ListedAccount = Pick<FlatSetupAccountShape, "connectionId" | "maybeCanonicalId" | "maybeAccountName">;
/** An account's ID without its name: `canonicalId`, falling back to `connectionId`. */
export const accountIdLabel = (account: ListedAccount): string => Option.getOrElse(trimNonEmpty(account.maybeCanonicalId), () => account.connectionId);
/** What the Connectors list calls an account: `accountName`, falling back to its ID. */
export const accountNameLabel = (account: ListedAccount): string => Option.getOrElse(trimNonEmpty(account.maybeAccountName), () => accountIdLabel(account));

const EMPTY_STEP_META = {
  maybeDescription: Option.none<string>(),
  maybeSetupStep: Option.none<string>(),
  maybeRpId: Option.none<string>(),
  maybeCanAutomate: Option.none<boolean>(),
} as const;

const plainStep = (
  fields: Pick<FlatSetupStepDescriptor, "id" | "kind" | "title" | "doneTitle">,
  meta: Pick<FlatSetupStepDescriptor, "maybeDescription" | "maybeSetupStep" | "maybeRpId" | "maybeCanAutomate"> = EMPTY_STEP_META,
): FlatSetupStepDescriptor => ({ ...meta, ...fields });

const CONNECTION_TYPE_STEP: FlatSetupStepDescriptor = plainStep({
  id: "connection-type",
  kind: "connection-type",
  title: "Choose connection type",
  doneTitle: "Connection type",
});

export interface FlatSetupOptionShape {
  readonly inputs: ReadonlyArray<unknown>;
  readonly steps: readonly [{ readonly kind: "device-code" | "oauth-pkce" | "done" }, ...ReadonlyArray<unknown>];
  readonly maybeSignInHost: Option.Option<string>;
  readonly maybeDeviceCodeHasUserCode: Option.Option<boolean>;
  readonly setupSteps: ReadonlyArray<SetupStepPreview>;
  readonly maybeFlatSteps: Option.Option<ReadonlyArray<FlatSetupStepDescriptor>>;
}

export interface FlatSetupAccountShape {
  readonly connectionId: string;
  readonly maybeMethod: Option.Option<string>;
  readonly maybeCanonicalId: Option.Option<string>;
  readonly maybeAccountName: Option.Option<string>;
  readonly status: AccountStatus;
  readonly setup: ReadonlyArray<AccountSetupStep>;
  readonly maybeFlatSteps: Option.Option<ReadonlyArray<FlatSetupStepDescriptor>>;
}

function passkeyFlatSteps(input: {
  readonly connectorName: string;
  readonly stepId: string;
  readonly maybeRpId: Option.Option<string>;
  readonly maybeInstructions: Option.Option<string>;
}): ReadonlyArray<FlatSetupStepDescriptor> {
  const { connectorName, stepId, maybeRpId, maybeInstructions } = input;
  const trimmedName = connectorName.trim();
  const target = trimmedName === "" ? "2FA settings" : `${trimmedName} 2FA settings`;
  const verifyDescription = trimmedName === "" ? "Confirm the passkey is registered." : `Confirm the passkey is registered on ${trimmedName}.`;
  return [
    plainStep(
      {
        id: `${stepId}:provider`,
        kind: "passkey-provider",
        title: "Enable Jive as passkey provider",
        doneTitle: "Jive passkey provider enabled",
      },
      { ...EMPTY_STEP_META, maybeSetupStep: Option.some(stepId), maybeRpId },
    ),
    plainStep(
      {
        id: `${stepId}:register`,
        kind: "passkey-register",
        title: `Add passkey in ${target}`,
        doneTitle: "Passkey added",
      },
      { ...EMPTY_STEP_META, maybeDescription: maybeInstructions, maybeSetupStep: Option.some(stepId), maybeRpId },
    ),
    plainStep(
      {
        id: `${stepId}:verify`,
        kind: "passkey-verify",
        title: "Verify passkey",
        doneTitle: "Passkey verified",
      },
      { ...EMPTY_STEP_META, maybeDescription: Option.some(verifyDescription), maybeSetupStep: Option.some(stepId), maybeRpId },
    ),
  ];
}

function sshKeyFlatStep(input: {
  readonly stepId: string;
  readonly canAutomate: boolean;
  readonly maybeInstructions: Option.Option<string>;
}): FlatSetupStepDescriptor {
  return plainStep(
    {
      id: input.stepId,
      kind: "ssh-key",
      title: input.canAutomate ? "Set up SSH keys (1-click)" : "Add SSH keys",
      doneTitle: "SSH keys verified",
    },
    {
      ...EMPTY_STEP_META,
      maybeDescription: input.maybeInstructions,
      maybeSetupStep: Option.some(input.stepId),
      maybeCanAutomate: Option.some(input.canAutomate),
    },
  );
}

/** Synthesizes fallback flat steps from `connectOptions` and `setup` when an older server omits `flatSteps`. */
export function synthesizeFlatSteps(input: {
  readonly connectorName: string;
  readonly selectsResources: boolean;
  readonly maybeOption: Option.Option<FlatSetupOptionShape>;
  readonly maybeAccount: Option.Option<FlatSetupAccountShape>;
}): ReadonlyArray<FlatSetupStepDescriptor> {
  const { connectorName, selectsResources, maybeOption, maybeAccount } = input;
  const steps: Array<FlatSetupStepDescriptor> = [CONNECTION_TYPE_STEP];
  if (selectsResources) {
    steps.push(plainStep({ id: "permissions", kind: "permissions", title: "Choose permissions", doneTitle: "Permissions" }));
  }
  if (Option.exists(maybeOption, ({ inputs }) => inputs.length > 0)) {
    steps.push(plainStep({ id: "inputs", kind: "inputs", title: "Configure connection", doneTitle: "Connection configured" }));
  }
  const target = Option.getOrElse(
    Option.flatMap(maybeOption, ({ maybeSignInHost }) => trimNonEmpty(maybeSignInHost)),
    () => connectorName,
  );
  const firstStepKind = Option.match(maybeOption, { onNone: () => "done" as const, onSome: (option) => option.steps[0].kind });
  if (firstStepKind === "device-code") {
    const hasUserCode = !Option.exists(maybeOption, ({ maybeDeviceCodeHasUserCode }) => Option.contains(maybeDeviceCodeHasUserCode, false));
    if (hasUserCode) {
      steps.push(plainStep({ id: "sign-in-code", kind: "sign-in-code", title: "Copy sign-in code", doneTitle: "Sign-in code copied" }));
      steps.push(plainStep({ id: "sign-in-approve", kind: "sign-in-approve", title: `Approve at ${target}`, doneTitle: `Signed in at ${target}` }));
    } else {
      steps.push(plainStep({ id: "sign-in-approve", kind: "sign-in-approve", title: `Sign in at ${target}`, doneTitle: `Signed in at ${target}` }));
    }
  } else if (firstStepKind === "oauth-pkce") {
    steps.push(plainStep({ id: "sign-in-approve", kind: "sign-in-approve", title: `Sign in at ${target}`, doneTitle: `Signed in at ${target}` }));
  } else {
    steps.push(plainStep({ id: "sign-in-direct", kind: "sign-in-direct", title: `Sign in to ${target}`, doneTitle: `Signed in to ${target}` }));
  }

  if (Option.isSome(maybeAccount)) {
    for (const setupStep of maybeAccount.value.setup) {
      if (setupStep._tag === "OrganizationPasskey") {
        steps.push(
          ...passkeyFlatSteps({
            connectorName,
            stepId: passkeySetupStepId(setupStep),
            maybeRpId: Option.some(setupStep.rpId),
            maybeInstructions: trimNonEmpty(Option.some(setupStep.instructions)),
          }),
        );
      } else {
        steps.push(
          sshKeyFlatStep({
            stepId: setupStep.step,
            canAutomate: setupStep.canAutomate,
            maybeInstructions: trimNonEmpty(Option.some(setupStep.instructions)),
          }),
        );
      }
    }
  } else if (Option.isSome(maybeOption)) {
    for (const preview of maybeOption.value.setupSteps) {
      if (preview._tag === "OrganizationPasskey") {
        steps.push(
          ...passkeyFlatSteps({
            connectorName,
            stepId: preview.step,
            maybeRpId: preview.maybeRpId,
            maybeInstructions: Option.none(),
          }),
        );
      } else {
        steps.push(sshKeyFlatStep({ stepId: preview.step, canAutomate: preview.canAutomate, maybeInstructions: Option.none() }));
      }
    }
  }

  return steps;
}

/**
 * Resolves the flat step sequence for a connector connection, preferring server-supplied `flatSteps`, guaranteeing
 * Step 1 is always `connection-type`, and omitting `permissions` / `inputs` when the connector declares none.
 */
export function resolveFlatSteps(input: {
  readonly connectorName: string;
  readonly selectsResources: boolean;
  readonly maybeOption: Option.Option<FlatSetupOptionShape>;
  readonly maybeAccount: Option.Option<FlatSetupAccountShape>;
}): ReadonlyArray<FlatSetupStepDescriptor> {
  const maybeServerSteps = Option.firstSomeOf([
    Option.flatMap(input.maybeAccount, ({ maybeFlatSteps }) => maybeFlatSteps),
    Option.flatMap(input.maybeOption, ({ maybeFlatSteps }) => maybeFlatSteps),
  ]);
  const raw = Option.getOrElse(maybeServerSteps, () => synthesizeFlatSteps(input));
  const withFirst = Option.exists(Arr.head(raw), ({ kind }) => kind === "connection-type") ? raw : [CONNECTION_TYPE_STEP, ...raw];
  const hasInputs = Option.exists(input.maybeOption, ({ inputs }) => inputs.length > 0);
  return withFirst.filter((step) => {
    if (step.kind === "permissions" && !input.selectsResources) return false;
    if (step.kind === "inputs" && !hasInputs) return false;
    return true;
  });
}

export interface AccountSetupSummary {
  readonly steps: ReadonlyArray<FlatSetupStepDescriptor>;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly isIncomplete: boolean;
  readonly hasUnknownStep: boolean;
  readonly remainingSteps: ReadonlyArray<FlatSetupStepDescriptor>;
  readonly progressLabel: string;
}

/** Read-only setup progress summary for the View screen (`<Connector> / <canonicalId>`). */
export function accountSetupSummary(input: {
  readonly connectorName: string;
  readonly selectsResources: boolean;
  readonly maybeOption: Option.Option<FlatSetupOptionShape>;
  readonly account: FlatSetupAccountShape;
}): AccountSetupSummary {
  const { account } = input;
  const steps = resolveFlatSteps({
    connectorName: input.connectorName,
    selectsResources: input.selectsResources,
    maybeOption: input.maybeOption,
    maybeAccount: Option.some(account),
  });
  const hasUnknownStep = hasUnknownSetupStep({ status: account.status, setup: account.setup });
  const isStepDoneOnView = (step: FlatSetupStepDescriptor): boolean => {
    if (step.kind === "connection-type" || step.kind === "permissions" || step.kind === "inputs") return true;
    if (isSignInStepKind(step.kind)) return account.status !== "SignInExpired";
    if (isPasskeyStepKind(step.kind)) {
      return Option.exists(findPasskeySetupForStep(account.setup, step), ({ verified }) => verified);
    }
    return Option.exists(findSshKeySetupForStep(account.setup, step), ({ verified }) => verified);
  };
  const completedCount = steps.filter(isStepDoneOnView).length;
  const totalCount = steps.length;
  const remainingSteps = steps.filter((step) => !isStepDoneOnView(step));
  const isIncomplete = account.status === "SetupIncomplete" || hasUnknownStep;
  const progressLabel = hasUnknownStep ? "Setup incomplete" : `Setup incomplete (${completedCount} of ${totalCount})`;
  return { steps, completedCount, totalCount, isIncomplete, hasUnknownStep, remainingSteps, progressLabel };
}

export type FlatStepVisualState = "done" | "current" | "todo";

export interface FlatStepperEntry {
  readonly step: FlatSetupStepDescriptor;
  readonly index: number;
  readonly state: FlatStepVisualState;
  readonly isDone: boolean;
}

export interface FlatStepperState {
  readonly entries: ReadonlyArray<FlatStepperEntry>;
  readonly maybeActiveStep: Option.Option<FlatSetupStepDescriptor>;
  readonly currentStepNumber: number;
  readonly totalSteps: number;
  readonly allDone: boolean;
}

/** Pure state machine driving the unified flat stepper progression in both `New` and `Edit` / `Finish setup`. */
export function computeFlatStepperState(input: {
  readonly steps: ReadonlyArray<FlatSetupStepDescriptor>;
  readonly connectionTypeLocked: boolean;
  readonly connectionTypeConfirmed: boolean;
  readonly permissionsConfirmed: boolean;
  readonly inputsConfirmed: boolean;
  readonly signInCodeCopied: boolean;
  readonly signedIn: boolean;
  readonly maybeActiveAccount: Option.Option<Pick<FlatSetupAccountShape, "setup">>;
  readonly passkeyProviderReady: boolean;
  readonly openedRegisterStepIds: ReadonlySet<string>;
  readonly locallyCompletedStepIds: ReadonlySet<string>;
  readonly maybeEditedStepId: Option.Option<string>;
}): FlatStepperState {
  const setup = Option.match(input.maybeActiveAccount, { onNone: () => [], onSome: (account) => account.setup });
  const isStepDone = (step: FlatSetupStepDescriptor): boolean => {
    switch (step.kind) {
      case "connection-type":
        return input.connectionTypeLocked || input.connectionTypeConfirmed;
      case "permissions":
        return input.permissionsConfirmed;
      case "inputs":
        return input.inputsConfirmed;
      case "sign-in-code":
        return input.signedIn || input.signInCodeCopied;
      case "sign-in-approve":
      case "sign-in-direct":
        return input.signedIn;
      case "passkey-provider": {
        if (!input.signedIn) return false;
        const maybePasskey = findPasskeySetupForStep(setup, step);
        if (Option.exists(maybePasskey, (passkey) => passkey.verified || input.locallyCompletedStepIds.has(passkeySetupStepId(passkey)))) return true;
        return input.passkeyProviderReady;
      }
      case "passkey-register": {
        if (!input.signedIn) return false;
        const maybePasskey = findPasskeySetupForStep(setup, step);
        if (Option.exists(maybePasskey, (passkey) => passkey.verified || input.locallyCompletedStepIds.has(passkeySetupStepId(passkey)))) return true;
        return input.openedRegisterStepIds.has(step.id);
      }
      case "passkey-verify": {
        if (!input.signedIn) return false;
        const maybePasskey = findPasskeySetupForStep(setup, step);
        return Option.exists(maybePasskey, (passkey) => passkey.verified || input.locallyCompletedStepIds.has(passkeySetupStepId(passkey)));
      }
      case "ssh-key": {
        if (!input.signedIn) return false;
        const maybeSshKey = findSshKeySetupForStep(setup, step);
        return Option.exists(maybeSshKey, (sshKey) => sshKey.verified || input.locallyCompletedStepIds.has(sshKey.step));
      }
    }
  };

  const maybeEdited = Option.flatMap(input.maybeEditedStepId, (id) => Arr.findFirst(input.steps, (step) => step.id === id));
  const maybeFirstOpen = Arr.findFirst(input.steps, (step) => !isStepDone(step));
  const maybeActiveStep = Option.orElse(maybeEdited, () => maybeFirstOpen);
  const maybeActiveIndex = Option.flatMap(maybeActiveStep, (active) => {
    const index = input.steps.findIndex((step) => step.id === active.id);
    return index >= 0 ? Option.some(index) : Option.none();
  });

  const entries: ReadonlyArray<FlatStepperEntry> = input.steps.map((step, index) => {
    const isDone = isStepDone(step);
    const state: FlatStepVisualState = Option.exists(maybeActiveStep, (active) => active.id === step.id) ? "current" : isDone ? "done" : "todo";
    return { step, index, state, isDone };
  });

  return {
    entries,
    maybeActiveStep,
    currentStepNumber: Option.match(maybeActiveIndex, { onNone: () => input.steps.length, onSome: (index) => index + 1 }),
    totalSteps: input.steps.length,
    allDone: Option.isNone(maybeFirstOpen) && Option.isNone(maybeEdited),
  };
}
