import { type ReactNode, useCallback, useState } from "react";
import { connectorGroup, type ConnectorGroup, type ResourceRow } from "../connectors";
import { GITHUB_DEVICE_FLOW_LIVE } from "../githubDeviceFlow";
import { mayConnectGitHub } from "../organizationGitHub";
import { loadUsers } from "../organizationMemberships";
import { loadConnectors } from "../organizationReads";
import { serverWithoutRenewal } from "../server";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Row, RowName, RowTop } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { GitHubConnection } from "./GitHubConnection";
import type { OrganizationPageProps } from "./organizationTabs";
import { useOrganizationRead } from "./useOrganizationRead";

async function connectionControls(name: string, reads?: typeof serverWithoutRenewal) {
  const { role } = await loadUsers(name, reads);
  if (role !== "owner") return { owner: false, connect: false };
  return { owner: true, connect: GITHUB_DEVICE_FLOW_LIVE && await mayConnectGitHub(name, reads) };
}

// Finishing a GitHub device-flow poll can refresh this tab without any user activity.
const readConnectorsAfterPoll = (name: string) => loadConnectors(name, serverWithoutRenewal);
const readControlsAfterPoll = (name: string) => connectionControls(name, serverWithoutRenewal);

export function OrganizationConnectors({ organization: { name } }: OrganizationPageProps) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  const read = useOrganizationRead({ name, read: revision === 0 ? loadConnectors : readConnectorsAfterPoll, revision });
  const controls = useOrganizationRead({ name, read: revision === 0 ? connectionControls : readControlsAfterPoll, revision });
  if (read.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.status === "failed") return <Row><ErrorText mt="0" text="left">{read.message}</ErrorText></Row>;
  return <>{read.answer.map((connector) => (
    <Group key={connector.kind} group={connectorGroup({ connector, now: read.at })} collapsed={connector.kind === "github"}>
      {connector.kind === "github" && controls.status === "shown" && controls.answer.owner ? (
        <GitHubConnection name={name} connected={connector.state === "connected"} canConnect={controls.answer.connect} onChanged={refresh} />
      ) : null}
    </Group>
  ))}</>;
}

function Group({ group: { name, state, rows }, collapsed, children }: {
  readonly group: ConnectorGroup;
  readonly collapsed: boolean;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const toggle = collapsed && rows.some(({ value }) => value !== undefined);
  const header = (
    <>
      <RowName>{name}</RowName>
      {toggle ? <Dim aria-hidden>{expanded ? "▴" : "▾"}</Dim> : null}
      <YStack grow={1} />
      <Text fontSize={14}>{state}</Text>
    </>
  );
  return (
    <YStack role="group" aria-label={name}>
      <DenseRow pt="4">
        {toggle ? (
          <RowTop role="button" tabIndex={0} aria-label={name + " repositories"} aria-expanded={expanded} cursor="pointer" minH={40} onPress={() => setExpanded(!expanded)}>
            {header}
          </RowTop>
        ) : <RowTop>{header}</RowTop>}
      </DenseRow>
      {children}
      {!toggle || expanded ? rows.map((row) => <Resource key={row.key} row={row} />) : null}
    </YStack>
  );
}

function Resource({ row: { value, detail } }: { readonly row: ResourceRow }) {
  return (
    <DenseRow>
      {value === undefined ? null : <Value fontSize={15}>{value}</Value>}
      {detail === undefined ? null : <Dim fontSize={13}>{detail}</Dim>}
    </DenseRow>
  );
}
