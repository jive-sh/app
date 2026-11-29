import { Pressable, Text, TextInput, View } from "react-native";
import { useStyles } from "../theme";

export interface TrustChoice {
  readonly trusted: boolean;
  readonly machineName: string;
}

/**
 * "Trust this machine", unticked until the person ticks it, with the nickname the account will know the machine by
 * (Alex, 2026-11-28: "when trusting a machine you can decide the nickname for it which is preset to the machine's
 * current name via its OS"). The field starts as that name and can be edited only while the box is ticked, since only
 * then is it sent (`trustedMachineName`). Trust changes the label later requests from this machine show; the passkey is still
 * asked for every time.
 */
export function TrustThisMachine({ choice, onChange }: { readonly choice: TrustChoice; readonly onChange: (choice: TrustChoice) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.trust}>
      <Pressable
        role="checkbox"
        aria-checked={choice.trusted}
        accessibilityLabel="Trust this machine"
        style={styles.checkboxRow}
        onPress={() => onChange({ ...choice, trusted: !choice.trusted })}
      >
        <View style={[styles.checkbox, choice.trusted ? styles.checkboxTicked : null]}>
          {choice.trusted ? <Text style={styles.checkboxMark}>✓</Text> : null}
        </View>
        <Text style={styles.checkboxLabel}>Trust this machine</Text>
      </Pressable>
      <TextInput
        accessibilityLabel="Nickname"
        placeholder="Nickname"
        editable={choice.trusted}
        value={choice.machineName}
        onChangeText={(machineName) => onChange({ ...choice, machineName })}
        maxLength={80}
        style={[styles.input, choice.trusted ? null : styles.inputDisabled]}
      />
    </View>
  );
}
