import { useEffect, useState } from "react";
import { loadHistory, messageOf, type HistoryEntry } from "../session";
import { ErrorText, Text } from "../theme/components";
import { Dim } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { historyTexts } from "./deviceTexts";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly entries: ReadonlyArray<HistoryEntry> }
  | { readonly status: "failed"; readonly message: string };

/** A device's login history, opened in its row: each sign-in and request, the newest first, as the server kept it. */
export function DeviceHistory({ deviceId }: { readonly deviceId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let current = true;
    loadHistory(deviceId).then(
      (entries) => { if (current) setState({ status: "shown", entries }); },
      (cause: unknown) => { if (current) setState({ status: "failed", message: `Jive could not read this device's history: ${messageOf(cause)}` }); },
    );
    return () => { current = false; };
  }, [deviceId]);

  return (
    <YStack role="list" aria-label="Login history" borderLeftWidth={2} borderColor="line-color" pl="3" gap="2">
      {state.status === "loading" ? <Spinner color="color" self="flex-start" /> : null}
      {state.status === "failed" ? <ErrorText mt="0" text="left">{state.message}</ErrorText> : null}
      {state.status === "shown" && state.entries.length === 0 ? <Dim>Nothing yet.</Dim> : null}
      {state.status === "shown" ? state.entries.map((entry, index) => {
        const { what, detail } = historyTexts(entry);
        return (
          <YStack key={index} role="listitem">
            <Text fontSize={14}>{what}</Text>
            <Dim fontSize={13}>{detail}</Dim>
          </YStack>
        );
      }) : null}
    </YStack>
  );
}
