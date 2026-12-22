import { api } from "@jive-sh/server-client";
import { makeFunctionReference } from "convex/server";
import { useLiveQuery } from "../liveQueries";
import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { approveSignInRequest, refuseSignInRequest, signIn, type SignInRequestApproval } from "../session";
import { failureOf, problemOf } from "../problem";
import { trustOfferOf } from "../signInRequest/approval";
import type { ApprovalVisit } from "../signInRequestLink/interface";
import { ActionButton, ErrorText, Heading, Note, PageContent, Panel } from "../theme/components";
import { Page } from "./Screen";
import { SignInRequestDetails, type SignInRequestShown } from "./SignInRequestDetails";
import { TrustThisMachine, type TrustChoice } from "./TrustThisMachine";

const expiredDetails = makeFunctionReference<"query", { requestId: string; sessionToken: string }, SignInRequestShown | null>("signInRequests:expiredDetails");

type State =
  | { readonly status: "starting" }
  /** `problem` is why the last passkey attempt failed, absent when the person closed the prompt; the buttons stay. */
  | { readonly status: "ready"; readonly request: SignInRequestShown; readonly problem?: string | undefined }
  | { readonly status: "working"; readonly request: SignInRequestShown }
  | { readonly status: "refused" }
  | { readonly status: "failed"; readonly message: string };

/** A requester's link authorizes a direct sign-in ceremony. A notification uses the current session admin. */
export function ApproveSignInRequestPage({ visit, sessionToken, onApproved }: {
  readonly visit: ApprovalVisit;
  readonly sessionToken: string | undefined;
  readonly onApproved: (keptSession: boolean) => void;
}) {
  const { requestId, openedFrom, approvalLinkSecret } = visit;
  const signedIn = sessionToken !== undefined;
  const requestRead = useLiveQuery(api.signInRequests.describe, { requestId });
  const inactive = requestRead.status === "success" && requestRead.data === null;
  const history = useLiveQuery(expiredDetails, inactive && sessionToken !== undefined ? { requestId, sessionToken } : "skip");
  const devices = useLiveQuery(api.linkedDevices.list, sessionToken === undefined ? "skip" : { sessionToken });
  const admin = devices.status === "success" ? devices.data.devices.some((device) => device.thisDevice && device.sessionAdmin)
    : devices.status === "error" ? false : undefined;
  const [state, setState] = useState<State>({ status: "starting" });
  const [trustChoice, setTrustChoice] = useState<TrustChoice>({ trusted: false, machineName: "" });
  useHoldRestart(state.status !== "failed" && state.status !== "refused");

  const request = requestRead.status === "success" ? requestRead.data : undefined;
  const requestError = requestRead.status === "error" ? requestRead.error : undefined;
  useEffect(() => {
    setState((current) => {
      if (current.status === "working" || current.status === "refused") return current;
      if (requestError !== undefined) return { status: "failed", message: failureOf(requestError) };
      if (request === undefined) return current;
      if (request === null) return { status: "starting" };
      if (request.status !== "pending") return { status: "failed", message: "✓ Already approved" };
      return { status: "ready", request, ...(current.status === "ready" ? { problem: current.problem } : {}) };
    });
  }, [request, requestError]);

  const machineName = request?.machine?.name ?? "";
  useEffect(() => {
    setTrustChoice((current) => current.trusted ? current : { ...current, machineName });
  }, [machineName]);

  const approve = useCallback(async (request: SignInRequestShown, trustedMachineName?: string) => {
    setState({ status: "working", request });
    const approval: SignInRequestApproval = { requestId, ...(trustedMachineName === undefined ? {} : { trustedMachineName }) };
    try {
      if (approvalLinkSecret === undefined) await approveSignInRequest(approval);
      else await signIn({ ...approval, approvalLinkSecret });
    } catch (cause) {
      setState({ status: "ready", request, problem: problemOf(cause) });
      return;
    }
    onApproved(approvalLinkSecret === undefined);
  }, [approvalLinkSecret, onApproved, requestId]);

  const refuse = async (request: SignInRequestShown) => {
    setState({ status: "working", request });
    try {
      await refuseSignInRequest(requestId);
      setState({ status: "refused" });
    } catch (cause) {
      setState({ status: "ready", request, problem: problemOf(cause) });
    }
  };

  const [autoStarted, setAutoStarted] = useState(false);
  useEffect(() => {
    if (request?.status !== "pending" || openedFrom !== "notification" || !admin || state.status !== "ready" || autoStarted) return;
    setAutoStarted(true);
    void approve(state.request);
  }, [request, admin, openedFrom, state, autoStarted, approve]);

  const shownRequest = state.status === "ready" || state.status === "working" ? state.request : undefined;
  const trustOffer = shownRequest === undefined ? undefined : trustOfferOf(shownRequest.machine);
  const canApprove = admin || approvalLinkSecret !== undefined;
  const trustedMachineName = trustOffer !== undefined && trustChoice.trusted ? trustChoice.machineName : undefined;

  if (inactive && state.status !== "refused") {
    const details = sessionToken !== undefined && history.status === "success" ? history.data : null;
    return <Page><PageContent>
      <Heading>Sign-in request</Heading>
      {sessionToken !== undefined && history.status === "pending" ? <Spinner color="color" />
        : history.status === "error" ? <ErrorText>{failureOf(history.error)}</ErrorText>
        : details === null ? <Note>Request unavailable</Note>
        : <Panel><Note>Expired</Note><SignInRequestDetails request={details} /></Panel>}
    </PageContent></Page>;
  }

  return (
    <Page><PageContent>
      <Heading>Approve Sign-In?</Heading>

      {state.status === "starting" ? <Panel><Spinner color="color" /></Panel> : null}

      {shownRequest !== undefined ? (
        <Panel>
          <SignInRequestDetails request={shownRequest} />
          {canApprove && trustOffer !== undefined ? <TrustThisMachine choice={trustChoice} onChange={setTrustChoice} /> : null}
          {state.status === "working" ? <Spinner color="color" /> : (
            <>
              {canApprove ? <ActionButton emphasis="primary" onPress={() => void approve(shownRequest, trustedMachineName)}>Approve</ActionButton> : null}
              {admin ? <ActionButton emphasis="secondary" onPress={() => void refuse(shownRequest)}>Refuse</ActionButton> : null}
              {!canApprove ? signedIn && admin === undefined ? <Spinner color="color" /> : <Note>{signedIn ? "Session admin required" : "Sign in required"}</Note> : null}
            </>
          )}
        </Panel>
      ) : null}

      {state.status === "ready" && state.problem !== undefined ? <ErrorText>{state.problem}</ErrorText> : null}
      {state.status === "refused" ? <Note>✕ Refused</Note> : null}
      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}
    </PageContent></Page>
  );
}
