import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { hasData, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { formatFailure, userError } from "../problem";
import { useState } from "react";
import { Linking } from "react-native";
import type { BillingLine, MeasuredUsage } from "../organizationReads";
import { ErrorText, NotTrustedLabel, Text, TrustedLabel, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { DenseRow, Dim, Fact, Row, RowAction, RowLabel } from "../theme/rows";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import type { OrganizationTabProps } from "./organizationTabs";
import { UNKNOWN } from "./deviceTexts";
import { billingLineTexts, costText, dayText, monthEndText } from "./organizationTexts";
import { openCardManagement, useBillingCard } from "../billing";
import { cardText, type MyBilling } from "../billingTexts";
import { useMyBilling } from "./BillingDetails";

const HOSTINGS = { none: "None", selfHosted: "Self-hosted", managed: "Managed" } as const;

/**
 * Billing: where the organization's server is hosted and, when Jive hosts it, who pays for it (`billing:payer`), the
 * card it is paid with when that is the signed-in account's, and what it used this month and what that comes to.
 */
export function OrganizationBilling({ organization }: OrganizationTabProps) {
  const { name } = organization;
  const maybeToken = useSessionToken();
  const read = useLiveQuery(
    api.organizations.billingSnapshot,
    whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken, name })),
  );
  if (read._tag === "Failed")
    return (
      <Row>
        <ErrorText mt="0" text="left">
          {formatFailure(read.error, "Couldn’t load billing details.")}
        </ErrorText>
      </Row>
    );
  if (read._tag === "Loading")
    return (
      <Row items="center" borderBottomWidth={0}>
        <Spinner color="color" />
      </Row>
    );
  /** None while the server hasn't read it yet. */
  const maybeBilling = Option.fromNullOr(read.data);
  const hosting = Option.match(maybeBilling, {
    onSome: (billing) => billing.hosting,
    onNone: () => Option.match(Option.fromUndefinedOr(organization.convexServer), { onNone: () => "none" as const, onSome: (server) => server.hosting }),
  });
  return (
    <>
      <Fact name="Hosting">
        <Value fontSize={15}>{HOSTINGS[hosting]}</Value>
      </Fact>
      {hosting === "managed" && drawSome(maybeToken, (sessionToken) => <Payer sessionToken={sessionToken} name={name} />)}
      {Option.match(maybeBilling, {
        onNone: () => (
          <Row items="center" borderBottomWidth={0}>
            <Spinner color="color" />
          </Row>
        ),
        onSome: (billing) => {
          if (billing.hosting !== "managed") return <></>;
          if (billing.usage.status === "measured") return <Month usage={billing.usage} />;
          return (
            <Fact name="Usage">
              <Value fontSize={15}>{billing.usage.status === "ownersOnly" ? "Owners only" : UNKNOWN}</Value>
            </Fact>
          );
        },
      })}
    </>
  );
}

function Month({ usage }: { readonly usage: MeasuredUsage }) {
  const { complete, monthEndsAt, prices, lines } = usage;
  const [maybeOpenProblem, setOpenProblem] = useState(Option.none<string>());
  return (
    <>
      <Fact name="Projected">
        <Value fontSize={15}>
          {costText(Option.fromUndefinedOr(usage.projectedCost))} by {monthEndText(monthEndsAt)}
        </Value>
      </Fact>
      <YStack role="group" aria-label="This month">
        <RowLabel>{complete ? "This month" : "This month · Loading"}</RowLabel>
        {lines.map((line) => (
          <Line key={line.label} line={line} />
        ))}
      </YStack>
      <Fact name="Prices">
        <RowAction
          aria-label="Prices"
          onPress={() => {
            Linking.openURL(prices.url).then(
              () => setOpenProblem(Option.none()),
              () =>
                setOpenProblem(
                  Option.some(
                    userError(
                      "Couldn’t open the pricing page.",
                      "Your device couldn’t open the link in a browser.",
                      "Try again or open Convex’s pricing page in your browser.",
                    ),
                  ),
                ),
            );
          }}
        >{`Convex ${prices.plan} · ${dayText(prices.readOn)}`}</RowAction>
        <RowProblem maybeProblem={maybeOpenProblem} />
      </Fact>
    </>
  );
}

function Line({ line }: { readonly line: BillingLine }) {
  const { used, maybeIncluded, maybeProjected } = billingLineTexts(line);
  return (
    <DenseRow role="group" aria-label={line.label}>
      <XStack gap="3">
        <Text fontSize={15} flex={1}>
          {line.label}
        </Text>
        <Text fontSize={15} text="right">
          {used}
        </Text>
      </XStack>
      {drawSome(maybeIncluded, (included) => (
        <Dim fontSize={13} text="right">
          {included}
        </Dim>
      ))}
      {drawSome(maybeProjected, (projected) => (
        <Dim fontSize={13} text="right">
          {projected}
        </Dim>
      ))}
    </DenseRow>
  );
}

/** Who pays for a managed organization's server and, when it is the signed-in account, its card and Update card. */
function Payer({ sessionToken, name }: { readonly sessionToken: string; readonly name: string }) {
  const payer = useLiveQuery(api.billing.payer, { sessionToken, name }, { cache: false });
  if (!hasData(payer) || payer.data.kind === "none") return <></>;
  const paid = payer.data;
  return (
    <>
      <Fact name="Paid by">
        <Value fontSize={15}>{paid.kind === "jive" ? "Jive" : paid.you ? `${paid.username} (you)` : paid.username}</Value>
      </Fact>
      {paid.kind === "account" && paid.you && <PayerCard />}
    </>
  );
}

function PayerCard() {
  const maybeMine = useMyBilling();
  return drawSome(maybeMine, (mine) => drawSome(Option.fromUndefinedOr(mine.server), (server) => <SavedCard mine={mine} server={server} />));
}

function SavedCard({ mine, server }: { readonly mine: MyBilling; readonly server: string }) {
  const maybeCard = useBillingCard(Option.some(server));
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const paymentFailed = Option.contains(Option.fromUndefinedOr(mine.status), "paymentFailed");
  return (
    <Fact name="Card">
      {paymentFailed ? (
        <NotTrustedLabel>⚠ Payment failed</NotTrustedLabel>
      ) : (
        Option.match(maybeCard, {
          onNone: () => <Value fontSize={15}>{UNKNOWN}</Value>,
          onSome: (card) => <TrustedLabel>{`✓ ${cardText(card)}`}</TrustedLabel>,
        })
      )}
      <RowAction
        aria-label="Update card"
        onPress={() => {
          openCardManagement(server).catch((cause: unknown) => setProblem(Option.some(formatFailure(cause, "Couldn’t open card management."))));
        }}
      >
        Update card
      </RowAction>
      <RowProblem maybeProblem={maybeProblem} />
    </Fact>
  );
}
