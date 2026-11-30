import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { loadDevices, messageOf, renameDevice, trustDevice, untrustDevice, type Account, type Device } from "../session";
import { thisDeviceName } from "../thisDevice";
import { ErrorText, NotTrustedLabel, Text, TextField, TrustedLabel } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Setting, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddPhonePanel } from "./AddPhonePanel";
import { DeviceHistory } from "./DeviceHistory";
import { activeText, deviceDetail, deviceNameOf } from "./deviceTexts";
import { InstallAppPanel } from "./InstallAppPanel";
import { RemoteApprovalSetting } from "./RemoteApprovalSetting";

/** A name being typed for one device: `trust` trusts it under that name, `rename` only renames it. */
interface Editing {
  readonly deviceId: string;
  readonly change: "trust" | "rename";
  readonly name: string;
}

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly devices: ReadonlyArray<Device>; readonly at: number; readonly editing?: Editing; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * Account, Linked Devices: a row for each device signed in to the account (`linkedDevices:list`), this one first with who
 * is signed in, its own settings and Sign out. A row has the device's name, whether it is in use (● or ○ and words), for a
 * computer ✓ Trusted or ⚠ Not trusted, its key name (three words from its public key, which a copied name can't fake),
 * and Rename, History and Trust. Trust is a label on a computer's later sign-in requests; every sign-in still asks for the
 * passkey. On the website, Add a phone and the app's install link end the page.
 */
export function LinkedDevicesPage({ account, onSignOut }: { readonly account: Account; readonly onSignOut: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [openHistory, setOpenHistory] = useState<string | undefined>(undefined);
  const [changing, setChanging] = useState(false);
  useHoldRestart(changing || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async () => {
    try {
      setState({ status: "shown", devices: await loadDevices(), at: Date.now() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read your devices: ${messageOf(cause)}` });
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
      setState({ ...shown, problem: messageOf(cause) });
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
      account={account}
      onSignOut={onSignOut}
      editing={shown.editing?.deviceId === device.deviceId ? shown.editing : undefined}
      historyOpen={openHistory === device.deviceId}
      onHistory={() => setOpenHistory(openHistory === device.deviceId ? undefined : device.deviceId)}
      onEdit={(editing) => setState({ status: "shown", devices: shown.devices, at: shown.at, ...(editing === undefined ? {} : { editing }) })}
      onSave={(editing) => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => editing.change === "trust"
        ? trustDevice({ deviceId: editing.deviceId, nickname: editing.name })
        : renameDevice({ deviceId: editing.deviceId, name: editing.name }))}
      onUntrust={() => void change({ status: "shown", devices: shown.devices, at: shown.at }, () => untrustDevice(device.deviceId))}
    />
  );

  return (
    <PageColumn>
      {state.status === "shown" && here !== undefined ? rowOf(state, here) : <ThisDeviceAlone account={account} onSignOut={onSignOut} />}
      {state.status === "loading" ? <Row items="center"><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" ? state.devices.filter(({ thisDevice }) => !thisDevice).map((device) => rowOf(state, device)) : null}
      {state.status === "shown" && state.problem !== undefined ? <Row><ErrorText mt="0">{state.problem}</ErrorText></Row> : null}
      {phoneApproval.supported ? null : <AddPhonePanel />}
      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageColumn>
  );
}

/**
 * What belongs to this device itself: who is signed in on it and Remote approval. `registered` is whether the server
 * sends it requests; Remote approval isn't drawn until that is known.
 */
function ThisDeviceSettings({ account, registered }: { readonly account: Account; readonly registered: boolean | undefined }) {
  return (
    <>
      <Dim aria-label="Signed in as">Signed in as {account.username}</Dim>
      {phoneApproval.supported && registered !== undefined ? <RemoteApprovalSetting registered={registered} /> : null}
    </>
  );
}

/** This device's row while the server's list isn't there, or doesn't hold it yet: its settings and Sign out never wait for it. */
function ThisDeviceAlone({ account, onSignOut }: { readonly account: Account; readonly onSignOut: () => void }) {
  return (
    <Row role="group" aria-label="This device">
      <RowTop>
        <RowName>{thisDeviceName}</RowName>
        <Tag>This device</Tag>
      </RowTop>
      <ThisDeviceSettings account={account} registered={undefined} />
      <RowActions>
        <RowAction onPress={onSignOut}>Sign out</RowAction>
      </RowActions>
    </Row>
  );
}

function DeviceRow(props: {
  readonly device: Device;
  readonly now: number;
  readonly account: Account;
  readonly editing: Editing | undefined;
  readonly historyOpen: boolean;
  readonly onSignOut: () => void;
  readonly onHistory: () => void;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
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
        {active === undefined ? null : <Text fontSize={13} color={device.activeNow ? "color" : "muted-color"} fontWeight={device.activeNow ? "700" : "400"}>{active}</Text>}
      </RowTop>
      {detail === undefined ? null : <Dim>{detail}</Dim>}
      {device.thisDevice ? <ThisDeviceSettings account={props.account} registered={device.remoteApproval === "on"} /> : <OtherRemoteApproval remoteApproval={device.remoteApproval} />}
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
          {device.thisDevice ? <RowAction onPress={props.onSignOut}>Sign out</RowAction> : null}
        </RowActions>
      )}
      {props.historyOpen ? <DeviceHistory deviceId={device.deviceId} /> : null}
    </Row>
  );
}

/** Another device's Remote approval, in words; a device that can't receive requests has none. */
function OtherRemoteApproval({ remoteApproval }: { readonly remoteApproval: Device["remoteApproval"] }) {
  if (remoteApproval === undefined) return null;
  return (
    <>
      <Setting name="Remote approval"><Text fontSize={14}>{remoteApproval === "on" ? "On" : "Off"}</Text></Setting>
      {remoteApproval === "off" ? <Dim>Turn it on from that device.</Dim> : null}
    </>
  );
}
