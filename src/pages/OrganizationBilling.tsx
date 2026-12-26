import { api } from "@jive-sh/server-client";
import { hasData, useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { useState } from "react";
import { Linking } from "react-native";
import type { BillingLine, MeasuredUsage } from "../organizationReads";
import { ErrorText, NotTrustedLabel, Text, TrustedLabel, Value } from "../theme/components";
import { DenseRow, Dim, Fact, Row, RowAction, RowLabel } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import type { OrganizationPageProps } from "./organizationTabs";
import { billingLineTexts, costText, dayText, monthEndText, UNKNOWN } from "./organizationTexts";
import { openCardManagement, useBillingCard } from "../billing";
import { cardText } from "../billingTexts";
import { useMyBilling } from "./BillingDetails";

const HOSTINGS = { none: "None", selfHosted: "Self-hosted", managed: "Managed" } as const;

/**
 * Billing: where the organization's server is hosted and, when Jive hosts it, who pays for it (`billing:payer`), the
 * card it is paid with when that is the signed-in account's, and what it used this month and what that comes to.
 */
export function OrganizationBilling({ organization: { name, convexServer } }: OrganizationPageProps) {
  const sessionToken = useLiveSession();
  const read = useLiveQuery(api.organizations.billingSnapshot, sessionToken === undefined ? "skip" : { sessionToken, name });
  if (read._tag === "Failed") return <Row><ErrorText mt="0" text="left">{failureOf(read.error)}</ErrorText></Row>;
  if (read._tag === "Loading") return <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>;
  const billing = read.data;
  const hosting = billing?.hosting ?? convexServer?.hosting ?? "none";
  return (
    <>
      <Fact name="Hosting"><Value fontSize={15}>{HOSTINGS[hosting]}</Value></Fact>
      {hosting === "managed" && sessionToken !== undefined ? <Payer sessionToken={sessionToken} name={name} /> : null}
      {billing === null ? <Row items="center" borderBottomWidth={0}><Spinner color="color" /></Row>
        : billing.hosting !== "managed" ? null
        : billing.usage.status === "ownersOnly" ? <Fact name="Usage"><Value fontSize={15}>Owners only</Value></Fact>
          : billing.usage.status === "unavailable" ? <Fact name="Usage"><Value fontSize={15}>{UNKNOWN}</Value></Fact>
            : <Month usage={billing.usage} />}
    </>
  );
}

function Month({ usage: { complete, monthEndsAt, projectedCost, prices, lines } }: { readonly usage: MeasuredUsage }) {
  return (
    <>
      <Fact name="Projected"><Value fontSize={15}>{costText(projectedCost)} by {monthEndText(monthEndsAt)}</Value></Fact>
      <YStack role="group" aria-label="This month">
        <RowLabel>{complete ? "This month" : "This month · Loading"}</RowLabel>
        {lines.map((line) => <Line key={line.label} line={line} />)}
      </YStack>
      <Fact name="Prices">
        <RowAction aria-label="Prices" onPress={() => void Linking.openURL(prices.url)}>{`Convex ${prices.plan} · ${dayText(prices.readOn)}`}</RowAction>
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

/** Who pays for a managed organization's server and, when it is the signed-in account, its card and Update card. */
function Payer({ sessionToken, name }: { readonly sessionToken: string; readonly name: string }) {
  const payer = useLiveQuery(api.billing.payer, { sessionToken, name }, { cache: false });
  if (!hasData(payer) || payer.data.kind === "none") return null;
  const paid = payer.data;
  return (
    <>
      <Fact name="Paid by"><Value fontSize={15}>{paid.kind === "jive" ? "Jive" : paid.you ? `${paid.username} (you)` : paid.username}</Value></Fact>
      {paid.kind === "account" && paid.you ? <PayerCard /> : null}
    </>
  );
}

function PayerCard() {
  const mine = useMyBilling();
  const card = useBillingCard(mine?.server);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  if (mine?.server === undefined) return null;
  const server = mine.server;
  const label = mine.status === "paymentFailed" ? <NotTrustedLabel>⚠ Payment failed</NotTrustedLabel>
    : hasData(card) && card.data !== null ? <TrustedLabel>{`✓ ${cardText(card.data)}`}</TrustedLabel>
      : <Value fontSize={15}>{UNKNOWN}</Value>;
  return (
    <Fact name="Card">
      {label}
      <RowAction aria-label="Update card" onPress={() => void openCardManagement(server).catch((cause: unknown) => setProblem(failureOf(cause)))}>Update card</RowAction>
      {problem === undefined ? null : <ErrorText mt="0" text="left">{problem}</ErrorText>}
    </Fact>
  );
}
