import { api } from "@jive-sh/server-client";
import { useState } from "react";
import { openCardManagement, openCardSetup, useBillingCard } from "../billing";
import { cardText, type MyBilling } from "../billingTexts";
import { hasData, useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { ActionButton, ErrorText, NotTrustedLabel, Text, TrustedLabel } from "../theme/components";
import { Field } from "../theme/rows";
import { YStack } from "../theme/tamagui";

/** The signed-in account's billing (`billing:mine`), live, or undefined until it loads or when signed out. */
export function useMyBilling(): MyBilling | undefined {
  const sessionToken = useLiveSession();
  const read = useLiveQuery(api.billing.mine, sessionToken === undefined ? "skip" : { sessionToken }, { cache: false });
  return hasData(read) ? read.data : undefined;
}

/**
 * New organization's Billing field: the account's saved card, or the action that saves one on the payment provider's
 * page (Add card) or replaces a failed one (Update card). Once the provider reports the card, `billing:mine` changes
 * and this field, and the Create it unlocks, follow by themselves.
 */
export function BillingField({ billing }: { readonly billing: MyBilling }) {
  const [opening, setOpening] = useState<{ readonly status: "idle" } | { readonly status: "waiting" } | { readonly status: "failed"; readonly problem: string }>({ status: "idle" });
  const card = useBillingCard(billing.server);
  const open = async (page: (url: string) => Promise<void>) => {
    if (billing.server === undefined) return setOpening({ status: "failed", problem: "Billing unavailable" });
    setOpening({ status: "waiting" });
    try {
      await page(billing.server);
    } catch (cause) {
      setOpening({ status: "failed", problem: failureOf(cause) });
    }
  };

  if (billing.managed.status === "allowed") {
    return (
      <Field name="Billing">
        <TrustedLabel>{hasData(card) && card.data !== null ? `✓ ${cardText(card.data)}` : "✓ Card saved"}</TrustedLabel>
      </Field>
    );
  }
  const failed = billing.managed.status === "paymentFailed";
  const page = failed ? openCardManagement : openCardSetup;
  return (
    <Field name="Billing">
      {opening.status === "waiting" ? <Text fontSize={15}>Waiting for Stripe…</Text>
        : <NotTrustedLabel>{failed ? "⚠ Payment failed" : "⚠ No card"}</NotTrustedLabel>}
      <YStack mt="3" items="stretch">
        <ActionButton emphasis={opening.status === "waiting" ? "secondary" : "primary"} onPress={() => void open(page)}>
          {opening.status === "waiting" ? "Open Stripe again" : failed ? "Update card" : "Add card"}
        </ActionButton>
        {opening.status === "failed" ? <ErrorText text="left">{opening.problem}</ErrorText> : null}
      </YStack>
    </Field>
  );
}
