import type { ReactNode } from "react";
import { NotTrustedLabel, Text, TrustedLabel, Value } from "../theme/components";
import { XStack, YStack } from "../theme/tamagui";
import { placeNameOf } from "./placeName";

export interface SignInRequestShown {
  readonly callers: ReadonlyArray<{ readonly programs: ReadonlyArray<string> }>;
  readonly machine?: { readonly name: string; readonly trusted: boolean; readonly keyName?: string };
  readonly ipAddress?: string;
  readonly location?: { readonly city?: string; readonly region?: string; readonly countryCode?: string; readonly latitude: number; readonly longitude: number };
  readonly requestedAt?: number;
  /** Absent when the request doesn't say. */
  readonly jiveVersion?: string;
  /** A program's request naming no machine: from jive 0.12 or older. */
  readonly unidentifiedMachine?: { readonly previousSignInAt?: number };
}

const UNKNOWN = "unknown";

/** `Nov 28, 3:14 PM`, in the device's time zone. */
const momentText = (at: number): string => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");

/**
 * Who asks to sign in, as `@jive-sh/server` describes the request (`signInRequests:describe`), in the same labeled fields
 * for every request; one the request doesn't carry reads "unknown". Device is the nickname the account gave the machine
 * (or its operating system's name) with the name of its key, which a copied nickname can't fake. Trust is there to make a
 * fake machine stand out (Alex, 2026-11-28: "if it shows up as not trusted then it'll immediately be sus"): ✓ and words,
 * or ⚠ and words on a highlighted box, never colour alone. Location and IP
 * address are labeled unverified: they are what the request came from, not proof of who sent it. Asked by is each program that asked, as its chain from the
 * oldest ancestor to the direct caller.
 */
export function SignInRequestDetails({ request }: { readonly request: SignInRequestShown }) {
  const { machine, unidentifiedMachine } = request;
  const programChains = request.callers.map(({ programs }) => programs.join(" › ")).filter((chain) => chain !== "");
  const place = request.location === undefined ? undefined : placeNameOf(request.location);
  return (
    <YStack self="stretch" gap="2" maxW={360}>
      <DetailRow label="jive version"><Value>{request.jiveVersion ?? UNKNOWN}</Value></DetailRow>
      <DetailRow label="device">
        {unidentifiedMachine === undefined
          ? <Value>{machine === undefined ? UNKNOWN : machine.keyName === undefined ? machine.name : `${machine.name} · key ${machine.keyName}`}</Value>
          : <NotTrustedLabel>⚠ unknown</NotTrustedLabel>}
      </DetailRow>
      <DetailRow label="trust">
        {unidentifiedMachine !== undefined || machine?.trusted === false ? <NotTrustedLabel>⚠ Not trusted</NotTrustedLabel>
          : machine === undefined ? <Value>{UNKNOWN}</Value> : <TrustedLabel>✓ Trusted</TrustedLabel>}
      </DetailRow>
      <DetailRow label="location (unverified)"><Value>{place ?? UNKNOWN}</Value></DetailRow>
      <DetailRow label="IP address (unverified)"><Value>{request.ipAddress ?? UNKNOWN}</Value></DetailRow>
      <DetailRow label="time"><Value>{request.requestedAt === undefined ? UNKNOWN : momentText(request.requestedAt)}</Value></DetailRow>
      <DetailRow label="asked by">
        {programChains.length === 0 ? <Value>{UNKNOWN}</Value> : programChains.map((chain, index) => <Value key={index}>{chain}</Value>)}
      </DetailRow>
    </YStack>
  );
}

/** One labeled field: its label in a fixed-width column, its values stacked beside it. */
export function DetailRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <XStack role="group" aria-label={label} gap="3">
      <Text color="muted-color" fontSize={14} w={152}>{label}</Text>
      <YStack flex={1} gap="0-5">{children}</YStack>
    </XStack>
  );
}
