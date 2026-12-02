import { api } from "@jive-sh/server-client";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { GITHUB_DEVICE_FLOW_LIVE } from "../githubDeviceFlow";
import { mayConnectGitHub } from "../organizationGitHub";
import { server, serverWithoutRenewal } from "../server";
import { signedInToken } from "../session";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Fact, Row, RowName, RowTop } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { ConnectorSelectors, type ConnectorCategory, type ConnectorOption } from "./ConnectorSelectors";
import { GitHubConnection } from "./GitHubConnection";
import type { OrganizationPageProps } from "./organizationTabs";
import { useOrganizationRead } from "./useOrganizationRead";

type Catalog = FunctionReturnType<typeof api.organizations.connectorGroups>;
type Provider = Catalog["categories"][number]["connectors"][number];
type Connection = Provider["connections"][number];
type Choice = ConnectorOption & { readonly provider: Provider; readonly connection?: Connection };

async function catalogOf(name: string, reader = server) {
  const catalog = await reader.query(api.organizations.connectorGroups, { sessionToken: await signedInToken(), name });
  const github = catalog.categories.flatMap(({ connectors }) => connectors).find(({ system }) => system === "github");
  const canConnectGitHub = catalog.canConnect && GITHUB_DEVICE_FLOW_LIVE && github?.connectHosts.includes("app") === true
    && await mayConnectGitHub(name, reader);
  return { catalog, github, canConnectGitHub };
}

const catalogAfterConnection = (name: string) => catalogOf(name, serverWithoutRenewal);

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
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  const read = useOrganizationRead({ name, read: revision === 0 ? catalogOf : catalogAfterConnection, revision });
  if (read.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.status === "failed") return <Row><ErrorText mt="0" text="left">{read.message}</ErrorText></Row>;
  const { catalog, github, canConnectGitHub } = read.answer;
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
            <GitHubConnection name={name} connected={connectedToGitHub} canConnect={canConnectGitHub} onChanged={refresh} />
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
