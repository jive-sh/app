import { api } from "@jive-sh/server-client";
import { Array as Arr, Option } from "effect";
import { nameAccount, nameRequester, timeLeftText, type ActionRequest, type NamedAccount, type Standing } from "../actionRequests";
import { dataOf, useLiveQuery, useSessionToken, whenSignedIn } from "../liveQueries";
import { useOrganizationUsers } from "../organizationUsersData";
import { NotTrustedLabel, TrustedLabel, Value } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { RowTop, Tag } from "../theme/rows";
import { WEIGHT_STRONG } from "../theme/shape";
import { YStack } from "../theme/tamagui";
import { kindText, STATUS_TEXTS, usedText } from "./actionRequestTexts";
import { deviceNameOf, momentText, UNKNOWN } from "./deviceTexts";
import { DetailRow } from "./SignInRequestDetails";

/** What an account or an agent reads as, before and after the organization's members are known. */
const nameText = ({ named, isLoading }: { readonly named: NamedAccount; readonly isLoading: boolean }): string =>
  Option.getOrElse(named.maybeName, () => (isLoading ? "Loading…" : UNKNOWN));

/** Who asked, by name. The request carries only an account's id, so Jive's list of the organization's members names it. */
export function useRequester({ organization, request }: { readonly organization: string; readonly request: ActionRequest }) {
  const users = useOrganizationUsers(organization);
  const members = Option.match(dataOf(users), { onNone: () => [], onSome: (listed) => listed.users });
  const isLoading = users._tag === "Loading";
  const requester = nameRequester({ request, members });
  return {
    name: nameText({ named: requester, isLoading }),
    isYou: requester.isYou,
    /** Who decided it, "You" for this account, and none while nobody has. */
    maybeDecider: Option.map(request.maybeDecidedBy, (accountId) => {
      const decider = nameAccount({ accountId, members });
      return decider.isYou ? "You" : nameText({ named: decider, isLoading });
    }),
  };
}

/** The device a person asked from: as this account names it when it is one of its own, else as the request does, which an older server leaves out. */
function DeviceName({ request }: { readonly request: ActionRequest }) {
  const devices = useLiveQuery(
    api.linkedDevices.list,
    whenSignedIn(useSessionToken(), (sessionToken) => ({ sessionToken })),
    { cache: false },
  );
  const maybeOwn = Option.flatMap(dataOf(devices), (listed) =>
    Arr.findFirst(listed.devices, ({ deviceId }) => Option.contains(request.maybeDeviceId, deviceId)),
  );
  const maybeName = Option.orElse(Option.map(maybeOwn, deviceNameOf), () => request.maybeDeviceName);
  return <Value>{Option.getOrElse(maybeName, () => UNKNOWN)}</Value>;
}

const StatusLabel = ({ standing }: { readonly standing: Standing }) =>
  standing === "approved" || standing === "used" ? (
    <TrustedLabel>{STATUS_TEXTS[standing]}</TrustedLabel>
  ) : (
    <Value fontWeight={WEIGHT_STRONG}>{STATUS_TEXTS[standing]}</Value>
  );

const DECIDED_LABELS = { approved: "approved by", used: "approved by", lapsed: "approved by", denied: "denied by" } as const;

/** What an ended request shows above what was asked. */
function EndedFields({
  request,
  standing,
  maybeDecider,
}: {
  readonly request: ActionRequest;
  readonly standing: Exclude<Standing, "waiting">;
  readonly maybeDecider: Option.Option<string>;
}) {
  const decided = [...Option.toArray(maybeDecider), ...Option.toArray(Option.map(request.maybeDecidedAt, momentText))].join(" · ");
  return (
    <>
      <DetailRow label="status">
        <StatusLabel standing={standing} />
      </DetailRow>
      {standing === "expired" ? (
        <DetailRow label="expired">
          <Value>{momentText(request.expiresAt)}</Value>
        </DetailRow>
      ) : (
        <DetailRow label={DECIDED_LABELS[standing]}>
          <Value>{decided === "" ? UNKNOWN : decided}</Value>
        </DetailRow>
      )}
      {(standing === "approved" || standing === "used" || standing === "lapsed") && (
        <DetailRow label="used">
          <Value>{usedText({ standing, request })}</Value>
        </DetailRow>
      )}
    </>
  );
}

/**
 * What a person decides from, in the same labeled fields as a sign-in request, and only what the organization's server
 * said of it, but for the names of accounts and devices. A field the request doesn't carry reads "unknown".
 */
export function ActionRequestDetails({
  organization,
  request,
  standing,
  now,
  maybeProblemLabel,
}: {
  readonly organization: string;
  readonly request: ActionRequest;
  readonly standing: Standing;
  readonly now: number;
  /** Marks a request that waits still because the last answer to it failed. */
  readonly maybeProblemLabel: Option.Option<string>;
}) {
  const requester = useRequester({ organization, request });
  const isWaiting = standing === "waiting";
  return (
    <YStack self="stretch" gap="2" maxW={360}>
      {standing === "waiting" ? (
        <>
          {drawSome(maybeProblemLabel, (label) => (
            <DetailRow label="status">
              <NotTrustedLabel>{label}</NotTrustedLabel>
            </DetailRow>
          ))}
          <DetailRow label="organization">
            <Value>{organization}</Value>
          </DetailRow>
        </>
      ) : (
        <EndedFields request={request} standing={standing} maybeDecider={requester.maybeDecider} />
      )}
      <DetailRow label="asked by">
        <RowTop>
          <Tag>{kindText(request)}</Tag>
          <Value shrink={1} minW={0}>
            {requester.name}
          </Value>
          {requester.isYou && <Tag>You</Tag>}
        </RowTop>
      </DetailRow>
      {isWaiting && request.actor === "agent" && (
        <DetailRow label="step">
          <Value>{Option.getOrElse(request.maybeStep, () => UNKNOWN)}</Value>
        </DetailRow>
      )}
      {isWaiting && request.actor === "human" && (
        <DetailRow label="device">
          <DeviceName request={request} />
        </DetailRow>
      )}
      <DetailRow label="action">
        <Value fontWeight={WEIGHT_STRONG}>{request.actionLabel}</Value>
      </DetailRow>
      <DetailRow label="on">
        <Value>{request.resourceTypeLabel}</Value>
        <Value>{request.targetLabel}</Value>
      </DetailRow>
      <DetailRow label="change">
        <Value>{request.changeSummary}</Value>
      </DetailRow>
      {isWaiting && (
        <>
          <DetailRow label="rule">
            <Value>{Option.getOrElse(request.maybeRule, () => UNKNOWN)}</Value>
          </DetailRow>
          <DetailRow label="time">
            <Value>{momentText(request.createdAt)}</Value>
          </DetailRow>
          <DetailRow label="expires">
            <Value>{momentText(request.expiresAt)}</Value>
            <Value>{timeLeftText({ endsAt: request.endsAt, now })}</Value>
          </DetailRow>
        </>
      )}
    </YStack>
  );
}
