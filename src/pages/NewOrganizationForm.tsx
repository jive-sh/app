import { useState } from "react";
import { Spinner, YStack } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { problemOf } from "../problem";
import { createOrganization } from "../session";
import { ActionButton, ErrorText, TextField } from "../theme/components";
import { Field, Segmented } from "../theme/rows";

type Hosting = "managed" | "selfHosted";

const HOSTINGS: ReadonlyArray<{ readonly option: Hosting; readonly label: string }> = [
  { option: "managed", label: "Managed" },
  { option: "selfHosted", label: "Self-hosted" },
];

/**
 * "+ New": creates an organization (Alex, 2026-11-29: "jive gives that option when i create a new org"). The person
 * names it and chooses its Convex server: Managed, a server Jive creates for it, or Self-hosted, their own server's
 * address and admin key. Create calls `organizations:create`; on success the new organization's page opens.
 */
export function NewOrganizationForm({ onCreated }: { readonly onCreated: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [hosting, setHosting] = useState<Hosting>("managed");
  const [url, setUrl] = useState("");
  const [adminKey, setAdminKey] = useState("");
  const [state, setState] = useState<{ readonly status: "editing"; readonly problem?: string | undefined } | { readonly status: "creating" }>({ status: "editing" });
  useHoldRestart(state.status === "creating" || [name, url, adminKey].some((text) => text !== ""));

  const create = async () => {
    setState({ status: "creating" });
    try {
      const trimmedName = name.trim();
      await createOrganization({ name: trimmedName, convexServer: hosting === "managed" ? { hosting } : { hosting, url: url.trim(), adminKey: adminKey.trim() } });
      await onCreated(trimmedName);
    } catch (cause) {
      setState({ status: "editing", problem: problemOf(cause) });
    }
  };

  return (
    <YStack role="group" aria-label="New organization">
      <Field name="Name"><TextField aria-label="Name" value={name} onChangeText={setName} autoCapitalize="none" maxLength={80} /></Field>
      <Field name="Hosting"><Segmented name="Hosting" options={HOSTINGS} chosen={hosting} onChoose={setHosting} /></Field>
      {hosting === "selfHosted" ? (
        <>
          <Field name="Server address"><TextField aria-label="Server address" placeholder="https://" value={url} onChangeText={setUrl} autoCapitalize="none" /></Field>
          <Field name="Admin key"><TextField aria-label="Admin key" value={adminKey} onChangeText={setAdminKey} type="password" secureTextEntry autoCapitalize="none" /></Field>
        </>
      ) : null}
      <YStack mx="4" my="4" items="stretch">
        {state.status === "creating" ? <Spinner color="color" /> : <ActionButton emphasis="primary" onPress={() => void create()}>Create</ActionButton>}
        {state.status === "editing" && state.problem !== undefined ? <ErrorText text="left">{state.problem}</ErrorText> : null}
      </YStack>
    </YStack>
  );
}
