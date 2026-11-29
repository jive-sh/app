import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { loadMachines, messageOf, renameMachine, trustMachine, untrustMachine, type Machine } from "../session";
import { useStyles } from "../theme";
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
  const styles = useStyles();
  const [state, setState] = useState<State>({ status: "loading" });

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
    try {
      await action();
      await refresh();
    } catch (cause) {
      setState({ status: "shown", machines, problem: messageOf(cause) });
    }
  }, [refresh]);

  return (
    <View style={styles.panel}>
      <Text style={styles.handle}>Machines</Text>
      {state.status === "loading" ? <ActivityIndicator /> : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
      {state.status === "shown" ? (
        <>
          <Text style={styles.note}>
            {state.machines.length === 0
              ? "No machine has signed in to your account yet. A machine shows here once you approve its jive login."
              : "Every machine you approved a sign-in from. Trusting one changes how its next sign-in request is labelled; it still needs your passkey."}
          </Text>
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
          {state.problem !== undefined ? <Text style={styles.error}>{state.problem}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

function MachineCard(props: {
  readonly machine: Machine;
  readonly editing: Editing | undefined;
  readonly onEdit: (editing: Editing | undefined) => void;
  readonly onSave: (editing: Editing) => void;
  readonly onUntrust: () => void;
}) {
  const styles = useStyles();
  const { machine, editing } = props;
  const place = machine.location === undefined ? undefined : placeNameOf(machine.location);
  return (
    <View role="group" accessibilityLabel={`Machine ${machine.name}`} style={styles.card}>
      <Text style={styles.cardTitle}>{machine.name}</Text>
      <DetailRow label="Key"><Text style={styles.detailValue}>{machine.keyName}</Text></DetailRow>
      <DetailRow label="Trust">
        {machine.trusted
          ? <Text style={[styles.detailValue, styles.trusted]}>✓ Trusted</Text>
          : <Text style={[styles.detailValue, styles.notTrusted]}>⚠ Not trusted</Text>}
      </DetailRow>
      <DetailRow label="Near"><Text style={styles.detailValue}>{place === undefined ? "Unknown" : place}</Text></DetailRow>
      <DetailRow label="Last signed in"><Text style={styles.detailValue}>{whenText(machine.lastSignedInAt)}</Text></DetailRow>
      {editing !== undefined ? (
        <>
          <TextInput
            accessibilityLabel={`Nickname for ${machine.name}`}
            placeholder="Nickname"
            value={editing.nickname}
            onChangeText={(nickname) => props.onEdit({ ...editing, nickname })}
            maxLength={80}
            style={styles.input}
          />
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" style={styles.smallPrimary} onPress={() => props.onSave(editing)}>
              <Text style={styles.smallPrimaryLabel}>{editing.change === "trust" ? "Trust" : "Save"}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.smallSecondary} onPress={() => props.onEdit(undefined)}>
              <Text style={styles.smallSecondaryLabel}>Cancel</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {machine.trusted ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Rename ${machine.name}`}
                style={styles.smallSecondary}
                onPress={() => props.onEdit({ machineId: machine.machineId, change: "rename", nickname: machine.name })}
              >
                <Text style={styles.smallSecondaryLabel}>Rename</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Untrust ${machine.name}`} style={styles.smallSecondary} onPress={props.onUntrust}>
                <Text style={styles.smallSecondaryLabel}>Untrust</Text>
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Trust ${machine.name}`}
              style={styles.smallPrimary}
              onPress={() => props.onEdit({ machineId: machine.machineId, change: "trust", nickname: machine.osName === undefined ? machine.name : machine.osName })}
            >
              <Text style={styles.smallPrimaryLabel}>Trust this machine</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
