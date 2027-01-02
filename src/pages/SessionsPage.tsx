import { api } from "@jive-sh/server-client";
import { Array as Arr, Option } from "effect";
import { useRef, useState } from "react";
import { hasData, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { phoneApproval } from "../phoneApproval";
import { forgetDevice, renameDevice, signOutDevice, trustDevice, turnOffSessionAdmin, turnOnSessionAdmin, untrustDevice, type Device } from "../session";
import { formatFailure, formatProblem } from "../problem";
import { thisDeviceName } from "../thisDevice";
import { ErrorText, NotTrustedLabel, Text, TextField, TrustedLabel } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Setting, Switch, Tag } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { AddPhonePanel } from "./AddPhonePanel";
import { DeviceHistory } from "./DeviceHistory";
import { deviceNameOf, getActiveText, getDeviceDetail, momentText } from "./deviceTexts";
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
  const query = useLiveQuery(
    api.linkedDevices.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
  );
  const devices = hasData(query) ? query.data.devices : [];
  const [maybeOpenHistory, setOpenHistory] = useState(Option.none<string>());
  const [maybeEditing, setEditing] = useState(Option.none<Editing>());
  const busy = useRef(false);
  const [maybeWorking, setWorking] = useState(Option.none<string>());
  const [maybeForgetting, setForgetting] = useState(Option.none<string>());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  useHoldRestart("form", Option.isSome(maybeWorking) || Option.isSome(maybeForgetting) || Option.isSome(maybeEditing));

  const change = async (deviceId: string, whatFailed: string, action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(Option.some(deviceId));
    setProblem(Option.none());
    try {
      await action();
      setEditing(Option.filter((draft) => draft.deviceId !== deviceId));
    } catch (cause) {
      setProblem(formatProblem(cause, whatFailed));
    } finally {
      busy.current = false;
      setWorking(Option.none());
    }
  };

  const maybeHere = Arr.findFirst(devices, ({ thisDevice }) => thisDevice);
  const canManage = Option.exists(maybeHere, ({ sessionAdmin }) => sessionAdmin);
  const rowOf = (device: Device) => {
    const { deviceId } = device;
    const changeRow = (whatFailed: string, action: () => Promise<void>) => {
      change(deviceId, whatFailed, action).catch(ignore);
    };
    const historyOpen = Option.contains(maybeOpenHistory, deviceId);
    return (
      <DeviceRow
        key={deviceId}
        device={device}
        now={Date.now()}
        onLogOut={onLogOut}
        canManage={canManage}
        forgetting={Option.contains(maybeForgetting, deviceId)}
        working={Option.contains(maybeWorking, deviceId)}
        maybeEditing={Option.filter(maybeEditing, (draft) => draft.deviceId === deviceId)}
        historyOpen={historyOpen}
        onHistory={() => setOpenHistory(historyOpen ? Option.none() : Option.some(deviceId))}
        onEdit={(maybeDraft) => {
          setForgetting(Option.none());
          setEditing(maybeDraft);
        }}
        onSave={(editing) =>
          changeRow(editing.change === "trust" ? "Couldn’t trust this device." : "Couldn’t rename this device.", () =>
            editing.change === "trust"
              ? trustDevice({ deviceId: editing.deviceId, nickname: editing.name })
              : renameDevice({ deviceId: editing.deviceId, name: editing.name }),
          )
        }
        onUntrust={() => changeRow("Couldn’t untrust this device.", () => untrustDevice(deviceId))}
        onLogOutDevice={() => changeRow("Couldn’t sign out this device.", () => signOutDevice(deviceId))}
        onSessionAdmin={() => changeRow("Couldn’t update session admin.", device.sessionAdmin ? () => turnOffSessionAdmin(deviceId) : turnOnSessionAdmin)}
        onForget={() => setForgetting(Option.some(deviceId))}
        onCancelForget={() => setForgetting(Option.none())}
        onConfirmForget={() => {
          setForgetting(Option.none());
          changeRow("Couldn’t forget this device.", () => forgetDevice(deviceId));
        }}
      />
    );
  };

  return (
    <PageColumn>
      {Option.match(maybeHere, { onNone: () => <ThisDeviceAlone onLogOut={onLogOut} />, onSome: rowOf })}
      {query._tag === "Loading" && (
        <Row items="center">
          <Spinner color="color" />
        </Row>
      )}
      {query._tag === "Failed" && (
        <Row>
          <ErrorText mt="0">{formatFailure(query.error, "Couldn’t load your devices.")}</ErrorText>
        </Row>
      )}
      {devices.filter(({ thisDevice }) => !thisDevice).map(rowOf)}
      {drawSome(maybeProblem, (problem) => (
        <Row>
          <ErrorText mt="0">{problem}</ErrorText>
        </Row>
      ))}
      {!phoneApproval.supported && <AddPhonePanel />}
      {Platform.OS === "web" && <InstallAppPanel />}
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
  readonly maybeEditing: Option.Option<Editing>;
  readonly historyOpen: boolean;
  readonly onLogOut: () => void;
  readonly canManage: boolean;
  readonly forgetting: boolean;
  readonly working: boolean;
  readonly onHistory: () => void;
  readonly onEdit: (maybeEditing: Option.Option<Editing>) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
  readonly onLogOutDevice: () => void;
  readonly onSessionAdmin: () => void;
  readonly onForget: () => void;
  readonly onCancelForget: () => void;
  readonly onConfirmForget: () => void;
}) {
  const { device, maybeEditing } = props;
  const { deviceId, thisDevice } = device;
  const name = deviceNameOf(device);
  /** None for a device whose trust nobody is asked about, such as a phone. */
  const maybeTrusted = Option.fromUndefinedOr(device.trusted);
  const canTrust = Option.contains(maybeTrusted, false);
  const canUntrust = Option.contains(maybeTrusted, true);
  const canEnd = !thisDevice && props.canManage;
  const edit = (change: Editing["change"]) =>
    props.onEdit(Option.some({ deviceId, change, name: Option.getOrElse(Option.fromUndefinedOr(device.name), () => "") }));
  const historyLabel = props.historyOpen ? "Hide history" : "History";
  return (
    <Row role="group" aria-label={thisDevice ? "This device" : `Device ${name}`}>
      <RowTop>
        <RowName>{name}</RowName>
        {thisDevice && <Tag>This device</Tag>}
        {!thisDevice && device.sessionAdmin && <Tag>Session admin</Tag>}
        {canUntrust && <TrustedLabel>✓ Trusted</TrustedLabel>}
        {canTrust && <NotTrustedLabel self="center">⚠ Not trusted</NotTrustedLabel>}
        <YStack grow={1} />
        {drawSome(getActiveText({ device, now: props.now }), (active) => (
          <Text fontSize={13} color={device.activeNow ? "color" : "muted-color"} fontWeight={device.activeNow ? WEIGHT_STRONG : WEIGHT_TEXT}>
            {active}
          </Text>
        ))}
      </RowTop>
      {drawSome(getDeviceDetail(device), (detail) => (
        <Dim>{detail}</Dim>
      ))}
      {drawSome(Option.fromUndefinedOr(device.sessionStartedAt), (at) => (
        <Dim>{`Started ${momentText(at)}`}</Dim>
      ))}
      {thisDevice && (
        <Setting name="Session admin">
          {props.working ? <Spinner color="color" /> : <Switch name="Session admin" on={device.sessionAdmin} onPress={props.onSessionAdmin} />}
        </Setting>
      )}
      {Option.match(maybeEditing, {
        onSome: (editing) => (
          <>
            <TextField
              aria-label={`Name for ${name}`}
              placeholder={name}
              value={editing.name}
              onChangeText={(typed: string) => props.onEdit(Option.some({ ...editing, name: typed }))}
              maxLength={80}
            />
            <RowActions>
              <RowAction onPress={() => props.onSave(editing)}>{editing.change === "trust" ? "Trust" : "Save"}</RowAction>
              <RowAction onPress={() => props.onEdit(Option.none())}>Cancel</RowAction>
            </RowActions>
          </>
        ),
        onNone: () => (
          <RowActions>
            {canTrust && (
              <RowAction aria-label={`Trust ${name}`} onPress={() => edit("trust")}>
                Trust
              </RowAction>
            )}
            <RowAction aria-label={`Rename ${name}`} onPress={() => edit("rename")}>
              Rename
            </RowAction>
            <RowAction aria-label={`${historyLabel} of ${name}`} onPress={props.onHistory}>
              {historyLabel}
            </RowAction>
            {canUntrust && (
              <RowAction aria-label={`Untrust ${name}`} onPress={props.onUntrust}>
                Untrust
              </RowAction>
            )}
            {thisDevice && <RowAction onPress={props.onLogOut}>Log out</RowAction>}
            {canEnd && (
              <RowAction aria-label={`Log out ${name}`} onPress={props.onLogOutDevice}>
                Log out
              </RowAction>
            )}
            {canEnd && !props.forgetting && (
              <RowAction aria-label={`Forget ${name}`} onPress={props.onForget}>
                Forget
              </RowAction>
            )}
          </RowActions>
        ),
      })}
      {thisDevice && Option.isSome(maybeEditing) && (
        <RowActions>
          <RowAction onPress={props.onLogOut}>Log out</RowAction>
        </RowActions>
      )}
      {canEnd && props.forgetting && (
        <>
          <Text>{`Forget ${name}?`}</Text>
          <RowActions>
            <RowAction aria-label={`Confirm forget ${name}`} onPress={props.onConfirmForget}>
              Forget
            </RowAction>
            <RowAction onPress={props.onCancelForget}>Cancel</RowAction>
          </RowActions>
        </>
      )}
      {props.historyOpen && <DeviceHistory deviceId={deviceId} />}
    </Row>
  );
}
