import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { loadMachines, messageOf, renameMachine, trustMachine, untrustMachine, type Account, type Machine } from "../session";
import { thisDeviceName } from "../thisDevice";
import { ErrorText, NotTrustedLabel, TextField, TrustedLabel } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Tag } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { AddPhonePanel } from "./AddPhonePanel";
import { AppearanceSetting } from "./AppearanceSetting";
import { InstallAppPanel } from "./InstallAppPanel";
import { RemoteApprovalSetting } from "./RemoteApprovalSetting";
import { signedInText } from "./signedInText";

/** A name being typed for one machine: `trust` trusts it under that name, `rename` only renames it. */
interface Editing {
  readonly machineId: string;
  readonly change: "trust" | "rename";
  readonly nickname: string;
}

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly machines: ReadonlyArray<Machine>; readonly editing?: Editing; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * Account, Linked Devices: a row for each device. This one is first, with who is signed in, its own settings and Sign
 * out; then every machine whose sign-in request the account approved (`machines:list`), the one that signed in last
 * first, each with its name, ✓ Trusted or ⚠ Not trusted in words, its key name (three words from its public key, which a
 * copied name can't fake), roughly where its last sign-in came from and when that was. Trust is a label on the machine's
 * later sign-in requests; every sign-in still asks for the passkey. On the website, Add a phone and the app's install
 * link end the page.
 */
export function LinkedDevicesPage({ account, onSignOut }: { readonly account: Account; readonly onSignOut: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [changing, setChanging] = useState(false);
  useHoldRestart(changing || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async () => {
    try {
      setState({ status: "shown", machines: await loadMachines() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read your devices: ${messageOf(cause)}` });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const change = useCallback(async (machines: ReadonlyArray<Machine>, action: () => Promise<void>) => {
    setChanging(true);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ status: "shown", machines, problem: messageOf(cause) });
    } finally {
      setChanging(false);
    }
  }, [refresh]);

  return (
    <PageColumn>
      <Row role="group" aria-label="This device">
        <RowTop>
          <RowName>{thisDeviceName}</RowName>
          <Tag>This device</Tag>
        </RowTop>
        <Dim aria-label="Signed in as">Signed in as {account.username}</Dim>
        {phoneApproval.supported ? <RemoteApprovalSetting /> : null}
        <AppearanceSetting />
        <RowActions>
          <RowAction onPress={onSignOut}>Sign out</RowAction>
        </RowActions>
      </Row>
      {state.status === "loading" ? <Row items="center"><Spinner color="color" /></Row> : null}
      {state.status === "failed" ? <Row><ErrorText mt="0">{state.message}</ErrorText></Row> : null}
      {state.status === "shown" ? state.machines.map((machine) => (
        <MachineRow
          key={machine.machineId}
          machine={machine}
          editing={state.editing?.machineId === machine.machineId ? state.editing : undefined}
          onEdit={(editing) => setState({ status: "shown", machines: state.machines, ...(editing === undefined ? {} : { editing }) })}
          onSave={(editing) => void change(state.machines, () => editing.change === "trust"
            ? trustMachine({ machineId: editing.machineId, nickname: editing.nickname })
            : renameMachine({ machineId: editing.machineId, nickname: editing.nickname }))}
          onUntrust={() => void change(state.machines, () => untrustMachine(machine.machineId))}
        />
      )) : null}
      {state.status === "shown" && state.problem !== undefined ? <Row><ErrorText mt="0">{state.problem}</ErrorText></Row> : null}
      {phoneApproval.supported ? null : <AddPhonePanel />}
      {Platform.OS === "web" ? <InstallAppPanel /> : null}
    </PageColumn>
  );
}

function MachineRow(props: {
  readonly machine: Machine;
  readonly editing: Editing | undefined;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
}) {
  const { machine, editing } = props;
  return (
    <Row role="group" aria-label={`Machine ${machine.name}`}>
      <RowTop>
        <RowName>{machine.name}</RowName>
        {machine.trusted ? <TrustedLabel>✓ Trusted</TrustedLabel> : <NotTrustedLabel self="center">⚠ Not trusted</NotTrustedLabel>}
      </RowTop>
      <Dim>key {machine.keyName}</Dim>
      <Dim>{signedInText(machine)}</Dim>
      {editing !== undefined ? (
        <>
          <TextField
            aria-label={`Nickname for ${machine.name}`}
            placeholder="Nickname"
            value={editing.nickname}
            onChangeText={(nickname: string) => props.onEdit({ ...editing, nickname })}
            maxLength={80}
          />
          <RowActions>
            <RowAction onPress={() => props.onSave(editing)}>{editing.change === "trust" ? "Trust" : "Save"}</RowAction>
            <RowAction onPress={() => props.onEdit(undefined)}>Cancel</RowAction>
          </RowActions>
        </>
      ) : (
        <RowActions>
          {machine.trusted ? null : (
            <RowAction
              label={`Trust ${machine.name}`}
              onPress={() => props.onEdit({ machineId: machine.machineId, change: "trust", nickname: machine.osName === undefined ? machine.name : machine.osName })}
            >
              Trust
            </RowAction>
          )}
          {machine.trusted ? (
            <>
              <RowAction label={`Rename ${machine.name}`} onPress={() => props.onEdit({ machineId: machine.machineId, change: "rename", nickname: machine.name })}>Rename</RowAction>
              <RowAction label={`Untrust ${machine.name}`} onPress={props.onUntrust}>Untrust</RowAction>
            </>
          ) : null}
        </RowActions>
      )}
    </Row>
  );
}
