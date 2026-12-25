import type { ReactNode } from "react";
import { makeFunctionReference } from "../convex/functions";
import { hasData, useOrganizationQuery } from "../liveQueries";
import { CONNECTORS_UNAVAILABLE } from "../organizationConnectorsData";
import type { Organization } from "../session";
import { Value } from "../theme/components";
import { Dim } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";

type Package = {
  readonly packageName: string;
  readonly repository: string;
  readonly workflowFile: string;
  readonly environment: string;
  readonly verified: boolean;
};

const list = makeFunctionReference<"query", Record<string, never>, Record<string, ReadonlyArray<Package>>>("npmTrust:list");

type PublishingProps = {
  readonly organization: Organization;
  readonly connectionId: string;
  readonly children?: ReactNode;
};

/** Read-only trusted publishing status for packages linked to this connection. */
export function NpmTrustedPublishing({ organization, connectionId, children }: PublishingProps) {
  const packages = useOrganizationQuery(organization, { query: list, args: {}, unavailable: CONNECTORS_UNAVAILABLE });
  const rows = hasData(packages) ? packages.data[connectionId] ?? [] : [];
  return <>
    {children}
    {rows.length === 0 ? null : <YStack px="4" py="3" gap="2">
      <Dim>Trusted publishing</Dim>
      {rows.map(({ packageName, repository, workflowFile, environment, verified }) =>
        <XStack key={packageName} gap="2" items="flex-start" justify="space-between" py="2" borderBottomWidth={1} borderColor="border-color">
          <YStack flex={1} minW={0}>
            <Value>{packageName}</Value>
            <Dim>{`${repository} · ${workflowFile} · ${environment}`}</Dim>
          </YStack>
          <Dim>{verified ? "✓ Verified" : "Not set up"}</Dim>
        </XStack>)}
    </YStack>}
  </>;
}
