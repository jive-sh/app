import { useCallback, useEffect, useState } from "react";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { approveSignInRequest, describeSignInRequest, loadDevices, refuseSignInRequest, signIn, type SignInRequestApproval } from "../session";
import { serverWithoutRenewal } from "../server";
import { failureOf, problemOf } from "../problem";
import { trustOfferOf } from "../signInRequest/approval";
import type { ApprovalVisit } from "../signInRequestLink/interface";
import { ActionButton, ErrorText, Heading, Note, PageContent, Panel } from "../theme/components";
import { Page } from "./Screen";
import { SignInRequestDetails, type SignInRequestShown } from "./SignInRequestDetails";
import { TrustThisMachine, type TrustChoice } from "./TrustThisMachine";

type State =
  | { readonly status: "starting" }
  /** `problem` is why the last passkey attempt failed, absent when the person closed the prompt; the buttons stay. */
  | { readonly status: "ready"; readonly request: SignInRequestShown; readonly problem?: string | undefined }
  | { readonly status: "working"; readonly request: SignInRequestShown }
  | { readonly status: "refused" }
  | { readonly status: "failed"; readonly message: string };

/** A requester's link authorizes a direct sign-in ceremony. A notification uses the current session admin. */
export function ApproveSignInRequestPage({ visit, sessionToken, checked, onApproved }: {
  readonly visit: ApprovalVisit;
  readonly sessionToken: string | undefined;
  readonly checked: number;
  readonly onApproved: (keptSession: boolean) => void;
}) {
  const { requestId, openedFrom, approvalLinkSecret } = visit;
  const [access, setAccess] = useState<{ token: string; admin: boolean }>();
  const signedIn = sessionToken !== undefined;
  const admin = access?.token === sessionToken ? access?.admin : undefined;
  const [state, setState] = useState<State>({ status: "starting" });
  const [trustChoice, setTrustChoice] = useState<TrustChoice>({ trusted: false, machineName: "" });
  useHoldRestart(state.status !== "failed" && state.status !== "refused");

  useEffect(() => {
    describeSignInRequest(requestId).then(
      (request) => {
        if (request === null) {
          setState({ status: "failed", message: "Expired" });
        } else if (request.status !== "pending") {
          setState({ status: "failed", message: "✓ Already approved" });
        } else {
          setTrustChoice({ trusted: false, machineName: request.machine === undefined ? "" : request.machine.name });
          setState({ status: "ready", request });
        }
      },
      (cause: unknown) => setState({ status: "failed", message: failureOf(cause) }),
    );
  }, [requestId]);

  useEffect(() => {
    if (sessionToken === undefined) return;
    let open = true;
    void loadDevices(serverWithoutRenewal).then(
      (devices) => {
        if (open) setAccess({ token: sessionToken, admin: devices.some((device) => device.thisDevice && device.sessionAdmin) });
      },
      () => { if (open) setAccess((previous) => previous?.token === sessionToken ? previous : { token: sessionToken, admin: false }); },
    );
    return () => { open = false; };
  }, [checked, sessionToken]);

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
    if (openedFrom !== "notification" || !admin || state.status !== "ready" || autoStarted) return;
    setAutoStarted(true);
    void approve(state.request);
  }, [admin, openedFrom, state, autoStarted, approve]);

  const shownRequest = state.status === "ready" || state.status === "working" ? state.request : undefined;
  const trustOffer = shownRequest === undefined ? undefined : trustOfferOf(shownRequest.machine);
  const canApprove = admin || approvalLinkSecret !== undefined;
  const trustedMachineName = trustOffer !== undefined && trustChoice.trusted ? trustChoice.machineName : undefined;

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
