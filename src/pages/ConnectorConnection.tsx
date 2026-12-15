import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import type { RequestedResource } from "../connectorResources";
import { connectionOf, connectorApprovalUrl, connectorForm, connectorLabel, signInInputs, signInRefusal, type ConnectorConnectDeclaration, type ConnectorSignInResult, type WaitingForConnector } from "../connectorSignIn";
import { connectorSignIn, useConnectorRequestWarning, type ConnectorAccount } from "../organizationConnectorsData";
import { useOrganizationUsers } from "../organizationUsersData";
import { useLiveSession } from "../liveQueries";
import { sessionIsCurrent } from "../sessionState";
import { onForeground } from "../foreground";
import type { Organization } from "../session";
import { Problem, failureOf } from "../problem";
import { ActionButton, Actions, ErrorText, TextField, Value } from "../theme/components";
import { CheckboxRow, Dim, RowName } from "../theme/rows";
import { BORDER_WIDTH, RADIUS_CONTROL } from "../theme/shape";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorField } from "./ConnectorField";

type State =
  | { readonly status: "form" }
  | { readonly status: "starting" }
  | { readonly status: "waiting"; readonly request: WaitingForConnector };

interface ConnectionProps {
  readonly organization: Pick<Organization, "name" | "convexServer">;
  readonly mount: string;
  readonly name: string;
  readonly declaration: ConnectorConnectDeclaration;
  /** The resource types the new credential is asked for, which the connection then has. */
  readonly requested: ReadonlyArray<RequestedResource>;
  readonly account?: Pick<ConnectorAccount, "connectionId" | "accountName">;
  readonly warningShown?: boolean;
  readonly fields: ReactNode;
  readonly onConnected: (connectionId: string) => void;
  readonly cancelLabel: string;
  readonly onProgress?: (inProgress: boolean) => void;
  readonly onCancel: () => void;
  /** Starts the sign-in when shown, with no tap, for a connector whose sign-in asks nothing. */
  readonly startAtOnce?: boolean;
}

export function ConnectorConnection(props: ConnectionProps) {
  const { organization, mount, name, account, declaration, requested } = props;
  const session = useLiveSession();
  const selection = JSON.stringify({
    organization: organization.name, address: organization.convexServer?.url, mount, name, declaration,
    connection: account?.connectionId, account: account?.accountName, requested,
  });
  const [initial] = useState({ selection, session });
  if (!session || session !== initial.session || selection !== initial.selection) return <>
    <ErrorText mt="0" text="left">Connection changed. Start again.</ErrorText>
    <Actions><ActionButton emphasis="secondary" size="small" onPress={props.onCancel}>{props.cancelLabel}</ActionButton></Actions>
  </>;
  const form = connectorForm({ declaration, requested });
  return form.registration.status === "available"
    ? <OwnerConnection {...props} form={form} session={session} />
    : <SignIn {...props} form={form} session={session} />;
}

type SignInProps = ConnectionProps & { readonly form: ReturnType<typeof connectorForm>; readonly session: string };

/** The organization checks authority at use. A cached connector listing alone can't keep a consent form open. */
function OwnerConnection(props: SignInProps) {
  const { organization, mount, requested, warningShown } = props;
  const users = useOrganizationUsers(organization.name);
  const owner = users.status === "success" && users.data.role === "owner";
  const warning = useConnectorRequestWarning({ organization, mount, requested: owner ? requested : undefined });
  if (!owner || warning.status !== "success" || !warning.data.warning.trim()) return <>
    {users.status === "pending" || (owner && warning.status === "pending") ? <Spinner color="color" self="flex-start" />
      : <ErrorText mt="0" text="left">{users.status === "success" && !owner ? "Owners only" : "Sign-in unavailable"}</ErrorText>}
    <Actions><ActionButton emphasis="secondary" size="small" onPress={props.onCancel}>{props.cancelLabel}</ActionButton></Actions>
  </>;
  return <>
    {warningShown ? null : <Value>{warning.data.warning}</Value>}
    <SignIn key={warning.data.warning} {...props} />
  </>;
}

function SignIn({ organization, mount, name, account, declaration, requested, fields, cancelLabel, onConnected, onProgress, onCancel, startAtOnce, form, session }: SignInProps) {
  const [state, setState] = useState<State>({ status: "form" });
  const [register, setRegister] = useState(false);
  const submitting = useRef(false);
  const activeForm = useRef(true);
  useEffect(() => {
    activeForm.current = true;
    return () => { activeForm.current = false; };
  }, []);
  const [values, setValues] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [problem, setProblem] = useState<string>();
  useHoldRestart(register || state.status !== "form" || [...values.values()].some((value) => value !== ""));
  const request = state.status === "waiting" ? state.request : undefined;
  const signIn = useMemo(() => connectorSignIn({ organization, mount }), [organization.name, organization.convexServer?.url, mount]);

  const fail = (message: string) => {
    submitting.current = false;
    setRegister(false);
    setProblem(message);
    setState({ status: "form" });
    onProgress?.(false);
  };
  const applyReply = (reply: ConnectorSignInResult) => {
    switch (reply.status) {
      case "waiting":
        if (reply.step.kind !== declaration.steps[0].kind || !reply.requestId ||
            (request !== undefined && request.requestId !== reply.requestId)) throw new Problem("Invalid sign-in step");
        connectorApprovalUrl(reply.step);
        setState({ status: "waiting", request: reply });
        break;
      case "completed":
        if (register && request === undefined) return fail("Host approval unconfirmed. Start again.");
        if (form.registration.status === "available") {
          if (!connectionOf({ mount, connectionId: reply.step.connectionId })) return fail("Connection unconfirmed. Start again.");
          if (account !== undefined && account.connectionId !== reply.step.connectionId) {
            return fail(register ? `Different account approved. Check ${organization.name}’s key on ${name}.` : "Different account approved. Check the connection.");
          }
        }
        onConnected(reply.step.connectionId);
        break;
      case "refused":
        fail(signInRefusal({ reason: reply.reason, name }));
        break;
    }
  };
  const applyPoll = useEffectEvent((reply: ConnectorSignInResult) => {
    try { applyReply(reply); } catch (cause) { fail(failureOf(cause)); }
  });
  const expire = useEffectEvent(() => fail("Expired"));
  const ended = useEffectEvent(() => fail("Session changed. Start again."));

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
        if (!await sessionIsCurrent(session)) { if (active) ended(); return; }
        if (!active) return;
        const reply = await signIn.poll(request);
        const current = await sessionIsCurrent(session);
        if (active) {
          setRetrying(false);
          if (current) applyPoll(reply);
          else ended();
        }
      } catch {
        if (active) { setRetrying(true); wait(); }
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
  }, [request, signIn, session]);

  const updateInput = (name: string, value: string) => {
    setValues((before) => new Map(before).set(name, value));
    setProblem(undefined);
  };
  const connect = async () => {
    if (submitting.current) return;
    const inputs = signInInputs({ form, values, register });
    if (inputs === undefined) { setProblem("Required"); return; }
    submitting.current = true;
    setProblem(undefined);
    setCopied(false);
    setRetrying(false);
    setState({ status: "starting" });
    onProgress?.(true);
    try {
      const signedIn = await sessionIsCurrent(session);
      if (!activeForm.current) return;
      if (!signedIn) return fail("Session changed. Start again.");
      if (register && account !== undefined && !connectionOf({ mount, connectionId: account.connectionId })) {
        return fail("Connection changed. Start again.");
      }
      const reply = await signIn.start({
        inputs, requested,
        ...(register && account !== undefined ? { expectedConnectionId: account.connectionId } : {}),
      });
      const current = await sessionIsCurrent(session);
      if (!activeForm.current) return;
      if (!current) return fail("Session changed. Start again.");
      applyReply(reply);
    } catch (cause) { if (activeForm.current) fail(failureOf(cause)); }
  };
  useEffect(() => {
    if (startAtOnce && form.fields.length === 0 && form.registration.status !== "available") void connect();
    // Once, when shown.
  }, []);
  const error = problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>;
  const cancel = <ActionButton emphasis="secondary" size="small" onPress={onCancel}>{cancelLabel}</ActionButton>;
  const title = `Connect ${name}`;
  const unavailable = form.registration.status === "unavailable"
    ? <Dim>{`This connection can’t register ${organization.name}’s SSH key.`}</Dim> : null;
  const hostAccount = account?.accountName ? `${name} account ${account.accountName}` : `${name} account you want to connect`;
  const recipient = account === undefined ? `The ${name} account you approve` : `Only the selected ${name} account`;
  const approval = `${recipient} receives ${organization.name}’s public key for SSH authentication and commit signing if it’s missing.`;
  if (state.status === "starting") return <><RowName>{title}</RowName><Spinner color="color" self="flex-start" /></>;
  if (state.status === "waiting") {
    const { step } = state.request;
    const code = step.kind === "device-code" && step.userCode !== "" ? step.userCode : undefined;
    return <>
      <RowName>{title}</RowName>
      {unavailable}
      {register ? <Value>{`Approve on the ${hostAccount}. ${approval}`}</Value> : null}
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
      <YStack gap="1"><Dim>Status</Dim><Value>{retrying ? "Couldn’t check approval. Retrying…" : "Waiting for you to approve…"}</Value></YStack>
      <Actions>{cancel}</Actions>
      {error}
    </>;
  }
  return <>
    {fields}
    {form.fields.map(({ name, input }) => {
      const label = connectorLabel(name);
      const value = values.get(name);
      return input._tag === "Choice" ? <ConnectorField key={name} name={label} value={value || `Choose ${label.toLowerCase()}`} selected={value}
        options={input.options.map((option) => ({ key: option, label: option }))} onChoose={(value) => updateInput(name, value)} />
        : <YStack key={name} gap="1"><Dim>{label}</Dim><TextField aria-label={label} value={value ?? ""} onChangeText={(value) => updateInput(name, value)} /></YStack>;
    })}
    {unavailable}
    {form.registration.status === "available" ? <YStack gap="2">
      <RowName>{`Register ${organization.name}’s SSH key`}</RowName>
      {account?.accountName ? <Dim>{`Selected ${name} account · ${account.accountName}`}</Dim> : null}
      <Value>{approval}</Value>
      <CheckboxRow name={form.registration.approval} checked={register} onPress={() => {
        setRegister(!register);
        setProblem(undefined);
      }} />
    </YStack> : null}
    <Actions><ActionButton emphasis="primary" size="small" onPress={() => void connect()}>
      {form.registration.status === "available" && !register ? "Connect without registering" : title}
    </ActionButton>{cancel}</Actions>
    {error}
  </>;
}
