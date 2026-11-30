import { useState } from "react";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { createOrganization, messageOf } from "../session";
import { ActionButton, Card, CardTitle, ErrorText, Note, TextField } from "../theme/components";

type Hosting = "managed" | "selfHosted";

const HOSTING_LABELS: Readonly<Record<Hosting, string>> = { managed: "Managed", selfHosted: "Self-hosted" };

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
  const [state, setState] = useState<{ readonly status: "editing"; readonly problem?: string } | { readonly status: "creating" }>({ status: "editing" });
  useHoldRestart(state.status === "creating" || [name, url, adminKey].some((text) => text !== ""));

  const create = async () => {
    setState({ status: "creating" });
    try {
      const trimmedName = name.trim();
      await createOrganization({ name: trimmedName, convexServer: hosting === "managed" ? { hosting } : { hosting, url: url.trim(), adminKey: adminKey.trim() } });
      await onCreated(trimmedName);
    } catch (cause) {
      setState({ status: "editing", problem: messageOf(cause) });
    }
  };

  return (
    <Card role="group" aria-label="New organization">
      <CardTitle>New organization</CardTitle>
      <TextField aria-label="Name" placeholder="Name" value={name} onChangeText={setName} maxLength={80} />
      <YStack gap="2">
        <Note text="left">Convex server</Note>
        <XStack role="radiogroup" aria-label="Convex server" gap="2">
          {(["managed", "selfHosted"] as const).map((option) => (
            <ActionButton key={option} role="radio" checked={option === hosting} label={HOSTING_LABELS[option]} emphasis={option === hosting ? "primary" : "secondary"} size="small" onPress={() => setHosting(option)}>
              {option === hosting ? `✓ ${HOSTING_LABELS[option]}` : HOSTING_LABELS[option]}
            </ActionButton>
          ))}
        </XStack>
      </YStack>
      {hosting === "selfHosted" ? (
        <>
          <TextField aria-label="Server address" placeholder="https://convex.example.com" value={url} onChangeText={setUrl} autoCapitalize="none" />
          <TextField aria-label="Admin key" placeholder="Admin key" value={adminKey} onChangeText={setAdminKey} type="password" secureTextEntry autoCapitalize="none" />
        </>
      ) : null}
      {state.status === "creating" ? <Spinner color="color" /> : <ActionButton emphasis="primary" onPress={() => void create()}>Create</ActionButton>}
      {state.status === "editing" && state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
    </Card>
  );
}
