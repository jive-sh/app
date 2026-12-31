import type { api } from "@jive-sh/server-client";
import { Option } from "effect";
import type { FunctionReturnType } from "../convex/functions";
import { NotTrustedLabel, Text, TrustedLabel, Value } from "../theme/components";
import { XStack, YStack } from "../theme/tamagui";
import { momentText, programTexts, UNKNOWN } from "./deviceTexts";
import { getPlaceName } from "./placeName";
import type { Content } from "../theme/content";

/** A request as the server describes it. */
export type SignInRequestShown = Extract<FunctionReturnType<typeof api.signInRequests.describe>, object>;
/** What the page shows of any request, which is all the server says of one that expired. */
type RequestDetails = Extract<FunctionReturnType<typeof api.signInRequests.describeExpired>, object>;
type Machine = Extract<RequestDetails["machine"], object>;

const machineText = (machine: Machine): string =>
  Option.match(Option.fromUndefinedOr(machine.keyName), { onNone: () => machine.name, onSome: (keyName) => `${machine.name} · key ${keyName}` });

/**
 * Who asks to sign in, as `@jive-sh/server` describes the request (`signInRequests:describe`, or `:describeExpired` once it
 * expired), in the same labeled fields for every request; one the request doesn't carry reads "unknown". Device is the
 * nickname the account gave the machine (or its operating system's name) with the name of its key, which a copied nickname
 * can't fake. Trust is there to make a fake machine stand out, since one the person never trusted reads as not trusted: ✓ and words,
 * or ⚠ and words on a highlighted box, never colour alone. Location and IP
 * address are labeled unverified: they are what the request came from, not proof of who sent it. Asked by is each program that asked, as its chain from the
 * oldest ancestor to the direct caller.
 */
export function SignInRequestDetails({ request }: { readonly request: RequestDetails }) {
  /** jive 0.12 and older name no machine. */
  const isUnidentified = Option.isSome(Option.fromUndefinedOr(request.unidentifiedMachine));
  const maybeMachine = Option.fromUndefinedOr(request.machine);
  const programs = programTexts(request.callers.map((caller) => caller.programs));
  return (
    <YStack self="stretch" gap="2" maxW={360}>
      <DetailRow label="jive version">
        <MaybeValue maybeText={Option.fromUndefinedOr(request.jiveVersion)} />
      </DetailRow>
      <DetailRow label="device">
        {isUnidentified ? <NotTrustedLabel>⚠ unknown</NotTrustedLabel> : <MaybeValue maybeText={Option.map(maybeMachine, machineText)} />}
      </DetailRow>
      <DetailRow label="trust">
        {isUnidentified || Option.exists(maybeMachine, ({ trusted }) => !trusted) ? (
          <NotTrustedLabel>⚠ Not trusted</NotTrustedLabel>
        ) : Option.isNone(maybeMachine) ? (
          <Value>{UNKNOWN}</Value>
        ) : (
          <TrustedLabel>✓ Trusted</TrustedLabel>
        )}
      </DetailRow>
      <DetailRow label="location (unverified)">
        <MaybeValue maybeText={Option.flatMap(Option.fromUndefinedOr(request.location), getPlaceName)} />
      </DetailRow>
      <DetailRow label="IP address (unverified)">
        <MaybeValue maybeText={Option.fromUndefinedOr(request.ipAddress)} />
      </DetailRow>
      <DetailRow label="time">
        <Value>{momentText(request.requestedAt)}</Value>
      </DetailRow>
      <DetailRow label="asked by">
        {programs.length === 0 ? <Value>{UNKNOWN}</Value> : programs.map((chain, index) => <Value key={index}>{chain}</Value>)}
      </DetailRow>
    </YStack>
  );
}

const MaybeValue = ({ maybeText }: { readonly maybeText: Option.Option<string> }) => <Value>{Option.getOrElse(maybeText, () => UNKNOWN)}</Value>;

/** One labeled field: its label in a fixed-width column, its values stacked beside it. */
export function DetailRow({ label, children }: { readonly label: string; readonly children: Content }) {
  return (
    <XStack role="group" aria-label={label} gap="3">
      <Text color="muted-color" fontSize={14} w={152}>
        {label}
      </Text>
      <YStack flex={1} gap="0-5">
        {children}
      </YStack>
    </XStack>
  );
}
