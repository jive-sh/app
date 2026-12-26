import { Option, pipe } from "effect";
import { makeFunctionReference } from "../convex/functions";
import { dataOf, useOrganizationQuery } from "../liveQueries";
import { CONNECTORS_UNAVAILABLE } from "../organizationConnectorsData";
import type { Organization } from "../session";
import { Value } from "../theme/components";
import type { Content } from "../theme/content";
import { Dim } from "../theme/rows";
import { XStack, YStack } from "../theme/tamagui";

interface Package {
  readonly packageName: string;
  readonly repository: string;
  readonly workflowFile: string;
  readonly environment: string;
  readonly verified: boolean;
}

/** The packages of every npm account, by the account's connection. */
const list = makeFunctionReference<"query", Record<string, never>, Record<string, ReadonlyArray<Package>>>("npmTrust:list");

/** Read-only trusted publishing status for packages linked to this connection. */
export function NpmTrustedPublishing({
  organization,
  connectionId,
  children,
}: {
  readonly organization: Organization;
  readonly connectionId: string;
  readonly children: Content;
}) {
  const packages = useOrganizationQuery(organization, { query: list, args: {}, unavailable: CONNECTORS_UNAVAILABLE });
  const rows = pipe(
    dataOf(packages),
    Option.flatMap((all) => Option.fromUndefinedOr(all[connectionId])),
    Option.getOrElse(() => []),
  );
  return (
    <>
      {children}
      {rows.length > 0 && (
        <YStack px="4" py="3" gap="2">
          <Dim>Trusted publishing</Dim>
          {rows.map(({ packageName, repository, workflowFile, environment, verified }) => (
            <XStack key={packageName} gap="2" items="flex-start" justify="space-between" py="2" borderBottomWidth={1} borderColor="border-color">
              <YStack flex={1} minW={0}>
                <Value>{packageName}</Value>
                <Dim>{`${repository} · ${workflowFile} · ${environment}`}</Dim>
              </YStack>
              <Dim>{verified ? "✓ Verified" : "Not set up"}</Dim>
            </XStack>
          ))}
        </YStack>
      )}
    </>
  );
}
