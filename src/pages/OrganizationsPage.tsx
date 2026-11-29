import { useCallback, useEffect, useState } from "react";
import { Spinner, YStack } from "tamagui";
import type { Place } from "../place";
import { loadOrganizations, messageOf, type Organization } from "../session";
import { ActionButton, Card, CardTitle, ErrorText, Heading, Note, Value } from "../theme/components";
import { NewOrganizationForm } from "./NewOrganizationForm";
import { DetailRow } from "./SignInRequestDetails";

type OrganizationsPlace = Exclude<Place, { readonly page: "accounts" }>;

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly organizations: ReadonlyArray<Organization> }
  | { readonly status: "failed"; readonly message: string };

/**
 * The Organizations tab: a vertical dropdown of the organizations registered on Jive (`organizations:list`), with
 * "+ New" as its last entry. Choosing an organization shows its page (`OrganizationDetails`); "+ New" shows the form
 * that creates one (`NewOrganizationForm`), which opens the new organization's page once it exists. Jive records no
 * organization membership yet, so the tab says there is no role or member list rather than showing one.
 */
export function OrganizationsPage({ place, go }: { readonly place: OrganizationsPlace; readonly go: (place: Place) => void }) {
  const [state, setState] = useState<State>({ status: "loading" });

  const reload = useCallback(async () => {
    try {
      setState({ status: "shown", organizations: await loadOrganizations() });
    } catch (cause) {
      setState({ status: "failed", message: `Jive could not read the organizations: ${messageOf(cause)}` });
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const onCreated = useCallback(async (name: string) => {
    await reload();
    go({ page: "organization", name });
  }, [reload, go]);

  return (
    <YStack items="center" gap="3" p="6">
      <Heading>Organizations</Heading>
      {state.status === "loading" ? <Spinner color="color" /> : null}
      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}
      {state.status === "shown" ? (
        <>
          <Note>Jive doesn't record who belongs to an organization yet, so there is no role or member list. These are the organizations registered on Jive.</Note>
          <YStack w="100%" maxW={360} gap="3">
            <OrganizationDropdown organizations={state.organizations} place={place} go={go} />
            {place.page === "organization" ? <OrganizationDetails name={place.name} organizations={state.organizations} /> : null}
            {place.page === "newOrganization" ? <NewOrganizationForm onCreated={onCreated} /> : null}
          </YStack>
        </>
      ) : null}
    </YStack>
  );
}

/** A trigger naming what is open, and when pressed, every organization and then "+ New" in a column under it. */
function OrganizationDropdown(props: { readonly organizations: ReadonlyArray<Organization>; readonly place: OrganizationsPlace; readonly go: (place: Place) => void }) {
  const [open, setOpen] = useState(props.place.page === "organizations");
  const current = props.place.page === "organization" ? props.place.name : props.place.page === "newOrganization" ? "+ New" : "Choose an organization";
  const choose = (place: Place) => {
    setOpen(false);
    props.go(place);
  };
  return (
    <YStack gap="2">
      <ActionButton emphasis="secondary" label="Organization" expanded={open} onPress={() => setOpen(!open)}>
        {`${current} ${open ? "▴" : "▾"}`}
      </ActionButton>
      {open ? (
        <YStack role="list" aria-label="Organizations" gap="1" borderColor="border-color" borderWidth={1} rounded={8} p="2">
          {props.organizations.map(({ name }) => (
            <ActionButton key={name} emphasis={props.place.page === "organization" && props.place.name === name ? "primary" : "secondary"} size="small" onPress={() => choose({ page: "organization", name })}>
              {name}
            </ActionButton>
          ))}
          <ActionButton emphasis="secondary" size="small" onPress={() => choose({ page: "newOrganization" })}>+ New</ActionButton>
        </YStack>
      ) : null}
    </YStack>
  );
}

/** One organization's page: its code repositories, and its Convex server, Managed or Self-hosted in words with its address. */
function OrganizationDetails({ name, organizations }: { readonly name: string; readonly organizations: ReadonlyArray<Organization> }) {
  const organization = organizations.find((listed) => listed.name === name);
  if (organization === undefined) return <Note>No organization named {name} is registered on Jive.</Note>;
  return (
    <Card role="group" aria-label={`Organization ${organization.name}`}>
      <CardTitle>{organization.name}</CardTitle>
      <DetailRow label="Repositories">
        {organization.codeRepositories.length === 0
          ? <Value>None</Value>
          : organization.codeRepositories.map(({ owner, name: repository }) => <Value key={`${owner}/${repository}`}>{owner}/{repository}</Value>)}
      </DetailRow>
      {organization.convexServer !== undefined ? (
        <DetailRow label="Convex server">
          <Value>{organization.convexServer.hosting === "managed" ? "Managed" : "Self-hosted"}</Value>
          <Value>{organization.convexServer.url}</Value>
        </DetailRow>
      ) : null}
    </Card>
  );
}
