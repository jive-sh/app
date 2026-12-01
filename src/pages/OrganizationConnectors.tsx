import type { Organization } from "../session";
import { Value } from "../theme/components";
import { DenseRow, Dim, RowName } from "../theme/rows";
import { YStack } from "../theme/tamagui";

/** Connectors: GitHub, with the organization's repositories under it. */
export function OrganizationConnectors({ organization: { codeRepositories } }: { readonly organization: Organization }) {
  return (
    <YStack role="group" aria-label="GitHub">
      <DenseRow pt="4"><RowName>GitHub</RowName></DenseRow>
      {codeRepositories.length === 0 ? <DenseRow><Dim>None</Dim></DenseRow> : codeRepositories.map(({ owner, name }) => <DenseRow key={`${owner}/${name}`}><Value fontSize={15}>{owner}/{name}</Value></DenseRow>)}
    </YStack>
  );
}
