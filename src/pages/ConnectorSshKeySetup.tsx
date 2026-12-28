import { Option } from "effect";
import { useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { interpretSshKeyVerifyReply, sshKeySetupView, type SshKeySetup } from "../connectorSshKeySetup";
import { completeSshKeySetup } from "../organizationConnectorsData";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, SmallButton, Text, TrustedLabel, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG } from "../theme/shape";
import { XStack, YStack } from "../theme/tamagui";

interface ConnectorSshKeySetupProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly sshKeySetup: SshKeySetup;
  readonly canConnect: boolean;
}

/** An outside page, opened by the website in a tab of its own that can't reach back. */
const WebLink = ({ href, children }: { readonly href: string; readonly children: string }) => (
  <Value self="center" render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
    {children}
  </Value>
);

/** The SSH key's state on one line, with nothing to do about it. */
const SshKeyState = ({ state, detail }: { readonly state: Content; readonly detail: string }) => (
  <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3" gap="1">
    <XStack items="center" justify="space-between" flexWrap="wrap" gap="2">
      <Text fontSize={15}>SSH key</Text>
      {state}
    </XStack>
    <Dim>{detail}</Dim>
  </YStack>
);

/**
 * Generic SSH key setup card for one `OrganizationSshKey` step of a connector account.
 * Shows a subtle verified indicator once verified, or a 3-step setup flow:
 * 1. Exact key title (`Jive - <org>`) and organization SSH public key with one-tap copy controls.
 * 2. Validated HTTPS link to the provider's SSH key page (e.g. `https://github.com/settings/ssh/new`) + instructions.
 * 3. "Verify SSH keys" button, which invokes `connectors:completeSetupStep` to check both Authentication and Signing keys.
 */
export function ConnectorSshKeySetup({ organization, connectorName, connectionId, sshKeySetup, canConnect }: ConnectorSshKeySetupProps) {
  const [verifying, setVerifying] = useState(false);
  const [verifiedLocally, setVerifiedLocally] = useState(false);
  const [maybeCopiedField, setCopiedField] = useState(Option.none<"title" | "key">());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const inFlight = useRef(false);
  useHoldRestart(verifying);

  const verified = verifiedLocally || sshKeySetup.verified;
  const view = sshKeySetupView({ connectorName, sshKeySetup: { ...sshKeySetup, verified }, canConnect });

  if (view.mode === "verified") return <SshKeyState state={<TrustedLabel>{view.badge}</TrustedLabel>} detail={view.detail} />;
  if (view.mode === "member-pending") return <SshKeyState state={<Dim>{view.status}</Dim>} detail={view.detail} />;

  const copyText = (field: "title" | "key", text: string, label: string) => {
    setProblem(Option.none());
    clipboard.write(text).then(
      () => setCopiedField(Option.some(field)),
      () =>
        setProblem(
          Option.some(userError(`Couldn’t copy the ${label}.`, "Your device blocked clipboard access.", `Select and copy the ${label} shown above manually.`)),
        ),
    );
  };

  const verify = async () => {
    if (Option.isNone(view.maybeSshPublicKey) || inFlight.current) return;
    inFlight.current = true;
    setVerifying(true);
    setProblem(Option.none());
    try {
      const outcome = interpretSshKeyVerifyReply(await completeSshKeySetup({ organization, connectionId, step: sshKeySetup.step }));
      if (outcome.verified) setVerifiedLocally(true);
      else setProblem(Option.some(outcome.error));
    } catch (cause) {
      setProblem(Option.some(formatFailure(cause, "Couldn’t verify the SSH keys.")));
    } finally {
      inFlight.current = false;
      setVerifying(false);
    }
  };

  const openPage = (href: string) => {
    if (Platform.OS === "web") return <WebLink href={href}>{view.openLabel}</WebLink>;
    return (
      <SmallButton
        emphasis="secondary"
        role="link"
        onPress={() => {
          Linking.openURL(href).then(
            () => setProblem(Option.none()),
            () =>
              setProblem(
                Option.some(
                  userError(
                    `Couldn’t open ${view.openLabel}.`,
                    "Your device couldn’t open the SSH settings link in a browser.",
                    `Open ${href} manually in your browser and add the key there.`,
                  ),
                ),
              ),
          );
        }}
      >
        {view.openLabel}
      </SmallButton>
    );
  };

  return (
    <YStack borderBottomWidth={1} borderColor="line-color" px="4" py="3">
      <YStack {...OUTLINE} borderColor="border-color" rounded={RADIUS_CONTROL} p="3" gap="3">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
          {view.title}
        </Text>

        <YStack gap="1-5">
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            1. Copy the title and public key
          </Text>
          <YStack gap="1">
            <Dim>Title</Dim>
            <Value>{view.keyTitle}</Value>
          </YStack>
          {drawSome(view.maybeSshPublicKey, (publicKey) => (
            <YStack gap="1">
              <Dim>Public key</Dim>
              <Value>{publicKey}</Value>
            </YStack>
          ))}
          {drawSome(view.maybeMissingKeyWarning, (warning) => (
            <Dim>{warning}</Dim>
          ))}
          <Actions>
            <SmallButton emphasis="secondary" onPress={() => copyText("title", view.keyTitle, "key title")}>
              {Option.contains(maybeCopiedField, "title") ? "Copied title" : "Copy title"}
            </SmallButton>
            {drawSome(view.maybeSshPublicKey, (publicKey) => (
              <SmallButton emphasis="secondary" onPress={() => copyText("key", publicKey, "public key")}>
                {Option.contains(maybeCopiedField, "key") ? "Copied public key" : "Copy public key"}
              </SmallButton>
            ))}
          </Actions>
        </YStack>

        <YStack gap="1-5">
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            {`2. ${Option.isNone(view.maybeSetupUrl) ? "Add the SSH keys" : view.openLabel}`}
          </Text>
          {drawSome(view.maybeInstructions, (instructions) => (
            <Value>{instructions}</Value>
          ))}
          {drawSome(view.maybeSetupUrl, (href) => (
            <Actions>{openPage(href)}</Actions>
          ))}
        </YStack>

        <YStack gap="1-5">
          <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
            3. Return here and verify
          </Text>
          <Actions>
            <SmallButton
              emphasis="primary"
              disabled={Option.isNone(view.maybeSshPublicKey) || verifying}
              onPress={() => {
                verify();
              }}
            >
              {verifying ? "Checking…" : view.confirmLabel}
            </SmallButton>
          </Actions>
        </YStack>

        <RowProblem maybeProblem={maybeProblem} />
      </YStack>
    </YStack>
  );
}
