import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { loadOrganizations, messageOf, type Organization } from "../session";
import { useStyles } from "../theme";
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
  const styles = useStyles();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    loadOrganizations().then(
      (organizations) => setState({ status: "shown", organizations }),
      (cause: unknown) => setState({ status: "failed", message: `Jive could not read the organizations: ${messageOf(cause)}` }),
    );
  }, []);

  return (
    <View style={styles.panel}>
      <Text style={styles.handle}>Organizations</Text>
      {state.status === "loading" ? <ActivityIndicator /> : null}
      {state.status === "failed" ? <Text style={styles.error}>{state.message}</Text> : null}
      {state.status === "shown" ? (
        <>
          <Text style={styles.note}>
            {state.organizations.length === 0
              ? "No organization is registered on Jive yet."
              : "Jive doesn't record who belongs to an organization yet, so there is no role or member list. These are the organizations registered on Jive."}
          </Text>
          {state.organizations.map((organization) => (
            <View key={organization.name} role="group" accessibilityLabel={`Organization ${organization.name}`} style={styles.card}>
              <Text style={styles.cardTitle}>{organization.name}</Text>
              <DetailRow label="Repositories">
                {organization.codeRepositories.length === 0
                  ? <Text style={styles.detailValue}>None</Text>
                  : organization.codeRepositories.map(({ owner, name }) => <Text key={`${owner}/${name}`} style={styles.detailValue}>{owner}/{name}</Text>)}
              </DetailRow>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}
