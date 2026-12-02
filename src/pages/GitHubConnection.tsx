import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { clipboard } from "../clipboard";
import { onForeground } from "../foreground";
import { disconnectGitHub, pollGitHub, startGitHub, type GitHubDeviceRequest } from "../organizationGitHub";
import { failureOf } from "../problem";
import { ErrorText, Value } from "../theme/components";
import { Fact, Row, RowAction, RowActions } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "idle"; readonly error?: string }
  | { readonly status: "working" }
  | { readonly status: "disconnect" }
  | { readonly status: "waiting"; readonly request: GitHubDeviceRequest };

export function GitHubConnection({ name, connected, canConnect, onChanged }: {
  readonly name: string;
  readonly connected: boolean;
  readonly canConnect: boolean;
  readonly onChanged: () => void;
}) {
  const [state, setState] = useState<State>({ status: "idle" });
  const [copied, setCopied] = useState(false);
  const [controlError, setControlError] = useState<string>();
  useHoldRestart(state.status !== "idle");
  const request = state.status === "waiting" ? state.request : undefined;

  const failed = (cause: unknown) => setState({ status: "idle", error: failureOf(cause) });
  useEffect(() => {
    if (request === undefined) return;
    let active = true;
    let polling = false;
    let delay = request.pollAfterMs;
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      setState({ status: "idle", error: "Expired" });
    };
    const check = async () => {
      if (!active || polling) return;
      clearTimeout(timer);
      if (Date.now() >= request.expiresAt) return expire();
      polling = true;
      try {
        const reply = await pollGitHub(request.requestId);
        if (!active) return;
        if (reply.status === "pending") {
          delay = reply.pollAfterMs;
          return wait();
        }
        active = false;
        if (reply.status === "connected") {
          setState({ status: "idle" });
          onChanged();
        } else {
          const error = reply.status === "denied" ? "Denied" : reply.status === "expired" ? "Expired" : "Not allowed";
          setState({ status: "idle", error });
        }
      } catch {
        if (active) wait();
      } finally {
        polling = false;
      }
    };
    const wait = () => {
      timer = setTimeout(() => void check(), Math.max(0, Math.min(delay, request.expiresAt - Date.now())));
    };
    wait();
    const deadline = setTimeout(expire, Math.max(0, request.expiresAt - Date.now()));
    const stopForeground = onForeground(() => void check());
    return () => { active = false; clearTimeout(timer); clearTimeout(deadline); stopForeground(); };
  }, [onChanged, request]);

  const connect = async () => {
    setControlError(undefined);
    setCopied(false);
    setState({ status: "working" });
    try {
      setState({ status: "waiting", request: await startGitHub(name) });
    } catch (cause) {
      failed(cause);
    }
  };

  const disconnect = async () => {
    setState({ status: "working" });
    try {
      await disconnectGitHub(name);
      setState({ status: "idle" });
      onChanged();
    } catch (cause) {
      failed(cause);
    }
  };

  if (state.status === "working") return <Row><Spinner color="color" self="flex-start" /></Row>;
  if (state.status === "waiting") return (
    <>
      <Fact name="GitHub code"><Value>{state.request.userCode}</Value></Fact>
      <Row>
        <RowActions>
          <RowAction onPress={() => void clipboard.write(state.request.userCode).then(() => { setCopied(true); setControlError(undefined); }, () => setControlError("Copy failed"))}>{copied ? "Copied" : "Copy"}</RowAction>
          <RowAction onPress={() => void Linking.openURL(state.request.verificationUrl).catch(() => setControlError("Open failed"))}>Open GitHub</RowAction>
          <RowAction onPress={() => setState({ status: "idle" })}>Cancel</RowAction>
        </RowActions>
        {controlError === undefined ? null : <ErrorText mt="0" text="left">{controlError}</ErrorText>}
      </Row>
    </>
  );
  if (state.status === "disconnect") return (
    <Row>
      <RowActions>
        <RowAction label="Confirm disconnect GitHub" onPress={() => void disconnect()}>Disconnect</RowAction>
        <RowAction onPress={() => setState({ status: "idle" })}>Cancel</RowAction>
      </RowActions>
    </Row>
  );
  if (!connected && !canConnect && state.error === undefined) return null;
  return (
    <Row>
      <RowActions>
        {connected ? <RowAction label="Disconnect GitHub" onPress={() => setState({ status: "disconnect" })}>Disconnect</RowAction>
          : canConnect ? <RowAction label="Connect GitHub" onPress={() => void connect()}>Connect</RowAction> : null}
      </RowActions>
      {state.error === undefined ? null : <ErrorText mt="0" text="left">{state.error}</ErrorText>}
    </Row>
  );
}
