import { useEffect, useState } from "react";
import { Spinner } from "tamagui";
import { loadOrganizations, messageOf, type Organization } from "../session";
import { Card, CardTitle, ErrorText, Heading, Note, Panel, Value } from "../theme/components";
import { DetailRow } from "./SignInRequestDetails";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly organizations: ReadonlyArray<Organization> }
  | { readonly status: "failed"; readonly message: string };

/**
 * "Organizations": the organizations registered on Jive and the code repositories registered to each
 * (`organizations:list`). Jive records no organization membership yet, so the section says there is no role or
 * member list rather than showing one.
 */
export function OrganizationsPanel() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    loadOrganizations().then(
      (organizations) => setState({ status: "shown", organizations }),
      (cause: unknown) => setState({ status: "failed", message: `Jive could not read the organizations: ${messageOf(cause)}` }),
    );
  }, []);

  return (
    <Panel>
      <Heading>Organizations</Heading>
      {state.status === "loading" ? <Spinner color="color" /> : null}
      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}
      {state.status === "shown" ? (
        <>
          <Note>
            {state.organizations.length === 0
              ? "No organization is registered on Jive yet."
              : "Jive doesn't record who belongs to an organization yet, so there is no role or member list. These are the organizations registered on Jive."}
          </Note>
          {state.organizations.map((organization) => (
            <Card key={organization.name} role="group" aria-label={`Organization ${organization.name}`}>
              <CardTitle>{organization.name}</CardTitle>
              <DetailRow label="Repositories">
                {organization.codeRepositories.length === 0
                  ? <Value>None</Value>
                  : organization.codeRepositories.map(({ owner, name }) => <Value key={`${owner}/${name}`}>{owner}/{name}</Value>)}
              </DetailRow>
            </Card>
          ))}
        </>
      ) : null}
    </Panel>
  );
}
