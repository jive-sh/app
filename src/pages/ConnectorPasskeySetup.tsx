import { useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { interpretPasskeyVerifyReply, passkeySetupView, type MarkPasskeyVerifiedResult, type PasskeySetup } from "../connectorPasskeySetup";
import { markPasskeyVerified } from "../organizationConnectorsData";
import { failureOf } from "../problem";
import type { Organization } from "../session";
import { ActionButton, Actions, ErrorText, Text, TrustedLabel, Value } from "../theme/components";
import { Dim } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

export type ConnectorPasskeySetupProps = {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly passkeySetup: PasskeySetup;
  readonly canConnect: boolean;
  /** Optional override used in tests. */
  readonly onVerify?: (connectionId: string) => Promise<MarkPasskeyVerifiedResult>;
};

/**
 * Generic deep-link passkey setup card for any connector connection reporting `passkeySetup`.
 * Shows a subtle verified indicator once registered, or concise inline instructions + validated
 * HTTPS deep link + "I've added the key" verification button until verified.
 */
export function ConnectorPasskeySetup({
  organization,
  connectorName,
  connectionId,
  passkeySetup,
  canConnect,
  onVerify,
}: ConnectorPasskeySetupProps) {
  const [verifying, setVerifying] = useState(false);
  const [verifiedLocally, setVerifiedLocally] = useState(false);
  const [problem, setProblem] = useState<string>();
  const inFlight = useRef(false);
  useHoldRestart(verifying);

  const effectiveSetup = verifiedLocally ? { ...passkeySetup, verified: true } : passkeySetup;
  const view = passkeySetupView({ connectorName, passkeySetup: effectiveSetup, canConnect });

  if (view.mode === "verified") {
    return (
      <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
        <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
          <Text fontSize={15}>Passkey</Text>
          <TrustedLabel>{view.badge}</TrustedLabel>
        </XStack>
        <Dim>{view.detail}</Dim>
      </YStack>
    );
  }

  if (view.mode === "member-pending") {
    return (
      <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
        <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
          <Text fontSize={15}>Passkey</Text>
          <Dim>{view.status}</Dim>
        </XStack>
        <Dim>{view.detail}</Dim>
      </YStack>
    );
  }

  const verify = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setProblem(undefined);
    try {
      const reply = onVerify !== undefined
        ? await onVerify(connectionId)
        : await markPasskeyVerified({ organization, connectionId });
      const outcome = interpretPasskeyVerifyReply(reply);
      if (outcome.verified) {
        setVerifiedLocally(true);
        setProblem(undefined);
      } else {
        setProblem(outcome.error);
      }
    } catch (cause) {
      setProblem(failureOf(cause));
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const setupUrl = view.setupUrl;
  const openLink = setupUrl === undefined ? null : Platform.OS === "web"
    ? (
      <Value
        self="center"
        render={<a href={setupUrl} target="_blank" rel="noopener noreferrer" />}
        textDecorationLine="underline"
      >
        {view.openLabel}
      </Value>
    )
    : (
      <ActionButton
        emphasis="secondary"
        size="small"
        role="link"
        onPress={() => {
          void Linking.openURL(setupUrl).then(
            () => setProblem(undefined),
            () => setProblem("Open failed"),
          );
        }}
      >
        {view.openLabel}
      </ActionButton>
    );

  return (
    <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3">
      <YStack borderWidth={BORDER_WIDTH} borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="2">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>{view.title}</Text>
        <YStack gap="1">
          {view.steps.map((step, index) => (
            <Value key={index}>{`${index + 1}. ${step}`}</Value>
          ))}
        </YStack>
        <Dim>
          Enable <Text color="color" fontSize={14} fontWeight={WEIGHT_STRONG}>Jive</Text> under Passwords/Passkeys settings on your iPhone, Mac, or Android device if you haven’t already.
        </Dim>
        {view.signerWarning === undefined ? null : <Dim>{view.signerWarning}</Dim>}
        <Actions>
          {openLink}
          <ActionButton emphasis="primary" size="small" disabled={verifying} onPress={() => void verify()}>
            {verifying ? "Checking…" : view.confirmLabel}
          </ActionButton>
        </Actions>
        {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
      </YStack>
    </YStack>
  );
}
