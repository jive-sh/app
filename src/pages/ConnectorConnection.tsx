import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { connectorApprovalUrl, connectorInputs, connectorLabel, type ConnectorConnectDeclaration, type ConnectorSignInResult, type WaitingForConnector } from "../connectorSignIn";
import { connectorSignIn } from "../organizationConnectorsData";
import { onForeground } from "../foreground";
import type { Organization } from "../session";
import { Problem, failureOf } from "../problem";
import { ActionButton, Actions, ErrorText, TextField, Value } from "../theme/components";
import { Dim, RowName } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL } from "../theme/shape";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorField } from "./ConnectorField";

type State =
  | { readonly status: "form" }
  | { readonly status: "starting" }
  | { readonly status: "waiting"; readonly request: WaitingForConnector };

/** Where a connector stands in a chain of sign-ins run one after another on one screen. */
export type ChainedSignIn = { readonly name: string; readonly state: "connected" | "waiting" | "next" };

export function ConnectorConnection({ organization, mount, name, declaration, fields, cancelLabel, onConnected, onProgress, onCancel, chain, startAtOnce = false }: {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly name: string;
  readonly declaration: ConnectorConnectDeclaration;
  readonly fields: ReactNode;
  readonly onConnected: (connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onProgress?: (inProgress: boolean) => void;
  readonly onCancel: () => void;
  /** Every connector of the chain this sign-in is one of, this one included, in order; each shows its state here. */
  readonly chain?: ReadonlyArray<ChainedSignIn>;
  /** Starts the sign-in when shown, with no tap, for a connector whose sign-in asks nothing. */
  readonly startAtOnce?: boolean;
}) {
  const [state, setState] = useState<State>({ status: "form" });
  const [values, setValues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(state.status !== "form" || [...values.values()].some((value) => value !== ""));
  const request = state.status === "waiting" ? state.request : undefined;
  const signIn = useMemo(() => connectorSignIn({ organization, mount }), [organization, mount]);

  const fail = (message: string) => {
    setProblem(message);
    setState({ status: "form" });
    onProgress?.(false);
  };
  const applyReply = (reply: ConnectorSignInResult) => {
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
        fail(reply.reason === "expired" ? "Expired"
          : reply.reason === "denied" ? "Denied"
            : reply.reason === "additional accounts are unavailable until activated for this organization" ? "Additional accounts aren’t enabled for this organization"
              : reply.reason.includes("couldn't start authorization") ? `Couldn’t start ${name} sign-in. Try again.`
                : "Not allowed");
        break;
    }
  };
  const applyPoll = useEffectEvent((reply: ConnectorSignInResult) => {
    try { applyReply(reply); } catch (cause) { fail(failureOf(cause)); }
  });
  const expire = useEffectEvent(() => fail("Expired"));

  useEffect(() => {
    if (request === undefined) return;
    let active = true;
    let polling = false;
    let timer: ReturnType<typeof setTimeout>;
    const end = () => {
      active = false;
      clearTimeout(timer);
      expire();
    };
    const check = async () => {
      if (!active || polling) return;
      clearTimeout(timer);
      if (Date.now() >= request.step.expiresAt) return end();
      polling = true;
      try {
        const reply = await signIn.poll(request);
        if (active) applyPoll(reply);
      } catch {
        if (active) wait();
      } finally {
        polling = false;
      }
    };
    const wait = () => {
      timer = setTimeout(() => void check(), Math.max(0, Math.min(request.step.pollAfterMs, request.step.expiresAt - Date.now())));
    };
    wait();
    const deadline = setTimeout(end, Math.max(0, request.step.expiresAt - Date.now()));
    const stopForeground = onForeground(() => void check());
    return () => { active = false; clearTimeout(timer); clearTimeout(deadline); stopForeground(); };
  }, [request, signIn]);

  const updateInput = (name: string, value: string) => {
    setValues((before) => new Map(before).set(name, value));
    setProblem(undefined);
  };
  const connect = async () => {
    const inputs = connectorInputs(declaration.inputs, values);
    if (inputs === undefined) { setProblem("Required"); return; }
    setProblem(undefined);
    setCopied(false);
    setState({ status: "starting" });
    onProgress?.(true);
    try { applyReply(await signIn.start(inputs)); } catch (cause) { fail(failureOf(cause)); }
  };
  useEffect(() => {
    if (startAtOnce && declaration.inputs.length === 0) void connect();
    // Once, when shown: a chain moves to its next connector by showing a new one.
  }, []);
  const error = problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>;
  const chained = chain === undefined || chain.length < 2 ? null : chain.map((entry) => <YStack key={entry.name} gap="1">
    <Dim>{entry.name}</Dim>
    <Value>{entry.state === "connected" ? "✓ Connected" : entry.state === "waiting" ? "Waiting for you to approve…" : "Next"}</Value>
  </YStack>);
  const cancel = <ActionButton emphasis="secondary" size="small" onPress={onCancel}>{cancelLabel}</ActionButton>;
  const title = `Connect ${name}`;
  if (state.status === "starting") return <><RowName>{title}</RowName>{chained}<Spinner color="color" self="flex-start" /></>;
  if (state.status === "waiting") {
    const { step } = state.request;
    const code = step.kind === "device-code" && step.userCode !== "" ? step.userCode : undefined;
    return <>
      <RowName>{title}</RowName>
      {chained}
      {code === undefined ? null : <YStack borderWidth={BORDER_WIDTH} rounded={RADIUS_CONTROL} borderStyle="dashed" borderColor="border-color" items="center" p="3">
        <Value fontSize={24} letterSpacing={3}>{code}</Value>
      </YStack>}
      <Actions>
        <ActionButton emphasis="primary" size="small" onPress={() => {
          void Linking.openURL(connectorApprovalUrl(step)).then(() => setProblem(undefined), () => setProblem("Open failed"));
        }}>{`Open ${name}`}</ActionButton>
        {code === undefined ? null : <ActionButton emphasis="secondary" size="small" onPress={() => {
          void clipboard.write(code).then(() => { setCopied(true); setProblem(undefined); }, () => setProblem("Copy failed"));
        }}>{copied ? "Copied" : "Copy code"}</ActionButton>}
      </Actions>
      {chained === null ? <YStack gap="1"><Dim>Status</Dim><Value>Waiting for you to approve…</Value></YStack> : null}
      <Actions>{cancel}</Actions>
      {error}
    </>;
  }
  return <>
    {fields}
    {declaration.inputs.map(({ name, input }) => {
      const label = connectorLabel(name);
      const value = values.get(name);
      return input._tag === "Choice" ? <ConnectorField key={name} name={label} value={value || `Choose ${label.toLowerCase()}`} selected={value}
        options={input.options.map((option) => ({ key: option, label: option }))} onChoose={(value) => updateInput(name, value)} />
        : <YStack key={name} gap="1"><Dim>{label}</Dim><TextField aria-label={label} value={value ?? ""} onChangeText={(value) => updateInput(name, value)} /></YStack>;
    })}
    <Actions><ActionButton emphasis="primary" size="small" onPress={() => void connect()}>{title}</ActionButton>{cancel}</Actions>
    {error}
  </>;
}
