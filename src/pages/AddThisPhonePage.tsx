import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { phoneApproval } from "../phoneApproval";
import { addPasskeyHere, claimPhoneLink, loadAccount, storedToken, type PhoneLink } from "../session";
import { problemOf, Problem, SIGNED_OUT } from "../problem";
import { ActionButton, ErrorText, Heading, Note, PageContent, Panel, Subtitle } from "../theme/components";
import { Page } from "./Screen";

type Step = "claim" | "passkey" | "phoneApproval";

type State =
  | { readonly status: "working"; readonly step: Step }
  | { readonly status: "stuck"; readonly step: Step; readonly problem?: string | undefined }
  /** `passkeyRefused` is why this phone got no passkey of its own, as it is shown. */
  | { readonly status: "done"; readonly username: string; readonly passkeyRefused?: string };

const LABELS: Readonly<Record<Step, string>> = {
  claim: "Signing in",
  passkey: "Creating passkey",
  phoneApproval: "Remote approval",
};

/**
 * `/add-phone?request=<id>&claim=<secret>`, opened in the app by scanning the QR code a signed-in computer shows. The
 * steps run on their own, since scanning was the person's yes: claim the session the computer approved, create a
 * passkey here for the account (the platform asks for the screen lock), and turn on phone approval (Android asks
 * to allow notifications). A step that fails stops with a button to retry from it. When the server refuses the passkey,
 * why is shown and phone approval is still turned on.
 */
export function AddThisPhonePage({ link }: { readonly link: PhoneLink }) {
  const [state, setState] = useState<State>({ status: "working", step: "claim" });
  useHoldRestart(state.status !== "done");

  const runFrom = useCallback(async (first: Step) => {
    let passkeyRefused: string | undefined;
    const steps: ReadonlyArray<Step> = ["claim", "passkey", "phoneApproval"];
    for (const step of steps.slice(steps.indexOf(first))) {
      setState({ status: "working", step });
      try {
        if (step === "claim") await claimPhoneLink(link);
        if (step === "passkey") {
          const passkey = await addPasskeyHere();
          if (passkey.kind === "refused") passkeyRefused = passkey.problem;
        }
        if (step === "phoneApproval") {
          const token = await storedToken();
          if (token === undefined) throw new Problem(SIGNED_OUT);
          await phoneApproval.turnOn(token);
        }
      } catch (cause) {
        setState({ status: "stuck", step, problem: problemOf(cause) });
        return;
      }
    }
    setState({ status: "done", username: (await loadAccount())?.username ?? "unknown", ...(passkeyRefused === undefined ? {} : { passkeyRefused }) });
  }, [link]);

  useEffect(() => {
    if (Platform.OS !== "web") void runFrom("claim");
  }, [runFrom]);

  if (Platform.OS === "web") {
    return (
      <Page><PageContent>
        <Note>Phones only</Note>
      </PageContent></Page>
    );
  }

  return (
    <Page><PageContent>
      <Subtitle>Add this phone</Subtitle>
      {state.status === "working" ? (
        <Panel>
          <Spinner color="color" />
          <Note>{LABELS[state.step]}</Note>
        </Panel>
      ) : null}
      {state.status === "stuck" ? (
        <Panel>
          {state.problem === undefined ? null : <ErrorText>{state.problem}</ErrorText>}
          <ActionButton emphasis="primary" onPress={() => void runFrom(state.step)}>Try again</ActionButton>
        </Panel>
      ) : null}
      {state.status === "done" ? (
        <Panel>
          <Heading>{state.username}</Heading>
          <Note>✓ Remote approval on</Note>
          {state.passkeyRefused !== undefined ? <ErrorText>{state.passkeyRefused}</ErrorText> : null}
        </Panel>
      ) : null}
    </PageContent></Page>
  );
}
