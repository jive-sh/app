import { Array as Arr, Option } from "effect";
import { useEffect, useEffectEvent, useState } from "react";
import { Linking } from "react-native";
import { hasUnknownSetupStep } from "../accountSetup";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import {
  accountCanonicalLabel,
  computeFlatStepperState,
  findPasskeySetupForStep,
  findSshKeySetupForStep,
  isPasskeyStepKind,
  isPostSignInStepKind,
  passkeySetupStepId,
  resolveFlatSteps,
  type FlatSetupStepDescriptor,
  type FlatStepVisualState,
} from "../connectorFlatSetup";
import {
  capabilitiesForPermission,
  defaultCheckedResourceKeys,
  enabledResources,
  getDroppedResourcesText,
  getRequestedResources,
  hasNeededBy,
  providerResourceGroups,
  resourceKey,
  resourceNeededBy,
  type ConnectorResourcePermission,
} from "../connectorResources";
import {
  accountSignIn,
  connectorApprovalUrl,
  getConnectorInputs,
  getRefusalText,
  readSignInReply,
  type ConnectorSignInReply,
  type SignInOption,
  type WaitingForConnector,
} from "../connectorSignIn";
import { inAppBrowser } from "../inAppBrowser";
import { hasData } from "../liveQueries";
import { connectorSignIn, useConnectorRequestWarning, type Connector, type ConnectorAccount, type ConnectorGroups } from "../organizationConnectorsData";
import { onForeground } from "../foreground";
import { formatFailure, Problem, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, ErrorText, SmallButton, Text, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { MONO_FAMILY, OUTLINE, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG } from "../theme/shape";
import { Checkbox, Spinner, XStack, YStack } from "../theme/tamagui";
import { createTimer } from "../timer";
import { AccountStatusPill } from "./AccountStatusPill";
import { ConnectorInputs, instructionLines } from "./ConnectorConnection";
import { PasskeyProviderStep, PasskeyRegisterStep, PasskeyVerifyStep, usePasskeyProviderGate } from "./ConnectorPasskeySetup";
import { FlatSshKeyStep } from "./ConnectorSshKeySetup";

type SignInFlowState =
  | { readonly status: "idle" }
  | { readonly status: "starting"; readonly option: SignInOption }
  | { readonly status: "waiting"; readonly option: SignInOption; readonly request: WaitingForConnector; readonly copied: boolean };

function PermissionWarning({ warning, maybeDropped }: { readonly warning: string; readonly maybeDropped: Option.Option<string> }) {
  const split = warning.replace(/([;.!?])\s+/g, "$1\n").split("\n");
  const lines = split.map((line) => line.trim()).filter((line) => line !== "");
  const items = [...lines, ...Option.toArray(maybeDropped)];
  if (items.length === 1) {
    return (
      <>
        {items.map((line, index) => (
          <Text key={index} fontSize={13}>
            {line}
          </Text>
        ))}
      </>
    );
  }
  return (
    <>
      {items.map((line, index) => (
        <XStack key={index} gap="2">
          <Text fontSize={13} aria-hidden>
            •
          </Text>
          <Text fontSize={13} flex={1}>
            {line}
          </Text>
        </XStack>
      ))}
    </>
  );
}

const CHECKBOX_SIZE = 18;

/** Provider-owned permission card: monospace permission names + bulleted capabilities + `Needed by` (`Workflows` & `Repositories`). */
function PermissionResourceCard({
  resource,
  checked,
  disabled,
  maybeBadge,
  onToggle,
}: {
  readonly resource: ConnectorResourcePermission;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly maybeBadge: Option.Option<string>;
  readonly onToggle: () => void;
}) {
  const needed = resourceNeededBy(resource);
  const hasAnyCapabilities = resource.permissions.some((permission) => capabilitiesForPermission(resource, permission).length > 0);
  const trimmedDescription = resource.description.trim();
  const showFallbackDescription = !hasAnyCapabilities && trimmedDescription !== "" && trimmedDescription !== resource.label.trim();

  return (
    <Checkbox
      size={false}
      aria-label={resource.label}
      disabled={disabled}
      aria-disabled={disabled}
      checked={checked}
      onCheckedChange={onToggle}
      cursor={disabled ? "default" : "pointer"}
      bg="transparent"
      w="100%"
      maxW="100%"
      {...OUTLINE}
      rounded={RADIUS_CONTROL}
      borderColor={checked ? "primary-background" : "border-color"}
      p="3"
      flexDirection="row"
      items="flex-start"
      justify="flex-start"
      gap="2-5"
    >
      <XStack
        w={CHECKBOX_SIZE}
        h={CHECKBOX_SIZE}
        shrink={0}
        rounded={RADIUS_SMALL}
        borderWidth={2}
        borderColor={checked ? "primary-background" : "border-color"}
        bg={checked ? "primary-background" : "transparent"}
        items="center"
        justify="center"
        opacity={disabled ? 0.55 : 1}
        mt="0-5"
      >
        {checked && (
          <Text color="primary-color" fontSize={12} fontWeight={WEIGHT_STRONG}>
            ✓
          </Text>
        )}
      </XStack>
      <YStack flex={1} minW={0} gap="2">
        <XStack items="center" justify="space-between" gap="2">
          <Text fontSize={14} fontWeight={WEIGHT_STRONG} flex={1} minW={0} text="left">
            {resource.label}
          </Text>
          {drawSome(maybeBadge, (badge) => (
            <Dim fontSize={12} shrink={0}>
              {badge}
            </Dim>
          ))}
        </XStack>

        {resource.permissions.map((permission) => {
          const capabilities = capabilitiesForPermission(resource, permission);
          return (
            <YStack key={permission} gap="0-5">
              <Text fontFamily={MONO_FAMILY} fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                {permission}
              </Text>
              {capabilities.map((capability, index) => (
                <XStack key={index} gap="1-5" items="flex-start" pl="1">
                  <Dim fontSize={12} aria-hidden>
                    •
                  </Dim>
                  <Dim fontSize={12} flex={1} text="left">
                    {capability}
                  </Dim>
                </XStack>
              ))}
            </YStack>
          );
        })}

        {showFallbackDescription && (
          <Dim fontSize={12} text="left">
            {trimmedDescription}
          </Dim>
        )}

        {hasNeededBy(needed) && (
          <YStack pt="2" borderTopWidth={1} borderColor="line-color" gap="1-5">
            <Text fontSize={11} fontWeight={WEIGHT_STRONG} color="muted-color" text="left">
              Needed by
            </Text>
            {needed.workflows.length > 0 && (
              <YStack gap="0-5">
                <Text fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                  Workflows
                </Text>
                {needed.workflows.map((workflow, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {workflow}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
            {needed.repositories.length > 0 && (
              <YStack gap="0-5">
                <Text fontSize={12} fontWeight={WEIGHT_STRONG} text="left">
                  Repositories
                </Text>
                {needed.repositories.map((repository, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {repository}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
            {needed.legacy.length > 0 && (
              <YStack gap="0-5">
                {needed.legacy.map((item, index) => (
                  <XStack key={index} gap="1-5" items="flex-start" pl="1">
                    <Dim fontSize={12} aria-hidden>
                      •
                    </Dim>
                    <Text fontSize={12} flex={1} text="left">
                      {item}
                    </Text>
                  </XStack>
                ))}
              </YStack>
            )}
          </YStack>
        )}
      </YStack>
    </Checkbox>
  );
}

const BADGE_SIZE = 22;

function StepBadge({ number, state }: { readonly number: number; readonly state: FlatStepVisualState }) {
  if (state === "done") {
    return (
      <XStack
        aria-hidden
        w={BADGE_SIZE}
        h={BADGE_SIZE}
        rounded={BADGE_SIZE / 2}
        shrink={0}
        items="center"
        justify="center"
        borderWidth={1}
        borderColor="trusted-color"
        bg="trusted-color"
      >
        <Text color="background" fontSize={12} fontWeight={WEIGHT_STRONG}>
          ✓
        </Text>
      </XStack>
    );
  }
  if (state === "current") {
    return (
      <XStack aria-hidden w={BADGE_SIZE} h={BADGE_SIZE} rounded={BADGE_SIZE / 2} shrink={0} items="center" justify="center" bg="primary-background">
        <Text color="primary-color" fontSize={12} fontWeight={WEIGHT_STRONG}>
          {String(number)}
        </Text>
      </XStack>
    );
  }
  return (
    <XStack
      aria-hidden
      w={BADGE_SIZE}
      h={BADGE_SIZE}
      rounded={BADGE_SIZE / 2}
      shrink={0}
      items="center"
      justify="center"
      borderWidth={1}
      borderColor="border-color"
    >
      <Dim fontSize={12} fontWeight={WEIGHT_STRONG}>
        {String(number)}
      </Dim>
    </XStack>
  );
}

/** Compact summary of checked resource permissions for the completed `Permissions` flat step. */
function formatSelectedPermissionsSummary(resourcePermissions: ReadonlyArray<ConnectorResourcePermission>, checked: ReadonlySet<string>): string {
  const chosen = resourcePermissions.filter((resource) => checked.has(resourceKey(resource)));
  if (chosen.length === 0) return "None";
  return chosen.map((resource) => (resource.permissions.length > 0 ? `${resource.label} (${resource.permissions.join(", ")})` : resource.label)).join(" · ");
}

export interface ConnectorFlatSetupProps {
  readonly organization: Organization;
  readonly catalog: ConnectorGroups;
  readonly connector: Connector;
  readonly maybeAccount: Option.Option<ConnectorAccount>;
  readonly onStepCompleted: (connectionId: string, setupStepId: string) => void;
  readonly onDone: (connectionId: string) => void;
  readonly onFinishLater: (connectionId: string) => void;
  readonly onCancel: () => void;
}

/**
 * Unified T3-Code-style flat progressive stepper for both `<Connector> / New` and `<Connector> / <canonicalId> / Edit`.
 * Renders Step 1 (`Connection type`) through permissions, inputs, sign-in, passkey, and SSH key steps in one flat `Step X of N` list.
 */
export function ConnectorFlatSetup({
  organization,
  catalog,
  connector,
  maybeAccount,
  onStepCompleted,
  onDone,
  onFinishLater,
  onCancel,
}: ConnectorFlatSetupProps) {
  const resourcePermissions = connector.resourcePermissions;
  const selectsResources = resourcePermissions.length > 0;
  const options = connector.connectOptions;
  const mode: "new" | "edit" = Option.isSome(maybeAccount) ? "edit" : "new";
  const isResumingIncomplete = Option.exists(maybeAccount, ({ status }) => status === "SetupIncomplete");
  const isExpired = Option.exists(maybeAccount, ({ status }) => status === "SignInExpired");

  const maybeKnown = Option.flatMap(maybeAccount, (account) => accountSignIn(options, account.maybeMethod));
  const connectionTypeLocked = options.length <= 1 || Option.isSome(maybeKnown);

  const enabled = enabledResources({
    resourcePermissions,
    enabled: Option.match(maybeAccount, { onNone: () => [], onSome: (account) => account.enabled }),
  });
  const declaredKeys = new Set(resourcePermissions.map(resourceKey));
  const enabledKeys = new Set(enabled.map(resourceKey).filter((key) => declaredKeys.has(key)));

  const [checked, setChecked] = useState<ReadonlySet<string>>(() =>
    Option.isNone(maybeAccount) ? defaultCheckedResourceKeys(resourcePermissions) : new Set(enabledKeys),
  );
  const [maybeChoice, setChoice] = useState(Option.none<string>());
  const [inputValues, setInputValues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [connectionTypeConfirmed, setConnectionTypeConfirmed] = useState(() => connectionTypeLocked || isResumingIncomplete);
  const [permissionsConfirmed, setPermissionsConfirmed] = useState(() => !selectsResources || isResumingIncomplete);
  const [inputsConfirmed, setInputsConfirmed] = useState(() => isResumingIncomplete);
  const [signInCodeCopied, setSignInCodeCopied] = useState(false);
  const [signedIn, setSignedIn] = useState(() => isResumingIncomplete);
  const [maybeCreatedConnectionId, setCreatedConnectionId] = useState(Option.none<string>());
  const [openedRegisterStepIds, setOpenedRegisterStepIds] = useState<ReadonlySet<string>>(() => new Set());
  const [locallyCompletedStepIds, setLocallyCompletedStepIds] = useState<ReadonlySet<string>>(() => new Set());
  const [maybeEditedStepId, setEditedStepId] = useState(Option.none<string>());
  const [signInState, setSignInState] = useState<SignInFlowState>({ status: "idle" });
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const [maybeSignInProblem, setSignInProblem] = useState(Option.none<string>());

  const maybeSignIn = Option.firstSomeOf([maybeKnown, Arr.findFirst(options, ({ id }) => Option.contains(maybeChoice, id)), Arr.head(options)]);

  const maybeActiveAccount = Option.firstSomeOf([
    Option.flatMap(maybeCreatedConnectionId, (createdId) => Arr.findFirst(connector.connections, ({ connectionId }) => connectionId === createdId)),
    maybeAccount,
  ]);
  const maybeActiveConnectionId = Option.orElse(maybeCreatedConnectionId, () => Option.map(maybeAccount, ({ connectionId }) => connectionId));

  const steps = resolveFlatSteps({
    connectorName: connector.name,
    selectsResources,
    maybeOption: maybeSignIn,
    maybeAccount: maybeActiveAccount,
  });

  const replacing = Option.isSome(maybeAccount);
  const permissionsChanged = replacing && (checked.size !== enabledKeys.size || [...checked].some((key) => !enabledKeys.has(key)));
  const inputsChanged = [...inputValues.values()].some((value) => value !== "");
  const isSigningIn = signInState.status !== "idle";
  useHoldRestart("form", isSigningIn || (replacing ? permissionsChanged : checked.size > 0) || inputsChanged || Option.isSome(maybeChoice));

  const hasPasskeyStep = steps.some((step) => isPasskeyStepKind(step.kind));
  const hasPendingPasskeyStep =
    signedIn &&
    hasPasskeyStep &&
    steps.some((step) => {
      if (!isPasskeyStepKind(step.kind)) return false;
      const maybePasskey = Option.flatMap(maybeActiveAccount, (account) => findPasskeySetupForStep(account.setup, step));
      return !Option.exists(maybePasskey, (passkey) => passkey.verified || locallyCompletedStepIds.has(passkeySetupStepId(passkey)));
    });
  const passkeyGate = usePasskeyProviderGate({ enabled: hasPendingPasskeyStep });

  const stepper = computeFlatStepperState({
    steps,
    connectionTypeLocked,
    connectionTypeConfirmed,
    permissionsConfirmed,
    inputsConfirmed,
    signInCodeCopied,
    signedIn,
    maybeActiveAccount,
    passkeyProviderReady: passkeyGate.ready,
    openedRegisterStepIds,
    locallyCompletedStepIds,
    maybeEditedStepId,
  });

  const permissionsStepActive = Option.exists(stepper.maybeActiveStep, ({ kind }) => kind === "permissions");
  const maybeRequested = getRequestedResources({ resourcePermissions, checked });
  const showWarning = !replacing || permissionsChanged || inputsChanged || Option.isSome(maybeChoice) || isExpired;
  const warning = useConnectorRequestWarning({
    organization,
    mount: connector.mount,
    maybeMethod: Option.flatMap(maybeSignIn, ({ maybeMethod }) => maybeMethod),
    maybeRequested: Option.filter(
      maybeRequested,
      () => catalog.canConnect && selectsResources && Option.isSome(maybeSignIn) && (!signedIn || permissionsStepActive),
    ),
  });

  const hasUnknownStep = Option.exists(maybeActiveAccount, ({ status, setup }) => hasUnknownSetupStep({ status, setup }));

  const completeAll = useEffectEvent((connectionId: string) => {
    onDone(connectionId);
  });

  useEffect(() => {
    if (signedIn && stepper.allDone && !hasUnknownStep && Option.isSome(maybeActiveConnectionId)) {
      completeAll(maybeActiveConnectionId.value);
    }
  }, [signedIn, stepper.allDone, hasUnknownStep, maybeActiveConnectionId]);

  const finishIfAllPostSignInDone = (connectionId: string, completedOverride: ReadonlySet<string>) => {
    const maybeFoundAccount = Option.orElse(
      Arr.findFirst(connector.connections, (candidate) => candidate.connectionId === connectionId),
      () => maybeAccount,
    );
    const resolved = resolveFlatSteps({
      connectorName: connector.name,
      selectsResources,
      maybeOption: maybeSignIn,
      maybeAccount: maybeFoundAccount,
    });
    const postSignInSteps = resolved.filter((step) => isPostSignInStepKind(step.kind));
    if (postSignInSteps.length === 0) {
      onDone(connectionId);
      return;
    }
    const setup = Option.match(maybeFoundAccount, { onNone: () => [], onSome: (account) => account.setup });
    const allVerified =
      setup.length > 0 &&
      postSignInSteps.every((step) => {
        if (isPasskeyStepKind(step.kind)) {
          return Option.exists(findPasskeySetupForStep(setup, step), (passkey) => passkey.verified || completedOverride.has(passkeySetupStepId(passkey)));
        }
        return Option.exists(findSshKeySetupForStep(setup, step), (sshKey) => sshKey.verified || completedOverride.has(sshKey.step));
      });
    if (allVerified) onDone(connectionId);
  };

  const failSignIn = (message: string) => {
    setSignInProblem(Option.some(message));
    setSignInState({ status: "idle" });
  };

  const applySignInReply = (option: SignInOption, reply: ConnectorSignInReply) => {
    switch (reply.status) {
      case "waiting":
        if (reply.step.kind !== option.steps[0].kind) {
          throw new Problem({
            why: "This connector returned an unsupported sign-in step.",
            recoveryAction: "Update the app or connector and try again.",
          });
        }
        connectorApprovalUrl(reply.step);
        if (reply.step.kind === "device-code" && reply.step.userCode === "") {
          setSignInCodeCopied(true);
        }
        setSignInState({ status: "waiting", option, request: reply, copied: false });
        break;
      case "completed":
        setSignInState({ status: "idle" });
        setSignInProblem(Option.none());
        setSignedIn(true);
        setCreatedConnectionId(Option.some(reply.step.connectionId));
        setEditedStepId(Option.none());
        finishIfAllPostSignInDone(reply.step.connectionId, locallyCompletedStepIds);
        break;
      case "refused":
        failSignIn(getRefusalText(reply.reason, connector.name));
        break;
    }
  };

  const applyPoll = useEffectEvent((option: SignInOption, answer: unknown) => {
    try {
      applySignInReply(option, readSignInReply(answer));
    } catch (cause) {
      failSignIn(formatFailure(cause, `Couldn’t complete ${connector.name} sign-in.`));
    }
  });
  const expireSignIn = useEffectEvent(() => failSignIn(getRefusalText("expired", connector.name)));

  useEffect(() => {
    if (signInState.status !== "waiting") return () => {};
    const { option, request } = signInState;
    const driver = connectorSignIn({ organization, mount: connector.mount, maybeMethod: option.maybeMethod });
    let active = true;
    let polling = false;
    const next = createTimer();
    const end = () => {
      active = false;
      next.stop();
      expireSignIn();
    };
    const check = async () => {
      if (!active || polling) return;
      next.stop();
      if (Date.now() >= request.step.expiresAt) return end();
      polling = true;
      try {
        const answer = await driver.poll(request);
        if (active) applyPoll(option, answer);
      } catch {
        if (active) wait();
      } finally {
        polling = false;
      }
    };
    const wait = () => next.start(check, Math.max(0, Math.min(request.step.pollAfterMs, request.step.expiresAt - Date.now())));
    wait();
    const deadline = setTimeout(end, Math.max(0, request.step.expiresAt - Date.now()));
    const stopForeground = onForeground(() => {
      check();
    });
    return () => {
      active = false;
      next.stop();
      clearTimeout(deadline);
      stopForeground();
    };
  }, [signInState, organization, connector.mount]);

  const startSignIn = async (option: SignInOption) => {
    const requested = selectsResources ? Option.getOrElse(maybeRequested, () => []) : [];
    if (selectsResources && requested.length === 0) return;
    const maybeInputs = getConnectorInputs(option.inputs, inputValues);
    if (Option.isNone(maybeInputs)) {
      setProblem(
        Option.some(
          userError(`Couldn’t start ${connector.name} sign-in.`, "One or more required fields are missing.", "Fill in every required field and try again."),
        ),
      );
      return;
    }
    setProblem(Option.none());
    setSignInProblem(Option.none());
    setSignInCodeCopied(false);
    setSignedIn(false);
    setSignInState({ status: "starting", option });
    const driver = connectorSignIn({ organization, mount: connector.mount, maybeMethod: option.maybeMethod });
    try {
      applySignInReply(option, readSignInReply(await driver.start({ inputs: maybeInputs.value, requested })));
    } catch (cause) {
      failSignIn(formatFailure(cause, `Couldn’t start ${connector.name} sign-in.`));
    }
  };

  const toggleResource = (key: string) =>
    setChecked((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const updateInput = (name: string, value: string) => {
    setInputValues((before) => new Map(before).set(name, value));
    setProblem(Option.none());
  };

  const hasInputsStep = steps.some((step) => step.kind === "inputs");

  const confirmConnectionType = () => {
    setConnectionTypeConfirmed(true);
    setEditedStepId(Option.none());
    setProblem(Option.none());
  };

  const confirmPermissions = () => {
    if (Option.isNone(maybeSignIn)) return;
    setPermissionsConfirmed(true);
    setEditedStepId(Option.none());
    if (!hasInputsStep) {
      startSignIn(maybeSignIn.value);
    }
  };

  const confirmInputs = () => {
    if (Option.isNone(maybeSignIn)) return;
    const maybeInputs = getConnectorInputs(maybeSignIn.value.inputs, inputValues);
    if (Option.isNone(maybeInputs)) {
      setProblem(
        Option.some(
          userError(`Couldn’t start ${connector.name} sign-in.`, "One or more required fields are missing.", "Fill in every required field and try again."),
        ),
      );
      return;
    }
    setProblem(Option.none());
    setInputsConfirmed(true);
    setEditedStepId(Option.none());
    startSignIn(maybeSignIn.value);
  };

  const cancelSignIn = () => {
    setSignInState({ status: "idle" });
    setSignInProblem(Option.none());
    setSignInCodeCopied(false);
    if (selectsResources) setPermissionsConfirmed(false);
    if (hasInputsStep) setInputsConfirmed(false);
  };

  const leavePostSignIn = () => {
    if (mode === "new" && Option.isSome(maybeCreatedConnectionId)) {
      onFinishLater(maybeCreatedConnectionId.value);
      return;
    }
    onCancel();
  };

  const markSetupStepCompleted = (setupStepId: string) => {
    const next = new Set(locallyCompletedStepIds);
    next.add(setupStepId);
    setLocallyCompletedStepIds(next);
    setEditedStepId(Option.none());
    if (Option.isSome(maybeActiveConnectionId)) {
      onStepCompleted(maybeActiveConnectionId.value, setupStepId);
      finishIfAllPostSignInDone(maybeActiveConnectionId.value, next);
    }
  };

  const canEditCompletedStep = (step: FlatSetupStepDescriptor): boolean => {
    switch (step.kind) {
      case "connection-type":
        return !connectionTypeLocked && !signedIn;
      case "permissions":
        return selectsResources;
      case "inputs":
        return hasInputsStep && Option.isSome(maybeSignIn);
      case "sign-in-code":
        return signInState.status === "waiting" && signInState.request.step.kind === "device-code" && signInState.request.step.userCode !== "";
      case "passkey-register": {
        const maybePasskey = Option.flatMap(maybeActiveAccount, (account) => findPasskeySetupForStep(account.setup, step));
        return !Option.exists(maybePasskey, (passkey) => passkey.verified || locallyCompletedStepIds.has(passkeySetupStepId(passkey)));
      }
      case "sign-in-approve":
      case "sign-in-direct":
      case "passkey-provider":
      case "passkey-verify":
      case "ssh-key":
        return false;
    }
  };

  const completedSummary = (step: FlatSetupStepDescriptor): { readonly text: string; readonly mono: boolean } => {
    switch (step.kind) {
      case "connection-type":
        return { text: Option.match(maybeSignIn, { onNone: () => "Unavailable", onSome: ({ label }) => label }), mono: false };
      case "permissions":
        return { text: formatSelectedPermissionsSummary(resourcePermissions, checked), mono: false };
      case "inputs":
        return { text: "Configured", mono: false };
      case "sign-in-code":
        return {
          text:
            signInState.status === "waiting" && signInState.request.step.kind === "device-code" && signInState.request.step.userCode !== ""
              ? `${signInState.request.step.userCode} · Copied`
              : "Code copied",
          mono: false,
        };
      case "sign-in-approve":
      case "sign-in-direct":
        return Option.match(maybeActiveAccount, {
          onNone: () => ({ text: "Signed in", mono: false }),
          onSome: (account) => ({ text: accountCanonicalLabel(account), mono: true }),
        });
      case "passkey-provider":
        return { text: passkeyGate.ready ? passkeyGate.summary : "Verified on this device", mono: false };
      case "passkey-register":
        return { text: "Security key settings opened", mono: false };
      case "passkey-verify":
        return { text: "Passkey verified", mono: false };
      case "ssh-key":
        return { text: "SSH keys verified", mono: false };
    }
  };

  const permissionsContinueDisabled = Option.isNone(maybeSignIn) || Option.isNone(maybeRequested) || !hasData(warning);
  const postSignInCancelLabel = mode === "new" ? "Finish later" : "Back to view";
  const formCancelLabel = "Cancel";
  const providerGroups = providerResourceGroups(resourcePermissions);

  const renderActiveStepBody = (step: FlatSetupStepDescriptor) => {
    switch (step.kind) {
      case "connection-type": {
        if (Option.isNone(maybeSignIn)) {
          return (
            <YStack gap="2">
              <Dim>Sign-in unavailable</Dim>
              <Actions>
                <SmallButton emphasis="secondary" onPress={onCancel}>
                  {formCancelLabel}
                </SmallButton>
              </Actions>
            </YStack>
          );
        }
        const selected = maybeSignIn.value;
        return (
          <YStack gap="2-5">
            <YStack role="radiogroup" aria-label="Connection type" gap="2">
              {options.map((option) => {
                const isSelected = option.id === selected.id;
                const maybeCanonicalHint = Option.filter(
                  option.maybeCanonicalType,
                  (canonicalType) => canonicalType.trim() !== "" && !option.description.includes(canonicalType),
                );
                return (
                  <XStack
                    key={option.id}
                    role="radio"
                    tabIndex={0}
                    aria-label={option.label}
                    aria-checked={isSelected}
                    onPress={() => {
                      if (option.id === selected.id) return;
                      setChoice(Option.some(option.id));
                      setInputValues(new Map());
                      setProblem(Option.none());
                      setSignInProblem(Option.none());
                    }}
                    cursor="pointer"
                    {...OUTLINE}
                    rounded={RADIUS_CONTROL}
                    borderColor={isSelected ? "primary-background" : "border-color"}
                    p="3"
                    gap="2-5"
                    items="flex-start"
                  >
                    <XStack
                      aria-hidden
                      w={16}
                      h={16}
                      rounded={8}
                      borderWidth={2}
                      borderColor={isSelected ? "primary-background" : "border-color"}
                      items="center"
                      justify="center"
                      shrink={0}
                      mt="0-5"
                    >
                      {isSelected && <XStack w={8} h={8} rounded={4} bg="primary-background" />}
                    </XStack>
                    <YStack flex={1} minW={0} gap="0-5">
                      <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                        {option.label}
                      </Text>
                      {option.description !== "" && <Dim fontSize={12}>{option.description}</Dim>}
                      {drawSome(maybeCanonicalHint, (hint) => (
                        <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color">
                          {hint}
                        </Text>
                      ))}
                    </YStack>
                  </XStack>
                );
              })}
            </YStack>
            <Actions>
              <SmallButton emphasis="primary" onPress={confirmConnectionType}>
                Continue
              </SmallButton>
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );
      }

      case "permissions":
        return (
          <YStack gap="2-5">
            {isExpired && <AccountStatusPill status="SignInExpired" />}
            {providerGroups.map((group) => (
              <YStack key={group.provider} gap="2">
                {providerGroups.length > 1 && (
                  <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color" fontWeight={WEIGHT_STRONG}>
                    {group.provider}
                  </Text>
                )}
                {group.resources.map((resource) => {
                  const key = resourceKey(resource);
                  return (
                    <PermissionResourceCard
                      key={key}
                      resource={resource}
                      checked={checked.has(key)}
                      disabled={!catalog.canConnect || isSigningIn}
                      maybeBadge={replacing && enabledKeys.has(key) ? Option.some("Enabled") : Option.none()}
                      onToggle={() => toggleResource(key)}
                    />
                  );
                })}
              </YStack>
            ))}

            {drawSome(
              Option.filter(maybeRequested, () => selectsResources && catalog.canConnect && showWarning),
              (requested) => (
                <YStack {...OUTLINE} borderStyle="dashed" borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="1">
                  <Text fontSize={13} fontWeight={WEIGHT_STRONG}>
                    {replacing ? "New token replaces the current one" : `${connector.name} will grant`}
                  </Text>
                  {hasData(warning) ? (
                    <PermissionWarning warning={warning.data.warning} maybeDropped={getDroppedResourcesText({ enabled, requested })} />
                  ) : warning._tag === "Failed" ? (
                    <ErrorText mt="0" text="left">
                      {formatFailure(warning.error, "Couldn’t load requested permissions.")}
                    </ErrorText>
                  ) : (
                    <Spinner color="color" self="flex-start" />
                  )}
                </YStack>
              ),
            )}

            <RowProblem maybeProblem={maybeProblem} />
            <Actions>
              <SmallButton emphasis="primary" disabled={permissionsContinueDisabled} onPress={confirmPermissions}>
                {replacing && !hasInputsStep ? "Save & reconnect" : "Continue"}
              </SmallButton>
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );

      case "inputs":
        if (Option.isNone(maybeSignIn)) return <Dim>Sign-in unavailable</Dim>;
        return (
          <YStack gap="2-5">
            {isExpired && <AccountStatusPill status="SignInExpired" />}
            <ConnectorInputs declaration={maybeSignIn.value} values={inputValues} onChange={updateInput} />
            <RowProblem maybeProblem={maybeProblem} />
            <Actions>
              <SmallButton emphasis="primary" onPress={confirmInputs}>
                {replacing ? "Save & reconnect" : "Continue"}
              </SmallButton>
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );

      case "sign-in-code": {
        if (signInState.status === "starting") {
          return <Spinner color="color" self="flex-start" />;
        }
        if (signInState.status === "waiting" && signInState.request.step.kind === "device-code") {
          const code = signInState.request.step.userCode;
          return (
            <YStack gap="2-5">
              <YStack {...OUTLINE} rounded={RADIUS_CONTROL} borderStyle="dashed" borderColor="border-color" items="center" p="3">
                <Value fontFamily={MONO_FAMILY} fontSize={22} letterSpacing={3}>
                  {code}
                </Value>
              </YStack>
              <Actions>
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    clipboard.write(code).then(
                      () => {
                        setSignInProblem(Option.none());
                        setSignInState((before) => (before.status === "waiting" ? { ...before, copied: true } : before));
                        setSignInCodeCopied(true);
                        setEditedStepId(Option.none());
                      },
                      () =>
                        setSignInProblem(
                          Option.some(
                            userError("Couldn’t copy the sign-in code.", "Your device blocked clipboard access.", "Enter the code shown above manually."),
                          ),
                        ),
                    );
                  }}
                >
                  {signInState.copied ? "Copied" : "Copy code"}
                </SmallButton>
                <SmallButton
                  emphasis="secondary"
                  onPress={() => {
                    setSignInCodeCopied(true);
                    setEditedStepId(Option.none());
                  }}
                >
                  Continue
                </SmallButton>
                <SmallButton emphasis="secondary" onPress={cancelSignIn}>
                  Cancel
                </SmallButton>
              </Actions>
              <RowProblem maybeProblem={maybeSignInProblem} />
            </YStack>
          );
        }
        return (
          <YStack gap="2-5">
            {isExpired && <AccountStatusPill status="SignInExpired" />}
            {drawSome(step.maybeDescription, (description) => (
              <Dim fontSize={13}>{description}</Dim>
            ))}
            <RowProblem maybeProblem={maybeSignInProblem} />
            <Actions>
              {drawSome(maybeSignIn, (declaration) => (
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    startSignIn(declaration);
                  }}
                >
                  {replacing ? "Save & reconnect" : `Connect ${connector.name}`}
                </SmallButton>
              ))}
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );
      }

      case "sign-in-approve": {
        if (signInState.status === "starting") {
          return <Spinner color="color" self="flex-start" />;
        }
        if (signInState.status === "waiting") {
          const { option, request } = signInState;
          const lines = instructionLines(option);
          const hasUserCode = request.step.kind === "device-code" && request.step.userCode !== "";
          const openApproval = async (url: string) => {
            if ((await inAppBrowser.openOutsidePage(url))._tag !== "Ready") await Linking.openURL(url);
          };
          return (
            <YStack gap="2-5">
              {drawSome(step.maybeDescription, (description) => (
                <Dim fontSize={13}>{description}</Dim>
              ))}
              {lines.map((line, index) => (
                <Value key={index}>{line}</Value>
              ))}
              <Dim fontSize={12}>Waiting for you to approve…</Dim>
              <Actions>
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    openApproval(connectorApprovalUrl(request.step)).then(
                      () => setSignInProblem(Option.none()),
                      () =>
                        setSignInProblem(
                          Option.some(
                            userError(
                              `Couldn’t open ${connector.name}.`,
                              "Your device couldn’t open the approval link in a browser.",
                              hasUserCode
                                ? "Try again, or copy the code and open the approval page manually."
                                : "Check your browser settings and try again.",
                            ),
                          ),
                        ),
                    );
                  }}
                >{`Open ${connector.name}`}</SmallButton>
                <SmallButton emphasis="secondary" onPress={cancelSignIn}>
                  Cancel
                </SmallButton>
              </Actions>
              <RowProblem maybeProblem={maybeSignInProblem} />
            </YStack>
          );
        }
        return (
          <YStack gap="2-5">
            {isExpired && <AccountStatusPill status="SignInExpired" />}
            {drawSome(step.maybeDescription, (description) => (
              <Dim fontSize={13}>{description}</Dim>
            ))}
            <RowProblem maybeProblem={maybeSignInProblem} />
            <Actions>
              {drawSome(maybeSignIn, (declaration) => (
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    startSignIn(declaration);
                  }}
                >
                  {replacing ? "Save & reconnect" : `Connect ${connector.name}`}
                </SmallButton>
              ))}
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );
      }

      case "sign-in-direct": {
        if (signInState.status === "starting") {
          return <Spinner color="color" self="flex-start" />;
        }
        return (
          <YStack gap="2-5">
            {isExpired && <AccountStatusPill status="SignInExpired" />}
            {drawSome(step.maybeDescription, (description) => (
              <Dim fontSize={13}>{description}</Dim>
            ))}
            <RowProblem maybeProblem={maybeSignInProblem} />
            <Actions>
              {drawSome(maybeSignIn, (declaration) => (
                <SmallButton
                  emphasis="primary"
                  onPress={() => {
                    startSignIn(declaration);
                  }}
                >
                  {replacing ? "Save & reconnect" : `Connect ${connector.name}`}
                </SmallButton>
              ))}
              <SmallButton emphasis="secondary" onPress={onCancel}>
                {formCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        );
      }

      case "passkey-provider":
        return <PasskeyProviderStep gate={passkeyGate} cancelLabel={postSignInCancelLabel} onCancel={leavePostSignIn} />;

      case "passkey-register": {
        const maybePasskey = Option.flatMap(maybeActiveAccount, (account) => findPasskeySetupForStep(account.setup, step));
        if (Option.isNone(maybePasskey)) {
          return <Spinner color="color" self="flex-start" />;
        }
        return (
          <PasskeyRegisterStep
            connectorName={connector.name}
            passkeySetup={maybePasskey.value}
            gate={passkeyGate}
            maybeFallbackDescription={step.maybeDescription}
            cancelLabel={postSignInCancelLabel}
            onOpened={() => {
              setOpenedRegisterStepIds((before) => new Set(before).add(step.id));
              setEditedStepId(Option.none());
            }}
            onCancel={leavePostSignIn}
          />
        );
      }

      case "passkey-verify": {
        const maybePasskey = Option.flatMap(maybeActiveAccount, (account) => findPasskeySetupForStep(account.setup, step));
        if (Option.isNone(maybePasskey) || Option.isNone(maybeActiveConnectionId)) {
          return <Spinner color="color" self="flex-start" />;
        }
        const passkey = maybePasskey.value;
        return (
          <PasskeyVerifyStep
            organization={organization}
            connectorName={connector.name}
            connectionId={maybeActiveConnectionId.value}
            passkeySetup={passkey}
            gate={passkeyGate}
            maybeDescription={step.maybeDescription}
            cancelLabel={postSignInCancelLabel}
            onDone={() => markSetupStepCompleted(passkeySetupStepId(passkey))}
            onCancel={leavePostSignIn}
          />
        );
      }

      case "ssh-key": {
        const maybeSshKey = Option.flatMap(maybeActiveAccount, (account) => findSshKeySetupForStep(account.setup, step));
        if (Option.isNone(maybeSshKey) || Option.isNone(maybeActiveConnectionId)) {
          return <Spinner color="color" self="flex-start" />;
        }
        const sshKey = maybeSshKey.value;
        return (
          <FlatSshKeyStep
            organization={organization}
            connectorName={connector.name}
            connectionId={maybeActiveConnectionId.value}
            sshKeySetup={sshKey}
            cancelLabel={postSignInCancelLabel}
            onDone={() => markSetupStepCompleted(sshKey.step)}
            onCancel={leavePostSignIn}
          />
        );
      }
    }
  };

  return (
    <YStack>
      <XStack px="4" py="3" borderBottomWidth={1} borderColor="line-color" items="center" justify="space-between" gap="2">
        <Dim fontSize={12} fontWeight={WEIGHT_STRONG}>
          {stepper.allDone ? "Setup complete" : `Step ${stepper.currentStepNumber} of ${stepper.totalSteps}`}
        </Dim>
        <XStack gap="1" items="center" aria-hidden>
          {stepper.entries.map(({ step, state }) => (
            <XStack
              key={step.id}
              w={20}
              h={3}
              rounded={2}
              bg={state === "done" ? "trusted-color" : state === "current" ? "primary-background" : "line-color"}
            />
          ))}
        </XStack>
      </XStack>

      <YStack px="4" py="3" gap="3">
        {hasUnknownStep && (
          <YStack gap="2">
            <Dim>This version of Jive can’t show every step. Update Jive to finish setup.</Dim>
            <Actions>
              <SmallButton emphasis="secondary" onPress={leavePostSignIn}>
                {postSignInCancelLabel}
              </SmallButton>
            </Actions>
          </YStack>
        )}
        {stepper.entries.map(({ step, index, state }) => {
          const editable = state === "done" && canEditCompletedStep(step);
          const summary = state === "done" ? completedSummary(step) : { text: "", mono: false };
          return (
            <XStack key={step.id} items="flex-start" gap="2-5" opacity={state === "todo" ? 0.56 : 1}>
              <StepBadge number={index + 1} state={state} />
              <YStack flex={1} minW={0} gap="1-5">
                {state === "done" ? (
                  <>
                    <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                      {step.doneTitle}
                    </Text>
                    <XStack items="center" flexWrap="wrap" gap="1-5">
                      {summary.mono ? (
                        <Text fontFamily={MONO_FAMILY} fontSize={12} color="muted-color">
                          {summary.text}
                        </Text>
                      ) : (
                        <Dim fontSize={12}>{summary.text}</Dim>
                      )}
                      {editable && (
                        <>
                          <Dim fontSize={12} aria-hidden>
                            ·
                          </Dim>
                          <Text
                            role="button"
                            tabIndex={0}
                            aria-label={`Edit ${step.doneTitle}`}
                            onPress={() => {
                              setEditedStepId(Option.some(step.id));
                              if (step.kind === "permissions") setPermissionsConfirmed(false);
                              if (step.kind === "inputs") setInputsConfirmed(false);
                              if (step.kind === "connection-type") setConnectionTypeConfirmed(false);
                            }}
                            cursor="pointer"
                            fontSize={12}
                            textDecorationLine="underline"
                          >
                            Edit
                          </Text>
                        </>
                      )}
                    </XStack>
                  </>
                ) : state === "current" ? (
                  <>
                    <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
                      {step.title}
                    </Text>
                    {renderActiveStepBody(step)}
                  </>
                ) : (
                  <>
                    <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                      {step.title}
                    </Text>
                    {drawSome(step.maybeDescription, (description) => (
                      <Dim fontSize={12}>{description}</Dim>
                    ))}
                  </>
                )}
              </YStack>
            </XStack>
          );
        })}
      </YStack>
    </YStack>
  );
}
