import { api } from "@jive-sh/server-client";
import { Option, pipe } from "effect";
import { dataOf, hasData, useLiveQuery } from "../liveQueries";
import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { approveSignInRequest, refuseSignInRequest, signInApproving } from "../session";
import { formatFailure, formatProblem } from "../problem";
import { getTrustOffer } from "../signInRequest/approval";
import type { ApprovalVisit } from "../signInRequestLink/interface";
import { PageButton, ErrorText, Heading, Note, PageContent, Panel } from "../theme/components";
import { EndedSignInRequest } from "./EndedSignInRequest";
import { Page } from "./Screen";
import { SignInRequestDetails, type SignInRequestShown } from "./SignInRequestDetails";
import { TrustThisMachine, type TrustChoice } from "./TrustThisMachine";

type State =
  | { readonly status: "starting" }
  /** `maybeProblem` is why the last passkey attempt failed, none when the person closed the prompt; the buttons stay. */
  | { readonly status: "ready"; readonly request: SignInRequestShown; readonly maybeProblem: Option.Option<string> }
  | { readonly status: "working"; readonly request: SignInRequestShown }
  | { readonly status: "refused" }
  | { readonly status: "failed"; readonly message: string };

/** A requester's link authorizes a direct sign-in ceremony. A notification uses the current session admin. */
export function ApproveSignInRequestPage({
  visit,
  maybeSessionToken,
  onApproved,
}: {
  readonly visit: ApprovalVisit;
  /** The same Option until the token changes. */
  readonly maybeSessionToken: Option.Option<string>;
  readonly onApproved: (keptSession: boolean) => void;
}) {
  const { requestId, openedFrom, maybeApprovalLinkSecret } = visit;
  const requestRead = useLiveQuery(api.signInRequests.describe, { requestId }, { cache: false });
  const devices = useLiveQuery(
    api.linkedDevices.list,
    Option.match(maybeSessionToken, { onNone: () => "skip" as const, onSome: (sessionToken) => ({ sessionToken }) }),
    { cache: false },
  );
  /** Whether this device is a session admin, none until the server has said. */
  const maybeIsAdmin = hasData(devices)
    ? Option.some(devices.data.devices.some((device) => device.thisDevice && device.sessionAdmin))
    : devices._tag === "Failed"
      ? Option.some(false)
      : Option.none();
  const isAdmin = Option.contains(maybeIsAdmin, true);
  const [state, setState] = useState<State>({ status: "starting" });
  const [trustChoice, setTrustChoice] = useState<TrustChoice>({ trusted: false, machineName: "" });
  const isGone = Option.exists(dataOf(requestRead), (answer) => Option.isNone(Option.fromNullOr(answer)));
  /** The server no longer has the request, and not because this page is answering it or refused it. */
  const isEnded = isGone && state.status !== "working" && state.status !== "refused";
  useHoldRestart("approval", state.status !== "failed" && state.status !== "refused" && !isEnded);

  useEffect(() => {
    setState((current) => {
      if (current.status === "working" || current.status === "refused") return current;
      if (requestRead._tag === "Failed") return { status: "failed", message: formatFailure(requestRead.error, "Couldn’t load this sign-in request.") };
      if (!hasData(requestRead)) return current;
      const maybeRequest = Option.fromNullOr(requestRead.data);
      if (Option.isNone(maybeRequest)) return current;
      const request = maybeRequest.value;
      if (request.status !== "pending") return { status: "failed", message: "✓ Already approved" };
      return { status: "ready", request, maybeProblem: current.status === "ready" ? current.maybeProblem : Option.none() };
    });
  }, [requestRead]);

  const machineName = pipe(
    hasData(requestRead) ? Option.fromNullOr(requestRead.data) : Option.none(),
    Option.flatMap((request) => Option.fromUndefinedOr(request.machine)),
    Option.match({ onNone: () => "", onSome: ({ name }) => name }),
  );
  useEffect(() => {
    setTrustChoice((current) => (current.trusted ? current : { ...current, machineName }));
  }, [machineName]);

  const approve = useCallback(
    async (request: SignInRequestShown, maybeTrustedMachineName: Option.Option<string>) => {
      setState({ status: "working", request });
      const approval = { requestId, maybeTrustedMachineName };
      try {
        await Option.match(maybeApprovalLinkSecret, {
          onNone: () => approveSignInRequest(approval),
          onSome: (approvalLinkSecret) => signInApproving({ ...approval, approvalLinkSecret }),
        });
      } catch (cause) {
        setState({ status: "ready", request, maybeProblem: formatProblem(cause, "Couldn’t approve this sign-in request.") });
        return;
      }
      onApproved(Option.isNone(maybeApprovalLinkSecret));
    },
    [maybeApprovalLinkSecret, onApproved, requestId],
  );

  const refuse = async (request: SignInRequestShown) => {
    setState({ status: "working", request });
    try {
      await refuseSignInRequest(requestId);
      setState({ status: "refused" });
    } catch (cause) {
      setState({ status: "ready", request, maybeProblem: formatProblem(cause, "Couldn’t refuse this sign-in request.") });
    }
  };

  const [autoStarted, setAutoStarted] = useState(false);
  useEffect(() => {
    if (openedFrom !== "notification" || !isAdmin || state.status !== "ready" || isEnded || autoStarted) return;
    setAutoStarted(true);
    // A tap on the notification leaves the machine's trust as it was.
    approve(state.request, Option.none()).catch(ignore);
  }, [isAdmin, openedFrom, state, isEnded, autoStarted, approve]);

  const maybeShown = state.status === "ready" || state.status === "working" ? Option.some(state.request) : Option.none();
  const isTrustOffered = pipe(
    maybeShown,
    Option.flatMap((request) => getTrustOffer(Option.fromUndefinedOr(request.machine))),
    Option.isSome,
  );
  const canApprove = isAdmin || Option.isSome(maybeApprovalLinkSecret);
  const maybeTrustedMachineName = isTrustOffered && trustChoice.trusted ? Option.some(trustChoice.machineName) : Option.none();
  const isSignedIn = Option.isSome(maybeSessionToken);

  if (isEnded) {
    return (
      <Page>
        <PageContent>
          <EndedSignInRequest requestId={requestId} maybeSessionToken={maybeSessionToken} />
        </PageContent>
      </Page>
    );
  }

  return (
    <Page>
      <PageContent>
        <Heading>Approve Sign-In?</Heading>

        {state.status === "starting" && (
          <Panel>
            <Spinner color="color" />
          </Panel>
        )}

        {Option.match(maybeShown, {
          onNone: () => <></>,
          onSome: (request) => (
            <Panel>
              <SignInRequestDetails request={request} />
              {canApprove && isTrustOffered && <TrustThisMachine choice={trustChoice} onChange={setTrustChoice} />}
              {state.status === "working" ? (
                <Spinner color="color" />
              ) : (
                <>
                  {canApprove && (
                    <PageButton
                      emphasis="primary"
                      onPress={() => {
                        approve(request, maybeTrustedMachineName).catch(ignore);
                      }}
                    >
                      Approve
                    </PageButton>
                  )}
                  {isAdmin && (
                    <PageButton
                      emphasis="secondary"
                      onPress={() => {
                        refuse(request).catch(ignore);
                      }}
                    >
                      Refuse
                    </PageButton>
                  )}
                  {!canApprove &&
                    (isSignedIn && Option.isNone(maybeIsAdmin) ? (
                      <Spinner color="color" />
                    ) : (
                      <Note>{isSignedIn ? "Session admin required" : "Sign in required"}</Note>
                    ))}
                </>
              )}
            </Panel>
          ),
        })}

        {state.status === "ready" && Option.match(state.maybeProblem, { onNone: () => <></>, onSome: (problem) => <ErrorText>{problem}</ErrorText> })}
        {state.status === "refused" && <Note>✕ Refused</Note>}
        {state.status === "failed" && <ErrorText>{state.message}</ErrorText>}
      </PageContent>
    </Page>
  );
}
