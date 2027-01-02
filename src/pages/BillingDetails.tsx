import { api } from "@jive-sh/server-client";
import { Option } from "effect";
import { useState } from "react";
import { openCardManagement, openCardSetup, useBillingCard } from "../billing";
import { cardText, type MyBilling } from "../billingTexts";
import { ignore } from "../ignore";
import { dataOf, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { formatFailure, userError } from "../problem";
import { ErrorText, NotTrustedLabel, PageButton, Text, TrustedLabel } from "../theme/components";
import { Field } from "../theme/rows";
import { YStack } from "../theme/tamagui";

/** The signed-in account's billing (`billing:mine`), live, or none until it loads or when signed out. */
export const useMyBilling = (): Option.Option<MyBilling> =>
  dataOf(
    useLiveQuery(
      api.billing.mine,
      whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
      { cache: false },
    ),
  );

type Opening = { readonly status: "idle" } | { readonly status: "waiting" } | { readonly status: "failed"; readonly problem: string };

/**
 * New organization's Billing field: the account's saved card, or the action that saves one on the payment provider's
 * page (Add card) or replaces a failed one (Update card). Once the provider reports the card, `billing:mine` changes
 * and this field, and the Create it unlocks, follow by themselves.
 */
export function BillingField({ billing }: { readonly billing: MyBilling }) {
  const [opening, setOpening] = useState<Opening>({ status: "idle" });
  const maybeServer = Option.fromUndefinedOr(billing.server);
  const maybeCard = useBillingCard(maybeServer);
  const open = async (whatFailed: string, openPage: (url: string) => Promise<void>) => {
    if (Option.isNone(maybeServer)) {
      return setOpening({
        status: "failed",
        problem: userError(whatFailed, "Jive’s billing server isn’t available right now.", "Try again later."),
      });
    }
    setOpening({ status: "waiting" });
    try {
      await openPage(maybeServer.value);
    } catch (cause) {
      setOpening({ status: "failed", problem: formatFailure(cause, whatFailed) });
    }
  };

  if (billing.managed.status === "allowed") {
    return (
      <Field name="Billing">
        <TrustedLabel>{Option.match(maybeCard, { onNone: () => "✓ Card saved", onSome: (card) => `✓ ${cardText(card)}` })}</TrustedLabel>
      </Field>
    );
  }
  const failed = billing.managed.status === "paymentFailed";
  const waiting = opening.status === "waiting";
  return (
    <Field name="Billing">
      {waiting ? <Text fontSize={15}>Waiting for Stripe…</Text> : <NotTrustedLabel>{failed ? "⚠ Payment failed" : "⚠ No card"}</NotTrustedLabel>}
      <YStack mt="3" items="stretch">
        <PageButton
          emphasis={waiting ? "secondary" : "primary"}
          onPress={() => {
            open(failed ? "Couldn’t open card management." : "Couldn’t open card setup.", failed ? openCardManagement : openCardSetup).catch(ignore);
          }}
        >
          {waiting ? "Open Stripe again" : failed ? "Update card" : "Add card"}
        </PageButton>
        {opening.status === "failed" && <ErrorText text="left">{opening.problem}</ErrorText>}
      </YStack>
    </Field>
  );
}
