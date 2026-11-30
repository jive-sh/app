import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { loadMachines, messageOf, renameMachine, trustMachine, untrustMachine, type Machine } from "../session";
import { ActionButton, Actions, Card, CardTitle, ErrorText, Heading, Note, NotTrustedLabel, Panel, TextField, TrustedLabel, Value } from "../theme/components";
import { DetailRow, placeNameOf } from "./SignInRequestDetails";

/** A nickname being typed for one machine: `trust` trusts it under that name, `rename` only renames it. */
interface Editing {
  readonly machineId: string;
  readonly change: "trust" | "rename";
  readonly nickname: string;
}

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly machines: ReadonlyArray<Machine>; readonly editing?: Editing; readonly problem?: string }
  | { readonly status: "failed"; readonly message: string };

/** `29 Nov 2026, 10:41`, in the device's time zone. */
const whenText = (epochMs: number): string =>
  new Date(epochMs).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * "Machines": every machine whose sign-in request the account approved (`machines:list`), the one that signed in last
 * first, each with its nickname, its key name (three words from its public key, which a copied nickname can't fake),
 * ✓ Trusted or ⚠ Not trusted in words, roughly where its last sign-in came from and when that was. From a row the
 * person trusts a machine under a nickname that starts as the machine's OS name, renames a trusted one, or untrusts it.
 * Trust is a label on the machine's later sign-in requests; every sign-in still asks for the passkey.
 */
export function MachinesPanel() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [changing, setChanging] = useState(false);
  useHoldRestart(changing || (state.status === "shown" && state.editing !== undefined));

  const refresh = useCallback(async () => {
    try {
      setState({ status: "shown", machines: await loadMachines() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read your machines: ${messageOf(cause)}` });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const change = useCallback(async (machines: ReadonlyArray<Machine>, action: () => Promise<void>) => {
    setState({ status: "loading" });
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
    <Panel>
      <Heading>Machines</Heading>
      {state.status === "loading" ? <Spinner color="color" /> : null}
      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}
      {state.status === "shown" ? (
        <>
          <Note>
            {state.machines.length === 0
              ? "No machine has signed in to your account yet. A machine shows here once you approve its jive login."
              : "Every machine you approved a sign-in from. Trusting one changes how its next sign-in request is labelled; it still needs your passkey."}
          </Note>
          {state.machines.map((machine) => (
            <MachineCard
              key={machine.machineId}
              machine={machine}
              editing={state.editing?.machineId === machine.machineId ? state.editing : undefined}
              onEdit={(editing) => setState({ status: "shown", machines: state.machines, ...(editing === undefined ? {} : { editing }) })}
              onSave={(editing) => void change(state.machines, () => editing.change === "trust"
                ? trustMachine({ machineId: editing.machineId, nickname: editing.nickname })
                : renameMachine({ machineId: editing.machineId, nickname: editing.nickname }))}
              onUntrust={() => void change(state.machines, () => untrustMachine(machine.machineId))}
            />
          ))}
          {state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
        </>
      ) : null}
    </Panel>
  );
}

function MachineCard(props: {
  readonly machine: Machine;
  readonly editing: Editing | undefined;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
}) {
  const { machine, editing } = props;
  const place = machine.location === undefined ? undefined : placeNameOf(machine.location);
  return (
    <Card role="group" aria-label={`Machine ${machine.name}`}>
      <CardTitle>{machine.name}</CardTitle>
      <DetailRow label="Key"><Value>{machine.keyName}</Value></DetailRow>
      <DetailRow label="Trust">
        {machine.trusted ? <TrustedLabel>✓ Trusted</TrustedLabel> : <NotTrustedLabel>⚠ Not trusted</NotTrustedLabel>}
      </DetailRow>
      <DetailRow label="Near"><Value>{place === undefined ? "Unknown" : place}</Value></DetailRow>
      <DetailRow label="Last signed in"><Value>{whenText(machine.lastSignedInAt)}</Value></DetailRow>
      {editing !== undefined ? (
        <>
          <TextField
            aria-label={`Nickname for ${machine.name}`}
            placeholder="Nickname"
            value={editing.nickname}
            onChangeText={(nickname: string) => props.onEdit({ ...editing, nickname })}
            maxLength={80}
          />
          <Actions>
            <ActionButton emphasis="primary" size="small" onPress={() => props.onSave(editing)}>{editing.change === "trust" ? "Trust" : "Save"}</ActionButton>
            <ActionButton emphasis="secondary" size="small" onPress={() => props.onEdit(undefined)}>Cancel</ActionButton>
          </Actions>
        </>
      ) : (
        <Actions>
          {machine.trusted ? (
            <>
              <ActionButton
                emphasis="secondary"
                size="small"
                label={`Rename ${machine.name}`}
                onPress={() => props.onEdit({ machineId: machine.machineId, change: "rename", nickname: machine.name })}
              >
                Rename
              </ActionButton>
              <ActionButton emphasis="secondary" size="small" label={`Untrust ${machine.name}`} onPress={props.onUntrust}>Untrust</ActionButton>
            </>
          ) : (
            <ActionButton
              emphasis="primary"
              size="small"
              label={`Trust ${machine.name}`}
              onPress={() => props.onEdit({ machineId: machine.machineId, change: "trust", nickname: machine.osName === undefined ? machine.name : machine.osName })}
            >
              Trust this machine
            </ActionButton>
          )}
        </Actions>
      )}
    </Card>
  );
}
