import { connectorGroup, type ConnectorGroup, type ResourceRow } from "../connectors";
import { loadConnectors } from "../organizationReads";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Row, RowName, RowTop } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import type { OrganizationPageProps } from "./organizationTabs";
import { useOrganizationRead } from "./useOrganizationRead";

/** Connectors: a group per connector with its state, and the resources it holds as rows under it. */
export function OrganizationConnectors({ organization: { name } }: OrganizationPageProps) {
  const read = useOrganizationRead({ name, read: loadConnectors });
  if (read.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.status === "failed") return <Row><ErrorText mt="0" text="left">{read.message}</ErrorText></Row>;
  return <>{read.answer.map((connector) => <Group key={connector.kind} group={connectorGroup({ connector, now: read.at })} />)}</>;
}

function Group({ group: { name, state, rows } }: { readonly group: ConnectorGroup }) {
  return (
    <YStack role="group" aria-label={name}>
      <DenseRow pt="4">
        <RowTop>
          <RowName>{name}</RowName>
          <YStack grow={1} />
          <Text fontSize={14}>{state}</Text>
        </RowTop>
      </DenseRow>
      {rows.map((row) => <Resource key={row.key} row={row} />)}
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
