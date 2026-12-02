import { api } from "@jive-sh/server-client";
import { useRef, useState } from "react";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { forgetDevice, renameDevice, signOutDevice, trustDevice, turnOffSessionAdmin, turnOnSessionAdmin, untrustDevice, type Device } from "../session";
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

/** Account, Sessions: the current device first, with the server deciding which device holds Session admin. */
export function SessionsPage({ onLogOut }: { readonly onLogOut: () => void }) {
  const token = useLiveSession();
  const query = useLiveQuery(api.linkedDevices.list, token === undefined ? "skip" : { sessionToken: token });
  const devices = query.status === "success" ? query.data.devices : [];
  const [openHistory, setOpenHistory] = useState<string>();
  const [editing, setEditing] = useState<Editing>();
  const busy = useRef(false);
  const [working, setWorking] = useState<string>();
  const [forgetting, setForgetting] = useState<string>();
  const [problem, setProblem] = useState<string>();
  useHoldRestart(working !== undefined || forgetting !== undefined || editing !== undefined);

  const change = async (deviceId: string, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(deviceId);
    setProblem(undefined);
    try {
      await action();
      setEditing((draft) => draft?.deviceId === deviceId ? undefined : draft);
    } catch (cause) {
      setProblem(problemOf(cause));
    } finally {
      busy.current = false;
      setWorking(undefined);
    }
  };

  const here = devices.find(({ thisDevice }) => thisDevice);
  const canManage = here?.sessionAdmin === true;
  const rowOf = (device: Device) => {
    const changeRow = (action: () => Promise<void>) => void change(device.deviceId, action);
    return (
      <DeviceRow
        key={device.deviceId}
        device={device}
        now={Date.now()}
        onLogOut={onLogOut}
        canManage={canManage}
        forgetting={forgetting === device.deviceId}
        working={working === device.deviceId}
        editing={editing?.deviceId === device.deviceId ? editing : undefined}
        historyOpen={openHistory === device.deviceId}
        onHistory={() => setOpenHistory(openHistory === device.deviceId ? undefined : device.deviceId)}
        onEdit={(draft) => {
          setForgetting(undefined);
          setEditing(draft);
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
      {here === undefined ? <ThisDeviceAlone onLogOut={onLogOut} /> : rowOf(here)}
      {query.status === "pending" ? <Row items="center"><Spinner color="color" /></Row> : null}
      {query.status === "error" ? <Row><ErrorText mt="0">{failureOf(query.error)}</ErrorText></Row> : null}
      {devices.filter(({ thisDevice }) => !thisDevice).map(rowOf)}
      {problem === undefined ? null : <Row><ErrorText mt="0">{problem}</ErrorText></Row>}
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
