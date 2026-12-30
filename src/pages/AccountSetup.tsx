import { Match, Option, pipe } from "effect";
import { useState } from "react";
import { hasUnknownSetupStep, setupProgress, type SetupAccount, type SetupStep } from "../accountSetup";
import type { AccountSetupStep } from "../connectorPasskeySetup";
import type { ConnectorAccount } from "../organizationConnectorsData";
import type { Organization } from "../session";
import { Text, TrustedLabel } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import type { Content } from "../theme/content";
import { WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";
import { AccountStatusPill } from "./AccountStatusPill";
import { passkeySetupStep } from "./ConnectorPasskeySetup";
import { signInSetupStep, type SignInAgain } from "./ConnectorSignInSetup";
import { sshKeySetupStep } from "./ConnectorSshKeySetup";

interface AccountSetupProps {
  readonly organization: Organization;
  readonly connectorName: string;
  readonly account: ConnectorAccount;
  /** Whether the signed-in account is an owner, who does the steps. */
  readonly canConnect: boolean;
  readonly signInAgain: SignInAgain;
}

/** The setup of one connected account, first on its page. Nothing for a connector whose accounts only sign in. */
export function AccountSetup({ organization, connectorName, account, canConnect, signInAgain }: AccountSetupProps) {
  const { connectionId, status, setup } = account;
  const hasUnknownStep = hasUnknownSetupStep({ status, setup });
  if (setup.length === 0 && !hasUnknownStep) return <></>;
  const on: SetupAccount = { organizationName: organization.name, connectorName, maybeAccountName: account.maybeAccountName };
  const toStep = pipe(
    Match.type<AccountSetupStep>(),
    Match.tag("OrganizationPasskey", (passkeySetup) => passkeySetupStep({ account: on, organization, connectionId, passkeySetup })),
    Match.tag("OrganizationSshKey", (sshKeySetup) => sshKeySetupStep({ account: on, organization, connectionId, sshKeySetup })),
    Match.exhaustive,
  );
  const signIn = signInSetupStep({ account: on, isExpired: status === "SignInExpired", signInAgain });
  return (
    <SetupSection
      organizationName={organization.name}
      steps={[signIn, ...setup.map((step) => toStep(step))]}
      hasUnknownStep={hasUnknownStep}
      canDoSteps={canConnect}
    />
  );
}

/** ▴ on what is open, ▾ on what opens. */
const disclosure = (isOpen: boolean) => (isOpen ? "▴" : "▾");

interface SetupSectionProps {
  readonly organizationName: string;
  readonly steps: ReadonlyArray<SetupStep>;
  readonly hasUnknownStep: boolean;
  readonly canDoSteps: boolean;
}

/** Every step of an account by name, whatever its kind: the next one open, and all of them behind one line once done. */
function SetupSection({ organizationName, steps: listed, hasUnknownStep, canDoSteps }: SetupSectionProps) {
  /** Confirmed on this page, before the server's own list says so. */
  const [doneHere, setDoneHere] = useState<ReadonlySet<string>>(new Set());
  /** What the person opened or closed. It holds for the step as it was then, so a step that gets done closes. */
  const [toggled, setToggled] = useState<ReadonlyMap<string, { readonly done: boolean; readonly isOpen: boolean }>>(new Map());
  const [isExpanded, setExpanded] = useState(false);

  const steps = listed.map((step) => ({ ...step, done: step.done || doneHere.has(step.id) }));
  const { summary, isComplete, maybeNextId } = setupProgress({ steps, hasUnknownStep });
  const rows = steps.map((step) => {
    const { id, done } = step;
    const isOpen = pipe(
      Option.fromUndefinedOr(toggled.get(id)),
      Option.filter((toggle) => toggle.done === done),
      Option.match({ onNone: () => Option.contains(maybeNextId, id), onSome: (toggle) => toggle.isOpen }),
    );
    return (
      <SetupStepRow key={id} step={step} isOpen={isOpen} onToggle={() => setToggled((before) => new Map(before).set(id, { done, isOpen: !isOpen }))}>
        {done
          ? isOpen && <Dim>{step.doneDetail}</Dim>
          : canDoSteps
            ? step.drawToDo({ isOpen, onDone: () => setDoneHere((before) => new Set(before).add(id)) })
            : isOpen && <Dim>{`An owner of ${organizationName} does this step.`}</Dim>}
      </SetupStepRow>
    );
  });

  return (
    <YStack role="group" aria-label="Setup" borderBottomWidth={1} borderColor="line-color">
      {isComplete ? (
        <XStack
          role="button"
          tabIndex={0}
          aria-label="Setup complete"
          aria-expanded={isExpanded}
          onPress={() => setExpanded(!isExpanded)}
          cursor="pointer"
          items="center"
          justify="space-between"
          px="4"
          minH={48}
        >
          <TrustedLabel fontSize={16}>✓ Setup complete</TrustedLabel>
          <Dim aria-hidden>{disclosure(isExpanded)}</Dim>
        </XStack>
      ) : (
        <YStack px="4" py="3" gap="1">
          <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
            <RowName role="heading">Setup</RowName>
            <AccountStatusPill status="SetupIncomplete" />
          </XStack>
          <Dim>{summary}</Dim>
        </YStack>
      )}
      {(!isComplete || isExpanded) && rows}
    </YStack>
  );
}

const MARK_SIZE = 24;

/** Filled with ✓ once done, an empty ring before. */
const StepMark = ({ done }: { readonly done: boolean }) => (
  <XStack
    aria-hidden
    w={MARK_SIZE}
    h={MARK_SIZE}
    rounded={MARK_SIZE / 2}
    shrink={0}
    items="center"
    justify="center"
    borderWidth={2}
    borderColor={done ? "trusted-color" : "border-color"}
    bg={done ? "trusted-color" : "transparent"}
  >
    {done && (
      <Text color="background" fontSize={14} fontWeight={WEIGHT_STRONG}>
        ✓
      </Text>
    )}
  </XStack>
);

function SetupStepRow({
  step: { name, purpose, done },
  isOpen,
  onToggle,
  children,
}: {
  readonly step: SetupStep;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly children: Content;
}) {
  const state = done ? "Done" : "To do";
  return (
    <YStack borderTopWidth={1} borderColor="line-color">
      <XStack
        role="button"
        tabIndex={0}
        aria-label={`${name}, ${state}. ${purpose}`}
        aria-expanded={isOpen}
        onPress={onToggle}
        cursor="pointer"
        items="flex-start"
        gap="3"
        px="4"
        py="3"
      >
        <StepMark done={done} />
        <YStack flex={1} minW={0} gap="0-5">
          <XStack items="baseline" justify="space-between" gap="3">
            <Text fontSize={16} fontWeight={WEIGHT_STRONG} flex={1} minW={0}>
              {name}
            </Text>
            <Text fontSize={14} shrink={0}>{`${state} ${disclosure(isOpen)}`}</Text>
          </XStack>
          <Dim>{purpose}</Dim>
        </YStack>
      </XStack>
      {/* Under the name, past the mark and its gap. The same element open or closed, so what is in it keeps its state. */}
      <YStack pl={52} pr="4" {...(isOpen ? { pb: "4" } : {})}>
        {children}
      </YStack>
    </YStack>
  );
}
