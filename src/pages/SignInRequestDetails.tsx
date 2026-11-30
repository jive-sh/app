import type { ReactNode } from "react";
import { XStack, YStack } from "../theme/tamagui";
import { NotTrustedLabel, Text, TrustedLabel, Value } from "../theme/components";

export interface SignInRequestShown {
  readonly callers: ReadonlyArray<{ readonly programs: ReadonlyArray<string> }>;
  readonly machine?: { readonly name: string; readonly trusted: boolean; readonly keyName?: string };
  readonly ipAddress?: string;
  readonly location?: { readonly city?: string; readonly region?: string; readonly countryCode?: string; readonly latitude: number; readonly longitude: number };
  /** A program's request naming no machine (jive 0.12 or older); `previousSignInAt` is when that machine last signed in. */
  readonly unidentifiedMachine?: { readonly previousSignInAt?: number };
}

/** `Toronto, Ontario, CA`, or nothing when the server placed the address no closer than coordinates. */
export const placeNameOf = (location: { readonly city?: string; readonly region?: string; readonly countryCode?: string }): string | undefined => {
  const parts = [location.city, location.region, location.countryCode].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(", ");
};

/**
 * Who asks to sign in, as `@jive-sh/server` describes the request (`signInRequests:describe`): each program that
 * asked, as its chain of program names from the oldest ancestor to the direct caller; the machine, by the nickname the
 * account gave it (or its operating system's name), the name of its key, and whether the account trusts it; and where
 * the request came from. Trust is a label whose job is to make a fake machine stand out (Alex, 2026-11-28: "if it shows
 * up as not trusted then it'll immediately be sus"): a trusted machine gets a green ✓ and the words "Trusted machine",
 * an untrusted one a ⚠ and "Not trusted" on a highlighted row, so the two differ in symbol, words and shape, never in
 * color alone. A row the request doesn't carry is left out: the Jive app and jive 0.12 or older name no machine or
 * programs.
 */
export function SignInRequestDetails({ request }: { readonly request: SignInRequestShown }) {
  const programChains = request.callers.map(({ programs }) => programs.join(" › ")).filter((chain) => chain !== "");
  return (
    <YStack self="stretch" gap="2" maxW={360}>
      {programChains.length > 0 ? (
        <DetailRow label="Asked by">
          {programChains.map((chain, index) => <Value key={index}>{chain}</Value>)}
        </DetailRow>
      ) : null}
      {request.machine !== undefined ? (
        <>
          <DetailRow label="Machine"><Value>{request.machine.name}</Value></DetailRow>
          {request.machine.keyName !== undefined ? (
            <DetailRow label="Key"><Value>{request.machine.keyName}</Value></DetailRow>
          ) : null}
          <DetailRow label="Trust">
            {request.machine.trusted ? <TrustedLabel>✓ Trusted machine</TrustedLabel> : <NotTrustedLabel>⚠ Not trusted</NotTrustedLabel>}
          </DetailRow>
        </>
      ) : null}
      {request.unidentifiedMachine !== undefined ? (
        <>
          <DetailRow label="Machine">
            <NotTrustedLabel>⚠ Unknown machine</NotTrustedLabel>
            <Value>An old version of jive that can't say which machine it is. Upgrade jive on that machine (jive upgrade) to see its name and where it is.</Value>
          </DetailRow>
          {request.unidentifiedMachine.previousSignInAt !== undefined ? (
            <DetailRow label="Last signed in"><Value>{new Date(request.unidentifiedMachine.previousSignInAt).toLocaleString()}</Value></DetailRow>
          ) : null}
        </>
      ) : null}
      {request.location !== undefined && placeNameOf(request.location) !== undefined ? (
        <DetailRow label="Near"><Value>{placeNameOf(request.location)}</Value></DetailRow>
      ) : null}
      {request.ipAddress !== undefined ? (
        <DetailRow label="IP address"><Value>{request.ipAddress}</Value></DetailRow>
      ) : null}
    </YStack>
  );
}

/** One labelled row: its label in a fixed-width column, its values stacked beside it. */
export function DetailRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <XStack role="group" aria-label={label} gap="3">
      <Text color="muted-color" fontSize={14} w={104}>{label}</Text>
      <YStack flex={1} gap="0-5">{children}</YStack>
    </XStack>
  );
}
