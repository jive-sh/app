import { Option } from "effect";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Linking } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import type { RequestedResource } from "../connectorResources";
import {
  connectorApprovalUrl,
  connectorLabel,
  getConnectorInputs,
  readSignInReply,
  type ConnectorConnectDeclaration,
  type ConnectorSignInReply,
  type WaitingForConnector,
} from "../connectorSignIn";
import { connectorSignIn } from "../organizationConnectorsData";
import { onForeground } from "../foreground";
import { inAppBrowser } from "../inAppBrowser";
import type { Organization } from "../session";
import { Problem, failureOf } from "../problem";
import { Actions, SmallButton, TextField, Value } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome, RowProblem } from "../theme/drawSome";
import { Dim, RowName } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL } from "../theme/shape";
import { Spinner, YStack } from "../theme/tamagui";
import { createTimer } from "../timer";
import { ChoiceField } from "./ConnectorField";

type State = { readonly status: "form" } | { readonly status: "starting" } | { readonly status: "waiting"; readonly request: WaitingForConnector };

interface ConnectorSignInProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly name: string;
  readonly declaration: ConnectorConnectDeclaration;
  /** The resource types the new credential is asked for, which the connection then has. */
  readonly requested: ReadonlyArray<RequestedResource>;
  /** What the page shows above the sign-in's own fields. */
  readonly fields: Content;
  readonly onConnected: (connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onProgress: (inProgress: boolean) => void;
  readonly onCancel: () => void;
  /** Starts the sign-in when shown, with no tap, for a connector whose sign-in asks nothing. */
  readonly startAtOnce: boolean;
}

/** What a refused sign-in says, by the reason the organization's server gives. */
function refusalText(reason: string, name: string): string {
  if (reason === "expired") return "Expired";
  if (reason === "denied") return "Denied";
  if (reason === "additional accounts are unavailable until activated for this organization") return "Additional accounts aren’t enabled for this organization";
  return reason.includes("couldn't start authorization") ? `Couldn’t start ${name} sign-in. Try again.` : "Not allowed";
}

export function ConnectorSignIn({
  organization,
  mount,
  name,
  declaration,
  requested,
  fields,
  cancelLabel,
  onConnected,
  onProgress,
  onCancel,
  startAtOnce,
}: ConnectorSignInProps) {
  const [state, setState] = useState<State>({ status: "form" });
  const [values, setValues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [copied, setCopied] = useState(false);
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart(state.status !== "form" || [...values.values()].some((value) => value !== ""));
  const signIn = useMemo(() => connectorSignIn({ organization, mount }), [organization, mount]);

  const fail = (message: string) => {
    setProblem(Option.some(message));
    setState({ status: "form" });
    onProgress(false);
  };
  const applyReply = (reply: ConnectorSignInReply) => {
    switch (reply.status) {
      case "waiting":
        if (reply.step.kind !== declaration.steps[0].kind) throw new Problem("Invalid sign-in step");
        connectorApprovalUrl(reply.step);
        setState({ status: "waiting", request: reply });
        break;
      case "completed":
        onConnected(reply.step.connectionId);
        break;
      case "refused":
        fail(refusalText(reply.reason, name));
        break;
    }
  };
  const applyPoll = useEffectEvent((answer: unknown) => {
    try {
      applyReply(readSignInReply(answer));
    } catch (cause) {
      fail(failureOf(cause));
    }
  });
  const expire = useEffectEvent(() => fail("Expired"));

  useEffect(() => {
    if (state.status !== "waiting") return () => {};
    const { request } = state;
    let active = true;
    let polling = false;
    const next = createTimer();
    const end = () => {
      active = false;
      next.stop();
      expire();
    };
    const check = async () => {
      if (!active || polling) return;
      next.stop();
      if (Date.now() >= request.step.expiresAt) return end();
      polling = true;
      try {
        const answer = await signIn.poll(request);
        if (active) applyPoll(answer);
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
  }, [state, signIn]);

  const updateInput = (name: string, value: string) => {
    setValues((before) => new Map(before).set(name, value));
    setProblem(Option.none());
  };
  const connect = async () => {
    const maybeInputs = getConnectorInputs(declaration.inputs, values);
    if (Option.isNone(maybeInputs)) {
      setProblem(Option.some("Required"));
      return;
    }
    setProblem(Option.none());
    setCopied(false);
    setState({ status: "starting" });
    onProgress(true);
    try {
      applyReply(readSignInReply(await signIn.start({ inputs: maybeInputs.value, requested })));
    } catch (cause) {
      fail(failureOf(cause));
    }
  };
  const startWhenShown = useEffectEvent(() => {
    if (startAtOnce && declaration.inputs.length === 0) connect();
  });
  useEffect(() => {
    startWhenShown();
  }, []);

  const error = <RowProblem maybeProblem={maybeProblem} />;
  const cancel = (
    <SmallButton emphasis="secondary" onPress={onCancel}>
      {cancelLabel}
    </SmallButton>
  );
  const title = `Connect ${name}`;
  if (state.status === "starting")
    return (
      <>
        <RowName>{title}</RowName>
        <Spinner color="color" self="flex-start" />
      </>
    );
  if (state.status === "waiting") {
    const { step } = state.request;
    const maybeCode = step.kind === "device-code" && step.userCode !== "" ? Option.some(step.userCode) : Option.none();
    const succeed = () => setProblem(Option.none());
    /** Inside the app where it can, so a sign-in and a passkey added after it share Android's Firefox; else the phone's own browser. */
    const openApproval = async (url: string) => {
      if ((await inAppBrowser.openOutsidePage(url))._tag !== "Ready") await Linking.openURL(url);
    };
    return (
      <>
        <RowName>{title}</RowName>
        {drawSome(maybeCode, (code) => (
          <YStack {...OUTLINE} rounded={RADIUS_CONTROL} borderStyle="dashed" borderColor="border-color" items="center" p="3">
            <Value fontSize={24} letterSpacing={3}>
              {code}
            </Value>
          </YStack>
        ))}
        <Actions>
          <SmallButton
            emphasis="primary"
            onPress={() => {
              openApproval(connectorApprovalUrl(step)).then(succeed, () => setProblem(Option.some("Open failed")));
            }}
          >{`Open ${name}`}</SmallButton>
          {drawSome(maybeCode, (code) => (
            <SmallButton
              emphasis="secondary"
              onPress={() => {
                clipboard.write(code).then(
                  () => {
                    setCopied(true);
                    succeed();
                  },
                  () => setProblem(Option.some("Copy failed")),
                );
              }}
            >
              {copied ? "Copied" : "Copy code"}
            </SmallButton>
          ))}
        </Actions>
        <YStack gap="1">
          <Dim>Status</Dim>
          <Value>Waiting for you to approve…</Value>
        </YStack>
        <Actions>{cancel}</Actions>
        {error}
      </>
    );
  }
  return (
    <>
      {fields}
      {declaration.inputs.map(({ name, input }) => {
        const label = connectorLabel(name);
        const maybeValue = Option.fromUndefinedOr(values.get(name));
        return input._tag === "Choice" ? (
          <ChoiceField
            key={name}
            name={label}
            value={Option.getOrElse(maybeValue, () => `Choose ${label.toLowerCase()}`)}
            maybeSelected={maybeValue}
            options={input.options.map((option) => ({ key: option, label: option }))}
            onChoose={(value) => updateInput(name, value)}
          />
        ) : (
          <YStack key={name} gap="1">
            <Dim>{label}</Dim>
            <TextField aria-label={label} value={Option.getOrElse(maybeValue, () => "")} onChangeText={(value: string) => updateInput(name, value)} />
          </YStack>
        );
      })}
      <Actions>
        <SmallButton
          emphasis="primary"
          onPress={() => {
            connect();
          }}
        >
          {title}
        </SmallButton>
        {cancel}
      </Actions>
      {error}
    </>
  );
}
