import { Option } from "effect";
import { useEffect } from "react";
import { timeLeftText, type HeardFromServers } from "../actionRequests";
import { useWaitingRequests, type WaitingRequest } from "../actionRequestsData";
import type { ApprovalAddress } from "../place";
import { formatFailure } from "../problem";
import { ErrorText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowName, RowTop, Tag } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { useRequester } from "./ActionRequestDetails";
import { COULDNT_LIST, COULDNT_LIST_ORGANIZATIONS, kindText, NOTHING_WAITING, waitingForText } from "./actionRequestTexts";

/**
 * What waits for this account's answer, from all its organizations in one list, which follows their servers by itself.
 * Nothing is decided here: each row opens the whole request. An organization that didn't answer, or whose server can't
 * say, is named, so "Nothing waiting for you" is shown only once every one of them has answered.
 */
export function ApprovalsPage({
  onHeard,
  onOpen,
}: {
  /** The same function each time. It hears what the servers say, for the count beside the tabs. */
  readonly onHeard: (heard: HeardFromServers) => void;
  readonly onOpen: (address: ApprovalAddress) => void;
}) {
  const { organizations, requests, unanswered, failed, now, maybeHeard } = useWaitingRequests();
  useEffect(() => {
    if (Option.isSome(maybeHeard)) onHeard(maybeHeard.value);
  }, [maybeHeard, onHeard]);
  const isNothingWaiting = organizations._tag === "Live" && requests.length === 0 && unanswered.length === 0 && failed.length === 0;
  return (
    <PageColumn>
      {organizations._tag === "Loading" && (
        <Row items="center" borderBottomWidth={0}>
          <Spinner color="color" />
        </Row>
      )}
      {organizations._tag === "Failed" && (
        <Row>
          <ErrorText mt="0" text="left">
            {formatFailure(organizations.error, COULDNT_LIST_ORGANIZATIONS)}
          </ErrorText>
        </Row>
      )}
      {requests.map((one) => (
        <WaitingRow key={one.organization + " " + one.request.challengeId} waiting={one} now={now} onOpen={onOpen} />
      ))}
      {failed.map(({ organization, error }) => (
        <Row key={organization} role="group" aria-label={`Organization ${organization}`}>
          <RowName>{organization}</RowName>
          <ErrorText mt="0" text="left">
            {formatFailure(error, COULDNT_LIST)}
          </ErrorText>
        </Row>
      ))}
      {unanswered.length > 0 && (
        <Row borderBottomWidth={0}>
          <Dim>{waitingForText(unanswered)}</Dim>
        </Row>
      )}
      {isNothingWaiting && (
        <Row borderBottomWidth={0}>
          <Dim>{NOTHING_WAITING}</Dim>
        </Row>
      )}
      {organizations._tag === "Saved" && (
        <Row borderBottomWidth={0}>
          <Dim>{waitingForText(["Jive"])}</Dim>
        </Row>
      )}
    </PageColumn>
  );
}

function WaitingRow({
  waiting: { organization, request },
  now,
  onOpen,
}: {
  readonly waiting: WaitingRequest;
  readonly now: number;
  readonly onOpen: (address: ApprovalAddress) => void;
}) {
  const { name, isYou } = useRequester({ organization, request });
  const { challengeId, actionLabel, targetLabel, endsAt } = request;
  return (
    <Row role="group" aria-label={`Request ${actionLabel} on ${targetLabel}`}>
      <RowTop>
        <RowName shrink={1} minW={0}>
          {actionLabel}
        </RowName>
        <Tag>{kindText(request)}</Tag>
        {isYou && <Tag>You</Tag>}
      </RowTop>
      <Dim>{targetLabel}</Dim>
      <Dim>{`${name} · in ${organization} · ${timeLeftText({ endsAt, now })}`}</Dim>
      <RowActions>
        <RowAction aria-label={`Review ${actionLabel} on ${targetLabel}`} onPress={() => onOpen({ organization, challengeId })}>
          Review
        </RowAction>
      </RowActions>
    </Row>
  );
}
