import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { loadDevices, renameDevice, signOutDevice, trustDevice, turnOffRemoteApproval, untrustDevice, type Device } from "../session";
import { failureOf, problemOf } from "../problem";
import { thisDeviceName } from "../thisDevice";
import { ErrorText, NotTrustedLabel, Text, TextField, TrustedLabel } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Setting, Switch, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddPhonePanel } from "./AddPhonePanel";
import { DeviceHistory } from "./DeviceHistory";
import { activeText, deviceDetail, deviceNameOf } from "./deviceTexts";
import { InstallAppPanel } from "./InstallAppPanel";
import { RemoteApprovalSetting } from "./RemoteApprovalSetting";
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

/**
 * Account, Linked Devices: a row for each device signed in to the account (`linkedDevices:list`), this one first with its
 * Remote approval and Sign out. A row has the device's name, whether it is in use (● or ○ and words), for a
 * computer ✓ Trusted or ⚠ Not trusted, its key name (three words from its public key, which a copied name can't fake),
 * and Rename, History, Trust and Sign out. Trust is a label on a computer's later sign-in requests; every sign-in still asks for the
 * passkey. On the website, Add a phone and the app's install link end the page.
 */
export function LinkedDevicesPage({ onSignOut }: { readonly onSignOut: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [openHistory, setOpenHistory] = useState<string | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  useHoldRestart(changing || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async () => {
    try {
      setState({ status: "shown", devices: await loadDevices(), at: Date.now() });
    } catch (cause) {
      setState({ status: "failed", message: failureOf(cause) });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const change = useCallback(async (shown: Extract<State, { status: "shown" }>, action: () => Promise<void>) => {
    setChanging(true);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ ...shown, problem: problemOf(cause) });
    } finally {
      setChanging(false);
    }
  }, [refresh]);

  const here = state.status === "shown" ? state.devices.find(({ thisDevice }) => thisDevice) : undefined;
  const rowOf = (shown: Extract<State, { status: "shown" }>, device: Device) => (
    <DeviceRow
      key={device.deviceId}
      device={device}
      now={shown.at}
      onSignOut={onSignOut}
      editing={shown.editing?.deviceId === device.deviceId ? shown.editing : undefined}
      historyOpen={openHistory === device.deviceId}
      onHistory={() => setOpenHistory(openHistory === device.deviceId ? undefined : device.deviceId)}
      onEdit={(editing) => setState({ status: "shown", devices: shown.devices, at: shown.at, ...(editing === undefined ? {} : { editing }) })}
      onSave={(editing) => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => editing.change === "trust"
        ? trustDevice({ deviceId: editing.deviceId, nickname: editing.name })
        : renameDevice({ deviceId: editing.deviceId, name: editing.name }))}
      onUntrust={() => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => untrustDevice(device.deviceId))}
      onSignOutDevice={() => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => signOutDevice(device.deviceId))}
      onTurnOffRemoteApproval={() => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => turnOffRemoteApproval(device.deviceId))}
    />
  );

  return (
    <PageColumn>
      {state.status === "shown" && here !== undefined ? rowOf(state, here) : <ThisDeviceAlone onSignOut={onSignOut} />}
      {state.status === "loading" ? <Row items="center"><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" ? state.devices.filter(({ thisDevice }) => !thisDevice).map((device) => rowOf(state, device)) : null}
      {state.status === "shown" && state.problem !== undefined ? <Row><ErrorText mt="0">{state.problem}</ErrorText></Row> : null}
      {phoneApproval.supported ? null : <AddPhonePanel />}
      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageColumn>
  );
}

/** This device's Remote approval, which only it can turn on. */
function ThisDeviceSettings({ device }: { readonly device: Device }) {
  return phoneApproval.supported ? <RemoteApprovalSetting deviceId={device.deviceId} registered={device.remoteApproval === "on"} /> : null;
}

/** This device's row while the server's list isn't there, or doesn't hold it yet: its settings and Sign out never wait for it. */
function ThisDeviceAlone({ onSignOut }: { readonly onSignOut: () => void }) {
  return (
    <Row role="group" aria-label="This device">
      <RowTop>
        <RowName>{thisDeviceName}</RowName>
        <Tag>This device</Tag>
      </RowTop>
      <RowActions>
        <RowAction onPress={onSignOut}>Sign out</RowAction>
      </RowActions>
    </Row>
  );
}

function DeviceRow(props: {
  readonly device: Device;
  readonly now: number;
  readonly editing: Editing | undefined;
  readonly historyOpen: boolean;
  readonly onSignOut: () => void;
  readonly onHistory: () => void;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
  readonly onSignOutDevice: () => void;
  readonly onTurnOffRemoteApproval: () => void;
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
        {device.trusted === undefined ? null : device.trusted ? <TrustedLabel>✓ Trusted</TrustedLabel> : <NotTrustedLabel self="center">⚠ Not trusted</NotTrustedLabel>}
        <YStack grow={1} />
        {active === undefined ? null : <Text fontSize={13} color={device.activeNow ? "color" : "muted-color"} fontWeight={device.activeNow ? WEIGHT_STRONG : WEIGHT_TEXT}>{active}</Text>}
      </RowTop>
      {detail === undefined ? null : <Dim>{detail}</Dim>}
      {device.thisDevice ? <ThisDeviceSettings device={device} /> : <OtherRemoteApproval name={name} remoteApproval={device.remoteApproval} onTurnOff={props.onTurnOffRemoteApproval} />}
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
          {device.thisDevice ? <RowAction onPress={props.onSignOut}>Sign out</RowAction>
            : device.signedIn ? <RowAction label={`Sign out ${name}`} onPress={props.onSignOutDevice}>Sign out</RowAction> : null}
        </RowActions>
      )}
      {props.historyOpen ? <DeviceHistory deviceId={device.deviceId} /> : null}
    </Row>
  );
}

/** Another device's Remote approval: any device may turn it off, only itself on. A device that can't receive requests has none. */
function OtherRemoteApproval({ name, remoteApproval, onTurnOff }: { readonly name: string; readonly remoteApproval: Device["remoteApproval"]; readonly onTurnOff: () => void }) {
  if (remoteApproval === undefined) return null;
  return (
    <>
      <Setting name="Remote approval">{remoteApproval === "on" ? <Switch name={`Remote approval of ${name}`} on onPress={onTurnOff} /> : <Text fontSize={14}>Off</Text>}</Setting>
    </>
  );
}
