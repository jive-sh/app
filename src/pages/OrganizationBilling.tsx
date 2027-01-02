import { api } from "@jive-sh/server-client";
import { Array as Arr, Option } from "effect";
import { useState } from "react";
import { Linking } from "react-native";
import { openCardManagement, useBillingCard } from "../billing";
import { cardText, type MyBilling } from "../billingTexts";
import { hasData, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import {
  organizationBillingQuery,
  type BillingLine,
  type BillingTierDefinition,
  type BillingTierId,
  type ManagedOrganizationBilling,
  type MeasuredOrganizationBillingUsage,
  type MeasuredUsage,
  type TierUsageMetric,
} from "../organizationReads";
import { formatFailure, userError } from "../problem";
import { ErrorText, NotTrustedLabel, SmallButton, Text, TrustedLabel, Value } from "../theme/components";
import { drawSome, RowProblem } from "../theme/drawSome";
import { DenseRow, Dim, Fact, Row, RowAction, RowLabel, RowName, RowTop } from "../theme/rows";
import { OUTLINE, RADIUS_CONTROL, RADIUS_SMALL, WEIGHT_STRONG } from "../theme/shape";
import { Spinner, XStack, YStack } from "../theme/tamagui";
import { useMyBilling } from "./BillingDetails";
import { UNKNOWN } from "./deviceTexts";
import type { OrganizationTabProps } from "./organizationTabs";
import {
  billingLineTexts,
  billingLoadError,
  costText,
  dayText,
  isMissingBillingSummaryFunction,
  limitsSyncText,
  monthEndText,
  tierLimitTexts,
  tierUsageMetricTexts,
} from "./organizationTexts";

const PRICING_PAGE_OPEN_PROBLEM = userError(
  "Couldn’t open the pricing page.",
  "Your device couldn’t open the link in a browser.",
  "Try again or open Convex’s pricing page in your browser.",
);

/**
 * Billing: payer and card, active usage-limit tier synced directly to Convex, current billing-period usage
 * against active tier limits, and a comparison of all server-configured tiers (`Free`, `Pro`, `Scale`).
 * Convex hosting and server details live in `Settings`.
 */
export function OrganizationBilling({ organization }: OrganizationTabProps) {
  const [retryCount, setRetryCount] = useState(0);
  return <OrganizationBillingView key={retryCount} organization={organization} onRetry={() => setRetryCount((count) => count + 1)} />;
}

function OrganizationBillingView({
  organization,
  onRetry,
}: Pick<OrganizationTabProps, "organization"> & {
  readonly onRetry: () => void;
}) {
  const { name } = organization;
  const maybeToken = useSessionToken();
  const summaryRead = useLiveQuery(
    organizationBillingQuery,
    whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken, name })),
  );

  // Older `@jive-sh/server` deployments without `billing:organization` fall back to `organizations:billingSnapshot`.
  const useLegacyFallback = summaryRead._tag === "Failed" && isMissingBillingSummaryFunction(summaryRead.error);
  const legacyRead = useLiveQuery(
    api.organizations.billingSnapshot,
    useLegacyFallback ? whenSignedIn(maybeToken, (sessionToken) => ({ sessionToken, name })) : "skip",
  );

  if (useLegacyFallback) {
    return <LegacyOrganizationBilling organization={organization} maybeToken={maybeToken} read={legacyRead} />;
  }

  if (summaryRead._tag === "Failed") {
    const error = billingLoadError(summaryRead.error);
    return (
      <Row role="alert" aria-label="Billing error">
        <ErrorText mt="0" text="left">
          {error.title}
        </ErrorText>
        <Dim>{error.detail}</Dim>
        {error.canRetry && (
          <XStack pt="1">
            <SmallButton emphasis="secondary" onPress={onRetry}>
              Retry
            </SmallButton>
          </XStack>
        )}
      </Row>
    );
  }

  if (summaryRead._tag === "Loading") {
    return (
      <Row items="center" borderBottomWidth={0}>
        <Spinner color="color" />
        <Dim>Loading organization billing tiers and usage…</Dim>
      </Row>
    );
  }

  const billing = summaryRead.data;
  return (
    <>
      {billing.hosting === "none" && (
        <Row>
          <Dim>No Convex server is configured for this organization yet. Managed servers automatically receive per-deployment usage limits.</Dim>
        </Row>
      )}
      {billing.hosting === "selfHosted" && (
        <Row>
          <Dim>Usage-limit tiers apply only to Jive-managed servers. Configure limits directly on your self-hosted Convex deployment.</Dim>
        </Row>
      )}
      {billing.hosting === "managed" && <ManagedBillingContent billing={billing} name={name} maybeToken={maybeToken} />}
    </>
  );
}

function ManagedBillingContent({
  billing,
  name,
  maybeToken,
}: {
  readonly billing: ManagedOrganizationBilling;
  readonly name: string;
  readonly maybeToken: Option.Option<string>;
}) {
  const maybeActiveTier = Arr.findFirst(billing.tiers, ({ id }) => id === billing.tier);
  const sync = limitsSyncText(billing.limitsSync);

  return (
    <>
      {drawSome(maybeToken, (sessionToken) => (
        <Payer sessionToken={sessionToken} name={name} />
      ))}
      <Fact name="Plan">
        <YStack gap="1-5">
          <XStack items="center" flexWrap="wrap" gap="2">
            <XStack bg="primary-background" rounded={RADIUS_SMALL} px="2" py="0-5" self="flex-start">
              <Text color="primary-color" fontSize={14} fontWeight={WEIGHT_STRONG}>
                {Option.match(maybeActiveTier, { onNone: () => billing.tier, onSome: (tier) => `✓ ${tier.name}` })}
              </Text>
            </XStack>
            <Dim fontSize={14}>Monthly deployment limits</Dim>
          </XStack>
          {drawSome(maybeActiveTier, (tier) => (
            <Dim fontSize={14}>{tier.description}</Dim>
          ))}
          {sync.kind === "synced" ? (
            <TrustedLabel>{sync.text}</TrustedLabel>
          ) : sync.kind === "failed" ? (
            <NotTrustedLabel>{sync.text}</NotTrustedLabel>
          ) : (
            <Dim fontSize={14}>{sync.text}</Dim>
          )}
        </YStack>
      </Fact>
      <ManagedUsageSection billing={billing} maybeActiveTier={maybeActiveTier} />
      <TierLimitsComparison tiers={billing.tiers} activeTierId={billing.tier} />
    </>
  );
}

function ManagedUsageSection({
  billing,
  maybeActiveTier,
}: {
  readonly billing: ManagedOrganizationBilling;
  readonly maybeActiveTier: Option.Option<BillingTierDefinition>;
}) {
  const { usage } = billing;
  if (usage.status === "ownersOnly") {
    return (
      <Fact name="Usage">
        <YStack gap="1">
          <Value fontSize={15}>Owners only</Value>
          <Dim fontSize={14}>Current billing-period usage figures are visible to organization owners.</Dim>
        </YStack>
      </Fact>
    );
  }
  if (usage.status === "loading") {
    return (
      <Row role="group" aria-label="Current usage">
        <RowName>Current usage</RowName>
        <XStack items="center" gap="2">
          <Spinner color="color" />
          <Dim fontSize={14}>Waiting for the first usage sample from Convex. Usage is checked hourly and appears once Convex returns a sample.</Dim>
        </XStack>
      </Row>
    );
  }
  if (usage.status === "unavailable") {
    return (
      <Row role="group" aria-label="Current usage">
        <RowName>Current usage</RowName>
        <Value fontSize={15}>Temporarily unavailable</Value>
        <Dim fontSize={14}>Convex did not return usage metrics for this deployment. Usage is checked hourly and appears once Convex returns a sample.</Dim>
      </Row>
    );
  }
  return <MeasuredTierUsage usage={usage} tierName={Option.match(maybeActiveTier, { onNone: () => billing.tier, onSome: ({ name }) => name })} />;
}

function MeasuredTierUsage({ usage, tierName }: { readonly usage: MeasuredOrganizationBillingUsage; readonly tierName: string }) {
  const { complete, monthEndsAt, metrics, lines, prices } = usage;
  const [maybeOpenProblem, setOpenProblem] = useState(Option.none<string>());
  const limitedLabels = new Set(metrics.map(({ label }) => label));
  const extraLines = lines.filter((line) => !limitedLabels.has(line.label));

  return (
    <>
      <Fact name="Projected">
        <Value fontSize={15}>
          {costText(Option.fromUndefinedOr(usage.projectedCost))} by {monthEndText(monthEndsAt)}
        </Value>
      </Fact>
      <YStack role="group" aria-label="Current usage">
        <RowLabel>
          {complete
            ? `This month vs. ${tierName} limits · Resets ${monthEndText(monthEndsAt)} UTC`
            : `This month vs. ${tierName} limits · Loading · Resets ${monthEndText(monthEndsAt)} UTC`}
        </RowLabel>
        {metrics.map((metric) => (
          <TierUsageRow key={metric.key} metric={metric} />
        ))}
      </YStack>
      {extraLines.length > 0 && (
        <YStack role="group" aria-label="This month">
          <RowLabel>Other Convex usage</RowLabel>
          {extraLines.map((line) => (
            <Line key={line.label} line={line} />
          ))}
        </YStack>
      )}
      <Fact name="Prices">
        <RowAction
          aria-label="Prices"
          onPress={() => {
            Linking.openURL(prices.url).then(
              () => setOpenProblem(Option.none()),
              () => setOpenProblem(Option.some(PRICING_PAGE_OPEN_PROBLEM)),
            );
          }}
        >{`Convex ${prices.plan} · ${dayText(prices.readOn)}`}</RowAction>
        <RowProblem maybeProblem={maybeOpenProblem} />
      </Fact>
    </>
  );
}

function TierUsageRow({ metric }: { readonly metric: TierUsageMetric }) {
  const { usageText, warningText, statusText, severity, barPercent, maybePercent } = tierUsageMetricTexts(metric);
  const fillColor = severity === "exceeded" ? "error-color" : severity === "warning" ? "not-trusted-color" : "primary-background";

  return (
    <Row role="group" aria-label={metric.label} py="2-5" gap="1-5">
      <XStack justify="space-between" items="baseline" flexWrap="wrap" gap="2">
        <Text fontSize={15} fontWeight={WEIGHT_STRONG}>
          {metric.label}
        </Text>
        <Text fontSize={15}>{usageText}</Text>
      </XStack>
      <XStack
        role="progressbar"
        aria-label={`${metric.label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        {...Option.match(maybePercent, { onNone: () => ({}), onSome: (now) => ({ "aria-valuenow": now }) })}
        h={8}
        w="100%"
        bg="strip-background"
        borderColor="border-color"
        borderWidth={1}
        rounded={RADIUS_SMALL}
        overflow="hidden"
      >
        <XStack h="100%" w={`${barPercent}%`} bg={fillColor} />
      </XStack>
      <XStack justify="space-between" items="center" flexWrap="wrap" gap="2">
        <Dim fontSize={14}>{warningText}</Dim>
        {severity === "exceeded" ? (
          <ErrorText mt="0" text="right" fontWeight={WEIGHT_STRONG}>
            {statusText}
          </ErrorText>
        ) : severity === "warning" ? (
          <NotTrustedLabel>{statusText}</NotTrustedLabel>
        ) : (
          <Dim fontSize={14}>{statusText}</Dim>
        )}
      </XStack>
    </Row>
  );
}

function TierLimitsComparison({ tiers, activeTierId }: { readonly tiers: ReadonlyArray<BillingTierDefinition>; readonly activeTierId: BillingTierId }) {
  return (
    <YStack role="group" aria-label="Tier limits" px="4" py="3" gap="3">
      <YStack gap="1">
        <RowName>Limits per tier</RowName>
        <Dim fontSize={14}>
          Monthly per-deployment limits are managed at the Jive server level and synced directly to Convex (80% warning, 100% disable per UTC month).
        </Dim>
      </YStack>
      <YStack gap="3">
        {tiers.map((tier) => {
          const isCurrent = tier.id === activeTierId;
          return (
            <YStack
              key={tier.id}
              role="group"
              aria-label={`${tier.name} tier`}
              borderColor={isCurrent ? "primary-background" : "border-color"}
              borderWidth={isCurrent ? 2 : 1}
              rounded={RADIUS_CONTROL}
              bg={isCurrent ? "strip-background" : "background"}
              p="3"
              gap="2"
            >
              <RowTop justify="space-between">
                <Text fontSize={16} fontWeight={WEIGHT_STRONG}>
                  {tier.name}
                </Text>
                {isCurrent ? (
                  <XStack bg="primary-background" rounded={RADIUS_SMALL} px="2" py="0-5">
                    <Text color="primary-color" fontSize={14} fontWeight={WEIGHT_STRONG}>
                      ✓ Current
                    </Text>
                  </XStack>
                ) : (
                  <XStack borderColor="border-color" {...OUTLINE} rounded={RADIUS_SMALL} px="2" py="0-5">
                    <Text fontSize={14}>Available</Text>
                  </XStack>
                )}
              </RowTop>
              <Dim fontSize={14}>{tier.description}</Dim>
              <YStack gap="1-5" pt="1">
                {tier.limits.map((limit) => {
                  const { limitText, warningText } = tierLimitTexts(limit);
                  return (
                    <XStack
                      key={limit.key}
                      justify="space-between"
                      items="baseline"
                      flexWrap="wrap"
                      gap="2"
                      borderTopWidth={1}
                      borderColor="line-color"
                      pt="1-5"
                    >
                      <Text fontSize={14} flex={1} minW={150}>
                        {limit.label}
                      </Text>
                      <YStack items="flex-end">
                        <Text fontSize={14} fontWeight={WEIGHT_STRONG}>
                          {limitText}
                        </Text>
                        <Dim fontSize={14}>{warningText}</Dim>
                      </YStack>
                    </XStack>
                  );
                })}
              </YStack>
            </YStack>
          );
        })}
      </YStack>
    </YStack>
  );
}

/** Fallback renderer when connected to an older `@jive-sh/server` deployment without `billing:organization`. */
function LegacyOrganizationBilling({
  organization,
  maybeToken,
  read,
}: {
  readonly organization: OrganizationTabProps["organization"];
  readonly maybeToken: Option.Option<string>;
  readonly read: ReturnType<typeof useLiveQuery<typeof api.organizations.billingSnapshot>>;
}) {
  const { name } = organization;
  if (read._tag === "Failed") {
    const error = billingLoadError(read.error);
    return (
      <Row>
        <ErrorText mt="0" text="left">
          {error.title}
        </ErrorText>
        <Dim>{error.detail}</Dim>
      </Row>
    );
  }
  if (read._tag === "Loading")
    return (
      <Row items="center" borderBottomWidth={0}>
        <Spinner color="color" />
      </Row>
    );
  const maybeBilling = Option.fromNullOr(read.data);
  const hosting = Option.match(maybeBilling, {
    onSome: (billing) => billing.hosting,
    onNone: () => Option.match(Option.fromUndefinedOr(organization.convexServer), { onNone: () => "none" as const, onSome: (server) => server.hosting }),
  });
  return (
    <>
      {hosting === "none" && (
        <Row>
          <Dim>No Convex server is configured for this organization yet. Managed servers automatically receive per-deployment usage limits.</Dim>
        </Row>
      )}
      {hosting === "selfHosted" && (
        <Row>
          <Dim>Usage-limit tiers apply only to Jive-managed servers. Configure limits directly on your self-hosted Convex deployment.</Dim>
        </Row>
      )}
      {hosting === "managed" && drawSome(maybeToken, (sessionToken) => <Payer sessionToken={sessionToken} name={name} />)}
      {Option.match(maybeBilling, {
        onNone: () =>
          hosting === "managed" ? (
            <Row items="center" borderBottomWidth={0}>
              <Spinner color="color" />
            </Row>
          ) : (
            <></>
          ),
        onSome: (billing) => {
          if (billing.hosting !== "managed") return <></>;
          if (billing.usage.status === "measured") return <LegacyMonth usage={billing.usage} />;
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

function LegacyMonth({ usage }: { readonly usage: MeasuredUsage }) {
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
              () => setOpenProblem(Option.some(PRICING_PAGE_OPEN_PROBLEM)),
            );
          }}
        >{`Convex ${prices.plan} · ${dayText(prices.readOn)}`}</RowAction>
        <RowProblem maybeProblem={maybeOpenProblem} />
      </Fact>
    </>
  );
}

function Line({ line }: { readonly line: BillingLine }) {
  const { used, maybeMeasured, maybeIncluded, maybeProjected } = billingLineTexts(line);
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
      {drawSome(maybeMeasured, (measured) => (
        <Dim fontSize={14} text="right">
          {measured}
        </Dim>
      ))}
      {drawSome(maybeIncluded, (included) => (
        <Dim fontSize={14} text="right">
          {included}
        </Dim>
      ))}
      {drawSome(maybeProjected, (projected) => (
        <Dim fontSize={14} text="right">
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
