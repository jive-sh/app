import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { GITHUB_DEVICE_FLOW_LIVE } from "../githubDeviceFlow";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Fact, Row, RowName, RowTop } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorSelectors, type ConnectorCategory, type ConnectorOption } from "./ConnectorSelectors";
import { GitHubConnection } from "./GitHubConnection";
import type { OrganizationPageProps } from "./organizationTabs";

type Catalog = FunctionReturnType<typeof api.organizations.connectorGroups>;
type Provider = Catalog["categories"][number]["connectors"][number];
type Connection = Provider["connections"][number];
type Choice = ConnectorOption & { readonly provider: Provider; readonly connection?: Connection };

function choicesOf(catalog: Catalog, canConnectGitHub: boolean): ReadonlyArray<ConnectorCategory<Choice>> {
  return catalog.categories.map((category) => ({
    key: category.kind,
    label: category.name,
    connected: category.connectors.flatMap((provider) => provider.connections.map((connection) => ({
      key: JSON.stringify([provider.system, connection.connectionId]),
      label: provider.connections.length > 1 ? connection.accountName ?? provider.name : provider.name,
      system: provider.system,
      provider, connection,
    }))),
    connectable: category.connectors.flatMap((provider) => {
      const supportsSetup = provider.system === "github" ? canConnectGitHub : provider.connectHosts.includes("extension");
      return catalog.canConnect && supportsSetup && provider.connections.length === 0
        ? [{ key: JSON.stringify([provider.system]), label: provider.name, system: provider.system, provider }]
        : [];
    }),
  }));
}

export function OrganizationConnectors({ organization: { name } }: OrganizationPageProps) {
  const token = useLiveSession();
  const read = useLiveQuery(api.organizations.connectorGroups, token === undefined ? "skip" : { sessionToken: token, name });
  const catalog = read.status === "success" ? read.data : undefined;
  const github = catalog?.categories.flatMap(({ connectors }) => connectors).find(({ system }) => system === "github");
  const mayConnect = catalog?.canConnect && GITHUB_DEVICE_FLOW_LIVE && github?.connectHosts.includes("app") === true;
  const eligible = useLiveQuery(api.connections.connectable,
    token !== undefined && mayConnect ? { sessionToken: token, system: "github" } : "skip");
  if (read.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>;
  if (eligible.status === "error") return <Row><ErrorText mt="0" text="left">{failureOf(eligible.error)}</ErrorText></Row>;
  if (catalog === undefined || (mayConnect && eligible.status === "pending")) return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  const canConnectGitHub = eligible.status === "success" && eligible.data.organizations.includes(name);
  const connectedToGitHub = github !== undefined && github.connections.length > 0;
  const showGitHub = catalog.canConnect && github !== undefined && (connectedToGitHub || canConnectGitHub);
  return (
    <ConnectorSelectors categories={choicesOf(catalog, canConnectGitHub)} renderConnector={(choice) => (
      <>
        {choice === undefined ? null : (
          <>
            <DenseRow pt="4"><RowTop>
              <RowName>{choice.provider.name}</RowName>
              <YStack grow={1} />
              <Text fontSize={14}>{choice.connection === undefined ? "○ Not connected" : "● Connected"}</Text>
            </RowTop></DenseRow>
            {choice.connection === undefined ? null : <Fact name="Account"><Value>{choice.connection.accountName ?? "unknown"}</Value></Fact>}
            {choice.connection === undefined && choice.system !== "github" ? <DenseRow><Dim>Extension only</Dim></DenseRow> : null}
          </>
        )}
        {showGitHub ? (
          <YStack style={{ display: choice?.system === "github" ? "flex" : "none" }}>
            <GitHubConnection name={name} connected={connectedToGitHub} canConnect={canConnectGitHub} />
          </YStack>
        ) : null}
        {choice?.connection === undefined ? null : choice.connection.resources.length === 0 ? (
          <DenseRow><Dim>None</Dim></DenseRow>
        ) : choice.connection.resources.map((resource) => (
          <DenseRow key={resource.type + ":" + resource.id}><Value>{resource.name}</Value></DenseRow>
        ))}
      </>
    )} />
  );
}
