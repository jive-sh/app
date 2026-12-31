import { Option } from "effect";
import { useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import type { SetupAccount, SetupStep } from "../accountSetup";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { interpretSshKeyVerifyReply, sshKeySetupView, sshKeyStepText, type SshKeySetup } from "../connectorSshKeySetup";
import { completeSshKeySetup } from "../organizationConnectorsData";
import { formatFailure, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, SmallButton, Text, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { YStack } from "../theme/tamagui";

interface ConnectorSshKeySetupProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly sshKeySetup: SshKeySetup;
  readonly isOpen: boolean;
  readonly onDone: () => void;
}

/** An outside page, opened by the website in a tab of its own that can't reach back. */
const WebLink = ({ href, children }: { readonly href: string; readonly children: string }) => (
  <Value self="center" render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
    {children}
  </Value>
);

/**
 * What an owner does for one `OrganizationSshKey` step of a connector account, in three parts:
 * 1. Exact key title (`Jive - <org>`) and organization SSH public key with one-tap copy controls.
 * 2. Validated HTTPS link to the provider's SSH key page (e.g. `https://github.com/settings/ssh/new`) + instructions.
 * 3. "Verify SSH keys" button, which invokes `connectors:completeSetupStep` to check both Authentication and Signing keys.
 */
function ConnectorSshKeySetup({ organization, connectorName, connectionId, sshKeySetup, isOpen, onDone }: ConnectorSshKeySetupProps) {
  const [verifying, setVerifying] = useState(false);
  const [maybeCopiedField, setCopiedField] = useState(Option.none<"title" | "key">());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const inFlight = useRef(false);
  useHoldRestart("save", verifying);

  if (!isOpen) return <></>;
  const view = sshKeySetupView({ connectorName, sshKeySetup });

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
      if (outcome.verified) onDone();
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
    <YStack gap="3">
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
  );
}

/** An `OrganizationSshKey` step in the account's Setup section. */
export const sshKeySetupStep = ({
  account,
  sshKeySetup,
  ...props
}: Pick<ConnectorSshKeySetupProps, "organization" | "connectionId" | "sshKeySetup"> & { readonly account: SetupAccount }): SetupStep => ({
  ...sshKeyStepText(account),
  id: sshKeySetup.step,
  done: sshKeySetup.verified,
  drawToDo: (row) => <ConnectorSshKeySetup {...props} {...row} connectorName={account.connectorName} sshKeySetup={sshKeySetup} />,
});
