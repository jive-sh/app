import { Option } from "effect";
import { useState } from "react";
import { Spinner, YStack } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { formatProblem } from "../problem";
import { createOrganization, type Organization } from "../session";
import { ErrorText, PageButton, SmallButton, TextField } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { Field, Segmented } from "../theme/rows";
import { getShownBilling } from "../billingTexts";
import { BillingField, useMyBilling } from "./BillingDetails";
import { RequiredResourcesStep } from "./RequiredResourcesStep";

type Hosting = "managed" | "selfHosted";

const HOSTINGS: ReadonlyArray<{ readonly option: Hosting; readonly label: string }> = [
  { option: "managed", label: "Managed" },
  { option: "selfHosted", label: "Self-hosted" },
];

type State =
  | { readonly status: "editing"; readonly maybeProblem: Option.Option<string> }
  | { readonly status: "creating" }
  | { readonly status: "requiring"; readonly organization: Pick<Organization, "name" | "convexServer"> };

/**
 * "+ New": creates an organization. The person
 * names it and chooses its Convex server: Managed, a server Jive creates for it, or Self-hosted, their own server's
 * address and admin key. Create calls `organizations:create`; then the person chooses each resource every organization
 * requires (`RequiredResourcesStep`), and once none is left the new organization's page opens. Once billing
 * details are required, Managed shows the account's card or the step that saves one, and Create waits for it
 * (`BillingDetails.tsx`).
 */
export function NewOrganizationForm({ onCreated }: { readonly onCreated: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [hosting, setHosting] = useState<Hosting>("managed");
  const [url, setUrl] = useState("");
  const [adminKey, setAdminKey] = useState("");
  const [state, setState] = useState<State>({ status: "editing", maybeProblem: Option.none() });
  useHoldRestart(state.status === "creating" || [name, url, adminKey].some((text) => text !== ""));
  const maybeBilling = Option.filter(getShownBilling(useMyBilling()), () => hosting === "managed");
  const waitsForCard = Option.exists(maybeBilling, ({ managed }) => managed.status !== "allowed");

  const create = async () => {
    setState({ status: "creating" });
    try {
      const trimmedName = name.trim();
      const organization = await createOrganization({
        name: trimmedName,
        convexServer: hosting === "managed" ? { hosting } : { hosting, url: url.trim(), adminKey: adminKey.trim() },
      });
      setAdminKey("");
      if (organization.convexServer.hosting === "managed") setState({ status: "requiring", organization });
      else await onCreated(organization.name);
    } catch (cause) {
      setState({ status: "editing", maybeProblem: formatProblem(cause, "Couldn’t create this organization.") });
    }
  };

  if (state.status === "requiring") {
    const { organization } = state;
    return (
      <YStack role="group" aria-label="New organization">
        <RequiredResourcesStep organization={organization} onDone={() => onCreated(organization.name)} />
        <SmallButton
          emphasis="secondary"
          onPress={() => {
            onCreated(organization.name);
          }}
        >
          Set up later
        </SmallButton>
      </YStack>
    );
  }
  return (
    <YStack role="group" aria-label="New organization">
      <Field name="Name">
        <TextField aria-label="Name" value={name} onChangeText={setName} autoCapitalize="none" maxLength={80} />
      </Field>
      <Field name="Hosting">
        <Segmented name="Hosting" options={HOSTINGS} chosen={hosting} onChoose={setHosting} />
      </Field>
      {hosting === "selfHosted" && (
        <>
          <Field name="Server address">
            <TextField aria-label="Server address" placeholder="https://" value={url} onChangeText={setUrl} autoCapitalize="none" />
          </Field>
          <Field name="Admin key">
            <TextField aria-label="Admin key" value={adminKey} onChangeText={setAdminKey} type="password" secureTextEntry autoCapitalize="none" />
          </Field>
        </>
      )}
      {drawSome(maybeBilling, (billing) => (
        <BillingField billing={billing} />
      ))}
      <YStack mx="4" my="4" items="stretch">
        {state.status === "creating" ? (
          <Spinner color="color" />
        ) : (
          <PageButton
            emphasis={waitsForCard ? "secondary" : "primary"}
            disabled={waitsForCard}
            onPress={() => {
              create();
            }}
          >
            Create
          </PageButton>
        )}
        {state.status === "editing" && drawSome(state.maybeProblem, (problem) => <ErrorText text="left">{problem}</ErrorText>)}
      </YStack>
    </YStack>
  );
}
