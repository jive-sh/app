import { Checkbox, Label, XStack, YStack } from "../theme/tamagui";
import { Text, TextField } from "../theme/components";

export interface TrustChoice {
  readonly trusted: boolean;
  readonly machineName: string;
}

const CHECKBOX_ID = "trust-this-machine";

/**
 * "Trust this machine", unticked until the person ticks it, with the nickname the account will know the machine by
 * (Alex, 2026-11-28: "when trusting a machine you can decide the nickname for it which is preset to the machine's
 * current name via its OS"). The field starts as that name and can be edited only while the box is ticked, since only
 * then is it sent (`trustedMachineName`). Trust changes the label later requests from this machine show; the passkey is still
 * asked for every time. A ticked box is filled and carries ✓, so it differs from an empty one in shape, not colour alone.
 */
export function TrustThisMachine({ choice, onChange }: { readonly choice: TrustChoice; readonly onChange: (choice: TrustChoice) => void }) {
  return (
    <YStack self="stretch" gap="2" maxW={360}>
      <XStack items="center" gap="2">
        <Checkbox
          id={CHECKBOX_ID}
          aria-label="Trust this machine"
          checked={choice.trusted}
          onCheckedChange={(checked) => onChange({ ...choice, trusted: checked === true })}
          size="sm"
          borderColor={choice.trusted ? "primary-background" : "border-color"}
          bg={choice.trusted ? "primary-background" : "background"}
        >
          <Checkbox.Indicator>
            <Text color="primary-color" fontSize={14}>✓</Text>
          </Checkbox.Indicator>
        </Checkbox>
        <Label htmlFor={CHECKBOX_ID} color="color" fontSize={16}>Trust this machine</Label>
      </XStack>
      <TextField
        aria-label="Nickname"
        placeholder="Nickname"
        disabled={!choice.trusted}
        value={choice.machineName}
        onChangeText={(machineName: string) => onChange({ ...choice, machineName })}
        maxLength={80}
      />
    </YStack>
  );
}
