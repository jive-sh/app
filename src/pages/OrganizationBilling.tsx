import { loadUsage, type Organization, type OrganizationUsage } from "../session";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Fact, RowLabel } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { usageLines, usageLoading } from "../usageFigure/format";
import { useOrganizationRead } from "./useOrganizationRead";

const UNKNOWN = "unknown";

/** Billing: where the organization's server is hosted and, when Jive hosts it, what it used this month. */
export function OrganizationBilling({ organization: { name, convexServer } }: { readonly organization: Organization }) {
  return (
    <>
      <Fact name="Hosting"><Value fontSize={15}>{convexServer === undefined ? "None" : convexServer.hosting === "managed" ? "Managed" : "Self-hosted"}</Value></Fact>
      {convexServer?.hosting === "selfHosted" ? <Fact name="Address"><Value fontSize={15}>{convexServer.url}</Value></Fact> : null}
      {convexServer?.hosting === "managed" ? <ThisMonth name={name} /> : null}
    </>
  );
}

const usageOf = async (name: string): Promise<OrganizationUsage | undefined> => (await loadUsage()).find((organization) => organization.name === name)?.usage;

function ThisMonth({ name }: { readonly name: string }) {
  const read = useOrganizationRead({ name, read: usageOf });
  return (
    <YStack role="group" aria-label="This month">
      <RowLabel>This month</RowLabel>
      {read.status === "loading" ? <DenseRow><Spinner color="color" self="flex-start" /></DenseRow> : null}
      {read.status === "failed" ? <DenseRow><ErrorText mt="0" text="left">{read.message}</ErrorText></DenseRow> : null}
      {read.status === "shown" ? <Usage usage={read.answer} /> : null}
    </YStack>
  );
}

function Usage({ usage }: { readonly usage: OrganizationUsage | undefined }) {
  if (usage === undefined || usage.status === "unavailable") return <DenseRow><Dim>{UNKNOWN}</Dim></DenseRow>;
  const loading = usageLoading(usage.seedStatus);
  return (
    <>
      {usage.metrics.length === 0 ? <DenseRow><Dim>None</Dim></DenseRow> : null}
      {usageLines(usage.metrics).map(({ label, figure }) => (
        <Fact key={label} name={label} dense><Text fontSize={15} text="right">{figure}</Text></Fact>
      ))}
      {loading === undefined ? null : <DenseRow><Dim>{loading}</Dim></DenseRow>}
    </>
  );
}
