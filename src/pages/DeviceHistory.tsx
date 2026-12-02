import { api } from "@jive-sh/server-client";
import { useLiveQuery, useLiveSession } from "../liveQueries";
import { failureOf } from "../problem";
import { ErrorText, Text } from "../theme/components";
import { Dim } from "../theme/rows";
import { Spinner, YStack } from "../theme/tamagui";
import { historyTexts } from "./deviceTexts";

/** A device's login history, opened in its row: each sign-in and request, the newest first, as the server kept it. */
export function DeviceHistory({ deviceId }: { readonly deviceId: string }) {
  const token = useLiveSession();
  const query = useLiveQuery(api.linkedDevices.history, token === undefined ? "skip" : { sessionToken: token, deviceId });

  return (
    <YStack role="list" aria-label="Login history" borderLeftWidth={2} borderColor="line-color" pl="3" gap="2">
      {query.status === "pending" ? <Spinner color="color" self="flex-start" /> : null}
      {query.status === "error" ? <ErrorText mt="0" text="left">{failureOf(query.error)}</ErrorText> : null}
      {query.status === "success" && query.data.length === 0 ? <Dim>None</Dim> : null}
      {query.status === "success" ? query.data.map((entry, index) => {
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
