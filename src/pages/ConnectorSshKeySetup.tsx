import { Option } from "effect";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import {
  interpretSshKeyAutomationRefusal,
  interpretSshKeyVerifyReply,
  sshKeySetupView,
  type SshKeyAutomationReply,
  type SshKeyAutomationWaitingStep,
  type SshKeySetup,
} from "../connectorSshKeySetup";
import { onForeground } from "../foreground";
import { ignore } from "../ignore";
import { inAppBrowser } from "../inAppBrowser";
import { completeSshKeySetup, pollSshKeySetup, startSshKeySetup } from "../organizationConnectorsData";
import { formatFailure, Problem, userError } from "../problem";
import type { Organization } from "../session";
import { Actions, SmallButton, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim } from "../theme/rows";
import { MONO_FAMILY, OUTLINE, RADIUS_CONTROL } from "../theme/shape";
import { Spinner, YStack } from "../theme/tamagui";
import { createTimer } from "../timer";

interface FlatSshKeyStepProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly connectorName: string;
  readonly connectionId: string;
  readonly sshKeySetup: SshKeySetup;
  readonly cancelLabel: string;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}

/** An outside page, opened by the website in a tab of its own that can't reach back. */
const WebLink = ({ href, children }: { readonly href: string; readonly children: string }) => (
  <Value self="center" render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
    {children}
  </Value>
);

function SshKeyApprovalInline({
  connectorName,
  step: { userCode, verificationUrl },
  onCancel,
}: {
  readonly connectorName: string;
  readonly step: SshKeyAutomationWaitingStep;
  readonly onCancel: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const copyCode = async () => {
    try {
      await clipboard.write(userCode);
      setCopied(true);
      setProblem(Option.none());
    } catch {
      setProblem(Option.some(userError("Couldn’t copy the approval code.", "Your device blocked clipboard access.", "Enter the code shown above manually.")));
    }
  };
  const openApproval = async () => {
    try {
      if ((await inAppBrowser.openOutsidePage(verificationUrl))._tag !== "Ready") await Linking.openURL(verificationUrl);
      setProblem(Option.none());
    } catch {
      const recovery = `Open ${verificationUrl} in your browser instead.`;
      setProblem(Option.some(userError(`Couldn’t open ${connectorName}.`, "Your device couldn’t open the approval page.", recovery)));
    }
  };
  return (
    <YStack gap="2-5">
      <Value>Copy the approval code, then approve temporary access to add both SSH keys.</Value>
      <YStack {...OUTLINE} rounded={RADIUS_CONTROL} borderStyle="dashed" borderColor="border-color" items="center" p="3">
        <Value fontFamily={MONO_FAMILY} fontSize={22} letterSpacing={3}>
          {userCode}
        </Value>
      </YStack>
      <Dim fontSize={12}>Adding your SSH keys once approved…</Dim>
      <Actions>
        <SmallButton emphasis="secondary" onPress={copyCode}>
          {copied ? "Copied" : "Copy code"}
        </SmallButton>
        <SmallButton emphasis="primary" onPress={openApproval}>{`Open ${connectorName}`}</SmallButton>
        <SmallButton emphasis="secondary" onPress={onCancel}>
          Cancel
        </SmallButton>
      </Actions>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );
}

type Automation = { readonly status: "idle" } | { readonly status: "starting" } | Extract<SshKeyAutomationReply, { status: "waiting" }>;

function useSshKeyAutomation({
  organization,
  connectorName,
  connectionId,
  sshKeySetup,
  onDone,
}: Pick<FlatSshKeyStepProps, "organization" | "connectorName" | "connectionId" | "sshKeySetup" | "onDone">) {
  const [automation, setAutomation] = useState<Automation>({ status: "idle" });
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("save", automation.status !== "idle");

  const reset = () => {
    setProblem(Option.none());
    setAutomation({ status: "idle" });
  };
  const start = () => {
    setProblem(Option.none());
    setAutomation({ status: "starting" });
  };
  const fail = useEffectEvent((message: string) => {
    setProblem(Option.some(message));
    setAutomation({ status: "idle" });
  });
  const applyReply = useEffectEvent((reply: SshKeyAutomationReply) => {
    switch (reply.status) {
      case "completed":
        onDone();
        break;
      case "refused":
        fail(interpretSshKeyAutomationRefusal(reply.reason, connectorName));
        break;
      case "waiting":
        setAutomation(reply);
        break;
    }
  });
  const ask = useEffectEvent((request: Exclude<Automation, { status: "idle" }>) => {
    const args = { organization, connectionId, step: sshKeySetup.step };
    return request.status === "starting" ? startSshKeySetup(args) : pollSshKeySetup({ ...args, requestId: request.requestId });
  });

  useEffect(() => {
    if (automation.status === "idle") return () => {};
    let active = true;
    let polling = false;
    const next = createTimer();
    const deadline = createTimer();
    const finish = (reply: SshKeyAutomationReply) => {
      active = false;
      next.stop();
      deadline.stop();
      applyReply(reply);
    };
    const expire = () => finish({ status: "refused", reason: "expired" });
    const check = async () => {
      if (!active || polling) return;
      next.stop();
      if (automation.status === "waiting" && Date.now() >= automation.step.expiresAt) return expire();
      polling = true;
      try {
        const reply = await ask(automation);
        if (active) finish(reply);
      } catch (cause) {
        if (!active) return;
        if (automation.status === "waiting" && !(cause instanceof Problem)) next.start(checkAlone, automation.step.pollAfterMs);
        else fail(formatFailure(cause, "Couldn’t set up the SSH keys automatically."));
      } finally {
        polling = false;
      }
    };
    const checkAlone = () => {
      check().catch(ignore);
    };
    if (automation.status === "starting") {
      checkAlone();
      return () => {
        active = false;
      };
    }
    next.start(checkAlone, automation.step.pollAfterMs);
    deadline.start(expire, Math.max(0, automation.step.expiresAt - Date.now()));
    const stopForeground = onForeground(checkAlone);
    return () => {
      active = false;
      next.stop();
      deadline.stop();
      stopForeground();
    };
  }, [automation]);

  return { automation, maybeProblem, start, reset };
}

/** Flat sibling step for SSH key setup, supporting both 1-click automated approval and manual fallback with no nested substeps. */
export function FlatSshKeyStep(props: FlatSshKeyStepProps) {
  const { organization, connectorName, connectionId, sshKeySetup, cancelLabel, onDone, onCancel } = props;
  const { automation, maybeProblem: maybeAutomationProblem, start, reset } = useSshKeyAutomation(props);
  const [showManual, setShowManual] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [maybeCopiedField, setCopiedField] = useState(Option.none<"title" | "key">());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const inFlight = useRef(false);
  useHoldRestart("save", verifying);

  if (automation.status === "waiting") {
    return <SshKeyApprovalInline key={automation.step.userCode} connectorName={connectorName} step={automation.step} onCancel={reset} />;
  }
  const view = sshKeySetupView({ connectorName, sshKeySetup });
  const warning = drawSome(view.maybeMissingKeyWarning, (message) => <Dim fontSize={12}>{message}</Dim>);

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

  const manualControls = (includeCancel: boolean) => (
    <YStack gap="2-5">
      {drawSome(view.maybeInstructions, (instructions) => (
        <Value>{instructions}</Value>
      ))}
      <YStack gap="1">
        <Dim fontSize={12}>Title</Dim>
        <Value fontFamily={MONO_FAMILY}>{view.keyTitle}</Value>
      </YStack>
      {drawSome(view.maybeSshPublicKey, (publicKey) => (
        <YStack gap="1">
          <Dim fontSize={12}>Public key</Dim>
          <Value fontFamily={MONO_FAMILY}>{publicKey}</Value>
        </YStack>
      ))}
      {!sshKeySetup.canAutomate && warning}
      <Actions>
        <SmallButton emphasis="secondary" onPress={() => copyText("title", view.keyTitle, "key title")}>
          {Option.contains(maybeCopiedField, "title") ? "Copied title" : "Copy title"}
        </SmallButton>
        {drawSome(view.maybeSshPublicKey, (publicKey) => (
          <SmallButton emphasis="secondary" onPress={() => copyText("key", publicKey, "public key")}>
            {Option.contains(maybeCopiedField, "key") ? "Copied public key" : "Copy public key"}
          </SmallButton>
        ))}
        {drawSome(view.maybeSetupUrl, openPage)}
      </Actions>
      <Actions>
        <SmallButton
          emphasis="primary"
          disabled={Option.isNone(view.maybeSshPublicKey) || verifying}
          onPress={() => {
            verify().catch(ignore);
          }}
        >
          {verifying ? "Checking…" : view.confirmLabel}
        </SmallButton>
        {includeCancel && (
          <SmallButton emphasis="secondary" onPress={onCancel}>
            {cancelLabel}
          </SmallButton>
        )}
      </Actions>
      <RowProblem maybeProblem={maybeProblem} />
    </YStack>
  );

  if (!sshKeySetup.canAutomate) return manualControls(true);

  const starting = automation.status === "starting";
  return (
    <YStack gap="2-5">
      <Value>{`Temporary permission lets ${connectorName} add the Authentication and Signing SSH keys automatically. It’s revoked right after.`}</Value>
      {warning}
      <Actions>
        <SmallButton
          emphasis="primary"
          disabled={Option.isNone(view.maybeSshPublicKey) || starting || verifying}
          onPress={() => {
            if (inFlight.current) return;
            setProblem(Option.none());
            setShowManual(false);
            start();
          }}
        >
          Set up SSH keys automatically
        </SmallButton>
        <SmallButton emphasis="secondary" onPress={onCancel}>
          {cancelLabel}
        </SmallButton>
      </Actions>
      {starting && <Spinner color="color" self="flex-start" />}
      <RowProblem maybeProblem={maybeAutomationProblem} />
      {!starting && (
        <Actions>
          <SmallButton
            emphasis="secondary"
            aria-expanded={showManual}
            disabled={verifying}
            onPress={() => {
              reset();
              setShowManual(!showManual);
            }}
          >
            {showManual ? "Hide manual steps ▴" : "Add manually instead ▾"}
          </SmallButton>
        </Actions>
      )}
      {showManual && manualControls(false)}
    </YStack>
  );
}
