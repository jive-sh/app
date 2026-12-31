import { Array as Arr, Option } from "effect";
import { useRef, useState } from "react";
import { explainActionRequestError, getNewestRequest, getStanding, type ActionRequest, type HeardRequest } from "../actionRequests";
import { approveActionRequest, denyActionRequest, useAccountOrganizations, useActionRequest, useNowUntil } from "../actionRequestsData";
import { useHoldRestart } from "../appUpdate";
import { CallUnanswered } from "../convex/errors";
import type { ApprovalAddress } from "../place";
import { formatFailure, formatProblem, userError } from "../problem";
import type { Organization } from "../session";
import { ErrorText, Heading, Note, PageButton, PageContent, Panel } from "../theme/components";
import type { Content } from "../theme/content";
import { drawSome } from "../theme/drawSome";
import { RowAction } from "../theme/rows";
import { Spinner } from "../theme/tamagui";
import { ActionRequestDetails } from "./ActionRequestDetails";
import {
  BACK,
  CHANGED,
  COULDNT_APPROVE,
  COULDNT_DENY,
  COULDNT_LIST_ORGANIZATIONS,
  COULDNT_LOAD,
  endedNote,
  HEADINGS,
  NOT_APPROVED,
  NOT_CONFIRMED,
  NOT_DENIED,
} from "./actionRequestTexts";
import { Page } from "./Screen";

/** The page of one request to approve an action, found by its id on the server of one of the account's organizations. */
export function ApproveActionRequestPage({ address, onBack }: { readonly address: ApprovalAddress; readonly onBack: () => void }) {
  const organizations = useAccountOrganizations();
  const content = (): Content => {
    if (organizations._tag === "Loading") return <Loading />;
    if (organizations._tag === "Failed") return <NotShown message={formatFailure(organizations.error, COULDNT_LIST_ORGANIZATIONS)} onBack={onBack} />;
    return Option.match(
      Arr.findFirst(organizations.data, ({ name }) => name === address.organization),
      {
        onNone: () => (
          <NotShown
            message={userError(COULDNT_LOAD, `${address.organization} isn’t one of your organizations.`, "Go back to Approvals to see what is waiting.")}
            onBack={onBack}
          />
        ),
        onSome: (organization) => <OpenRequest organization={organization} challengeId={address.challengeId} onBack={onBack} />,
      },
    );
  };
  return (
    <Page>
      <PageContent>{content()}</PageContent>
    </Page>
  );
}

const Loading = () => (
  <>
    <Heading>{HEADINGS.waiting}</Heading>
    <Panel>
      <Spinner color="color" />
    </Panel>
  </>
);

/** A request that can't be shown, and why. There is nothing to answer. */
const NotShown = ({ message, onBack }: { readonly message: string; readonly onBack: () => void }) => (
  <>
    <Heading>{HEADINGS.waiting}</Heading>
    <Panel>
      <ErrorText mt="0">{message}</ErrorText>
      <PageButton emphasis="secondary" onPress={onBack}>
        {BACK}
      </PageButton>
    </Panel>
  </>
);

function OpenRequest({
  organization,
  challengeId,
  onBack,
}: {
  readonly organization: Organization;
  readonly challengeId: string;
  readonly onBack: () => void;
}) {
  const read = useActionRequest({ organization, challengeId });
  if (read._tag === "Loading") return <Loading />;
  if (read._tag === "Failed") return <NotShown message={formatFailure(read.error, COULDNT_LOAD)} onBack={onBack} />;
  return Option.match(read.data, {
    onNone: () => (
      <NotShown
        message={userError(COULDNT_LOAD, "It no longer exists, or your account isn’t allowed to decide it.", "Go back to Approvals to see what is waiting.")}
        onBack={onBack}
      />
    ),
    onSome: (live) => <ShownRequest organization={organization} live={live} onBack={onBack} />,
  });
}

/** Why the last answer wasn't taken: the status it leaves on the request, and what failed in full. */
interface Trouble {
  readonly label: string;
  readonly message: string;
  /** Whether approving is what failed, so that button now tries again. */
  readonly isApproval: boolean;
}

/** An answer the server may have taken without saying so is never called one it didn't take. */
const getTroubleLabel = (cause: unknown, notTaken: string): string =>
  cause instanceof CallUnanswered && Option.isSome(cause.maybeFirstStep) ? NOT_CONFIRMED : notTaken;

/**
 * The request as its server has it. It reads as approved or denied only once the server says so, live or in answer to this
 * page. Once it is decided or expired, here or elsewhere, nothing is left to press but the way back.
 */
function ShownRequest({ organization, live, onBack }: { readonly organization: Organization; readonly live: ActionRequest; readonly onBack: () => void }) {
  const [maybeHeard, setHeard] = useState(Option.none<HeardRequest>());
  const [maybeTrouble, setTrouble] = useState(Option.none<Trouble>());
  const [working, setWorking] = useState(false);
  /** Set at once, where `working` is only drawn next: a second tap can come before that. */
  const isAnswering = useRef(false);
  const request = getNewestRequest({ live, maybeHeard });
  const now = useNowUntil([request.endsAt]);
  const standing = getStanding({ request, now });
  useHoldRestart("approval", standing === "waiting");

  const answer = async ({ isApproval, ask }: { readonly isApproval: boolean; readonly ask: typeof approveActionRequest }) => {
    if (isAnswering.current) return;
    isAnswering.current = true;
    setWorking(true);
    setTrouble(Option.none());
    try {
      const { taken, maybeRequest } = await ask({ organization, shown: request });
      setHeard(Option.map(maybeRequest, (heard) => ({ request: heard, over: live })));
      if (!taken && isApproval) setTrouble(Option.some({ label: NOT_APPROVED, message: CHANGED, isApproval: false }));
    } catch (thrown) {
      const cause = thrown instanceof Error ? explainActionRequestError(thrown) : thrown;
      const label = getTroubleLabel(cause, isApproval ? NOT_APPROVED : NOT_DENIED);
      // None when the person closed the passkey prompt, which leaves the request as it was.
      const maybeMessage = formatProblem(cause, isApproval ? COULDNT_APPROVE : COULDNT_DENY);
      setTrouble(Option.map(maybeMessage, (message) => ({ label, message, isApproval })));
    } finally {
      isAnswering.current = false;
      setWorking(false);
    }
  };

  return (
    <>
      <Heading>{HEADINGS[standing]}</Heading>
      <Panel>
        <ActionRequestDetails
          organization={organization.name}
          request={request}
          standing={standing}
          now={now}
          maybeProblemLabel={Option.map(maybeTrouble, ({ label }) => label)}
        />
        {standing !== "waiting" ? (
          <>
            <Note>{endedNote({ standing, request })}</Note>
            <PageButton emphasis="secondary" onPress={onBack}>
              {BACK}
            </PageButton>
          </>
        ) : working ? (
          <Spinner color="color" />
        ) : (
          <>
            {drawSome(maybeTrouble, ({ message }) => (
              <ErrorText mt="0">{message}</ErrorText>
            ))}
            <PageButton
              emphasis="primary"
              onPress={() => {
                answer({ isApproval: true, ask: approveActionRequest });
              }}
            >
              {Option.exists(maybeTrouble, ({ isApproval }) => isApproval) ? "Try again" : "Approve"}
            </PageButton>
            <PageButton
              emphasis="secondary"
              onPress={() => {
                answer({ isApproval: false, ask: denyActionRequest });
              }}
            >
              Deny
            </PageButton>
            <RowAction onPress={onBack}>{BACK}</RowAction>
          </>
        )}
      </Panel>
    </>
  );
}
