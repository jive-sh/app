import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { forgetDevice, loadDevices, renameDevice, signOutDevice, trustDevice, turnOffSessionAdmin, turnOnSessionAdmin, untrustDevice, type Device } from "../session";
import { failureOf, problemOf } from "../problem";
import { thisDeviceName } from "../thisDevice";
import { ErrorText, NotTrustedLabel, Text, TextField, TrustedLabel } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Setting, Switch, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddPhonePanel } from "./AddPhonePanel";
import { DeviceHistory } from "./DeviceHistory";
import { activeText, deviceDetail, deviceNameOf, momentText } from "./deviceTexts";
import { InstallAppPanel } from "./InstallAppPanel";
import { WEIGHT_STRONG, WEIGHT_TEXT } from "../theme/shape";

/** A name being typed for one device: `trust` trusts it under that name, `rename` only renames it. */
interface Editing {
  readonly deviceId: string;
  readonly change: "trust" | "rename";
  readonly name: string;
}

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly devices: ReadonlyArray<Device>; readonly at: number; readonly editing?: Editing; readonly problem?: string | undefined }
  | { readonly status: "failed"; readonly message: string };

/** Account, Sessions: the current device first, with the server deciding which device holds Session admin. */
export function SessionsPage({ checked, onLogOut }: { readonly checked: number; readonly onLogOut: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [openHistory, setOpenHistory] = useState<string | undefined>(undefined);
  const busy = useRef(false);
  const [working, setWorking] = useState<string>();
  const [forgetting, setForgetting] = useState<string>();
  useHoldRestart(working !== undefined || forgetting !== undefined || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async (keepDraft = false) => {
    try {
      const devices = await loadDevices();
      setState((previous) => {
        const editing = previous.status === "shown" ? previous.editing : undefined;
        return { status: "shown", devices, at: Date.now(), ...(keepDraft && editing !== undefined ? { editing } : {}) };
      });
      if (!devices.some(({ thisDevice, sessionAdmin }) => thisDevice && sessionAdmin)) setForgetting(undefined);
    } catch (cause) {
      const message = failureOf(cause);
      setState((previous) => keepDraft && previous.status === "shown" ? { ...previous, problem: message } : { status: "failed", message });
    }
  }, []);

  useEffect(() => {
    void refresh(true);
  }, [checked, refresh]);

  const change = useCallback(async (shown: Extract<State, { status: "shown" }>, deviceId: string, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(deviceId);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ ...shown, problem: problemOf(cause) });
    } finally {
      busy.current = false;
      setWorking(undefined);
    }
  }, [refresh]);

  const here = state.status === "shown" ? state.devices.find(({ thisDevice }) => thisDevice) : undefined;
  const canManage = here?.sessionAdmin === true;
  const rowOf = (shown: Extract<State, { status: "shown" }>, device: Device) => {
    const changeRow = (action: () => Promise<void>) => void change({ status: "shown", devices: shown.devices, at: shown.at }, device.deviceId, action);
    return (
      <DeviceRow
        key={device.deviceId}
        device={device}
        now={shown.at}
        onLogOut={onLogOut}
        canManage={canManage}
        forgetting={forgetting === device.deviceId}
        working={working === device.deviceId}
        editing={shown.editing?.deviceId === device.deviceId ? shown.editing : undefined}
        historyOpen={openHistory === device.deviceId}
        onHistory={() => setOpenHistory(openHistory === device.deviceId ? undefined : device.deviceId)}
        onEdit={(editing) => {
          setForgetting(undefined);
          setState({ status: "shown", devices: shown.devices, at: shown.at, ...(editing === undefined ? {} : { editing }) });
        }}
        onSave={(editing) => changeRow(() => editing.change === "trust"
          ? trustDevice({ deviceId: editing.deviceId, nickname: editing.name })
          : renameDevice({ deviceId: editing.deviceId, name: editing.name }))}
        onUntrust={() => changeRow(() => untrustDevice(device.deviceId))}
        onLogOutDevice={() => changeRow(() => signOutDevice(device.deviceId))}
        onSessionAdmin={() => changeRow(device.sessionAdmin ? () => turnOffSessionAdmin(device.deviceId) : turnOnSessionAdmin)}
        onForget={() => setForgetting(device.deviceId)}
        onCancelForget={() => setForgetting(undefined)}
        onConfirmForget={() => {
          setForgetting(undefined);
          changeRow(() => forgetDevice(device.deviceId));
        }}
      />
    );
  };

  return (
    <PageColumn>
      {state.status === "shown" && here !== undefined ? rowOf(state, here) : <ThisDeviceAlone onLogOut={onLogOut} />}
      {state.status === "loading" ? <Row items="center"><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" ? state.devices.filter(({ thisDevice }) => !thisDevice).map((device) => rowOf(state, device)) : null}
      {state.status === "shown" && state.problem !== undefined ? <Row><ErrorText mt="0">{state.problem}</ErrorText></Row> : null}
      {phoneApproval.supported ? null : <AddPhonePanel />}
      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageColumn>
  );
}

/** This device's row before the server has recorded it. */
function ThisDeviceAlone({ onLogOut }: { readonly onLogOut: () => void }) {
  return (
    <Row role="group" aria-label="This device">
      <RowTop>
        <RowName>{thisDeviceName}</RowName>
        <Tag>This device</Tag>
      </RowTop>
      <RowActions>
        <RowAction onPress={onLogOut}>Log out</RowAction>
      </RowActions>
    </Row>
  );
}

function DeviceRow(props: {
  readonly device: Device;
  readonly now: number;
  readonly editing: Editing | undefined;
  readonly historyOpen: boolean;
  readonly onLogOut: () => void;
  readonly canManage: boolean;
  readonly forgetting: boolean;
  readonly working: boolean;
  readonly onHistory: () => void;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
  readonly onLogOutDevice: () => void;
  readonly onSessionAdmin: () => void;
  readonly onForget: () => void;
  readonly onCancelForget: () => void;
  readonly onConfirmForget: () => void;
}) {
  const { device, editing } = props;
  const name = deviceNameOf(device);
  const active = activeText({ activeNow: device.activeNow, lastActiveAt: device.lastActiveAt, now: props.now });
  const detail = deviceDetail(device);
  const edit = (change: Editing["change"]) => props.onEdit({ deviceId: device.deviceId, change, name: device.name ?? "" });
  return (
    <Row role="group" aria-label={device.thisDevice ? "This device" : `Device ${name}`}>
      <RowTop>
        <RowName>{name}</RowName>
        {device.thisDevice ? <Tag>This device</Tag> : null}
        {!device.thisDevice && device.sessionAdmin ? <Tag>Session admin</Tag> : null}
        {device.trusted === undefined ? null : device.trusted ? <TrustedLabel>✓ Trusted</TrustedLabel> : <NotTrustedLabel self="center">⚠ Not trusted</NotTrustedLabel>}
        <YStack grow={1} />
        {active === undefined ? null : <Text fontSize={13} color={device.activeNow ? "color" : "muted-color"} fontWeight={device.activeNow ? WEIGHT_STRONG : WEIGHT_TEXT}>{active}</Text>}
      </RowTop>
      {detail === undefined ? null : <Dim>{detail}</Dim>}
      {device.sessionStartedAt === undefined ? null : <Dim>{`Started ${momentText(device.sessionStartedAt)}`}</Dim>}
      {device.thisDevice ? (
        <Setting name="Session admin">
          {props.working ? <Spinner color="color" /> : <Switch name="Session admin" on={device.sessionAdmin} onPress={props.onSessionAdmin} />}
        </Setting>
      ) : null}
      {editing !== undefined ? (
        <>
          <TextField aria-label={`Name for ${name}`} placeholder={name} value={editing.name} onChangeText={(typed: string) => props.onEdit({ ...editing, name: typed })} maxLength={80} />
          <RowActions>
            <RowAction onPress={() => props.onSave(editing)}>{editing.change === "trust" ? "Trust" : "Save"}</RowAction>
            <RowAction onPress={() => props.onEdit(undefined)}>Cancel</RowAction>
          </RowActions>
        </>
      ) : (
        <RowActions>
          {device.trusted === false ? <RowAction label={`Trust ${name}`} onPress={() => edit("trust")}>Trust</RowAction> : null}
          <RowAction label={`Rename ${name}`} onPress={() => edit("rename")}>Rename</RowAction>
          <RowAction label={`${props.historyOpen ? "Hide history" : "History"} of ${name}`} onPress={props.onHistory}>{props.historyOpen ? "Hide history" : "History"}</RowAction>
          {device.trusted === true ? <RowAction label={`Untrust ${name}`} onPress={props.onUntrust}>Untrust</RowAction> : null}
          {device.thisDevice ? <RowAction onPress={props.onLogOut}>Log out</RowAction> : null}
          {!device.thisDevice && props.canManage ? (
            <>
              <RowAction label={`Log out ${name}`} onPress={props.onLogOutDevice}>Log out</RowAction>
              {props.forgetting ? null : <RowAction label={`Forget ${name}`} onPress={props.onForget}>Forget</RowAction>}
            </>
          ) : null}
        </RowActions>
      )}
      {device.thisDevice && editing !== undefined ? <RowActions><RowAction onPress={props.onLogOut}>Log out</RowAction></RowActions> : null}
      {!device.thisDevice && props.canManage && props.forgetting ? (
        <>
          <Text>{`Forget ${name}?`}</Text>
          <RowActions>
            <RowAction label={`Confirm forget ${name}`} onPress={props.onConfirmForget}>Forget</RowAction>
            <RowAction onPress={props.onCancelForget}>Cancel</RowAction>
          </RowActions>
        </>
      ) : null}
      {props.historyOpen ? <DeviceHistory deviceId={device.deviceId} /> : null}
    </Row>
  );
}
