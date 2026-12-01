import { useState } from "react";
import { Linking } from "react-native";
import { loadBilling, type BillingLine, type MeasuredUsage } from "../organizationReads";
import { ErrorText, Text, Value } from "../theme/components";
import { DenseRow, Dim, Fact, Row, RowAction, RowLabel } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import type { OrganizationPageProps } from "./organizationTabs";
import { billingLineTexts, costText, dayText, monthEndText, UNKNOWN, hasZeroUsage } from "./organizationTexts";
import { useOrganizationRead } from "./useOrganizationRead";

const HOSTINGS = { none: "None", selfHosted: "Self-hosted", managed: "Managed" } as const;

/** Billing: where the organization's server is hosted and, when Jive hosts it, what it used this month and what that comes to. */
export function OrganizationBilling({ organization: { name } }: OrganizationPageProps) {
  const read = useOrganizationRead({ name, read: loadBilling });
  if (read.status === "loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  if (read.status === "failed") return <Row><ErrorText mt="0" text="left">{read.message}</ErrorText></Row>;
  const billing = read.answer;
  return (
    <>
      <Fact name="Hosting"><Value fontSize={15}>{HOSTINGS[billing.hosting]}</Value></Fact>
      {billing.hosting !== "managed" ? null
        : billing.usage.status === "ownersOnly" ? <Fact name="Usage"><Value fontSize={15}>Owners only</Value></Fact>
          : billing.usage.status === "unavailable" ? <Fact name="Usage"><Value fontSize={15}>{UNKNOWN}</Value></Fact>
            : <Month usage={billing.usage} />}
    </>
  );
}

function Month({ usage: { complete, monthEndsAt, projectedCost, prices, lines } }: { readonly usage: MeasuredUsage }) {
  const [expanded, setExpanded] = useState(false);
  const zero = lines.filter(hasZeroUsage);
  const visible = lines.filter((line) => !hasZeroUsage(line));
  return (
    <>
      <Fact name="Projected"><Value fontSize={15}>{costText(projectedCost)} by {monthEndText(monthEndsAt)}</Value></Fact>
      <YStack role="group" aria-label="This month">
        <RowLabel>{complete ? "This month" : "This month · Loading"}</RowLabel>
        {visible.map((line) => <Line key={line.label} line={line} />)}
        {zero.length === 0 ? null : (
          <DenseRow role="button" tabIndex={0} aria-label="Zero usage" aria-expanded={expanded} cursor="pointer" onPress={() => setExpanded(!expanded)}>
            <XStack items="center" minH={40} gap="3">
              <Text fontSize={15} flex={1}>Zero usage {expanded ? "▴" : "▾"}</Text>
              <Dim>{String(zero.length)}</Dim>
            </XStack>
          </DenseRow>
        )}
        {expanded ? zero.map((line) => <Line key={line.label} line={line} />) : null}
      </YStack>
      <Fact name="Prices">
        <RowAction label="Prices" onPress={() => void Linking.openURL(prices.url)}>{`Convex ${prices.plan} · ${dayText(prices.readOn)}`}</RowAction>
      </Fact>
    </>
  );
}

function Line({ line }: { readonly line: BillingLine }) {
  const { used, included, projected } = billingLineTexts(line);
  return (
    <DenseRow role="group" aria-label={line.label}>
      <XStack gap="3">
        <Text fontSize={15} flex={1}>{line.label}</Text>
        <Text fontSize={15} text="right">{used}</Text>
      </XStack>
      {included === undefined ? null : <Dim fontSize={13} text="right">{included}</Dim>}
      {projected === undefined ? null : <Dim fontSize={13} text="right">{projected}</Dim>}
    </DenseRow>
  );
}
