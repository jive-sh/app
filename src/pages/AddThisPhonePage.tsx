import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { addPasskeyHere, claimPhoneLink, loadAccount, type PhoneLink } from "../session";
import { problemOf, Problem } from "../problem";
import { ActionButton, ErrorText, Heading, Note, PageContent, Panel, Subtitle } from "../theme/components";
import { Page } from "./Screen";

type Step = "claim" | "passkey";

type State =
  | { readonly status: "working"; readonly step: Step }
  | { readonly status: "stuck"; readonly step: Step; readonly problem?: string | undefined }
  /** `passkeyRefused` is why this phone got no passkey of its own, as it is shown. */
  | { readonly status: "done"; readonly username: string; readonly passkeyRefused?: string };

const LABELS: Readonly<Record<Step, string>> = {
  claim: "Signing in",
  passkey: "Creating passkey",
};

/** A phone link opens a session and then adds a passkey. Session admin is chosen separately in Sessions. */
export function AddThisPhonePage({ link, onDone }: { readonly link: PhoneLink; readonly onDone: () => void }) {
  const [state, setState] = useState<State>({ status: "working", step: "claim" });
  useHoldRestart(state.status !== "done");

  const runFrom = useCallback(async (first: Step) => {
    let passkeyRefused: string | undefined;
    const steps: ReadonlyArray<Step> = ["claim", "passkey"];
    for (const step of steps.slice(steps.indexOf(first))) {
      setState({ status: "working", step });
      try {
        if (step === "claim") await claimPhoneLink(link);
        if (step === "passkey") {
          const passkey = await addPasskeyHere();
          if (passkey.kind === "refused") passkeyRefused = passkey.problem;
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
          <ActionButton emphasis="primary" onPress={onDone}>Done</ActionButton>
          {state.passkeyRefused !== undefined ? <ErrorText>{state.passkeyRefused}</ErrorText> : null}
        </Panel>
      ) : null}
    </PageContent></Page>
  );
}
