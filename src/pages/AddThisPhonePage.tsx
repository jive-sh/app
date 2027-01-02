import { Option } from "effect";
import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useHoldRestart } from "../appUpdate";
import { ignore } from "../ignore";
import { addPasskeyHere, claimPhoneLink, loadSignedInAccount, type Account, type PhoneLink } from "../session";
import { formatProblem } from "../problem";
import { PageButton, ErrorText, Heading, Note, PageContent, Panel, Subtitle } from "../theme/components";
import { Page } from "./Screen";

type Step = "claim" | "passkey";

type State =
  | { readonly status: "working"; readonly step: Step }
  | { readonly status: "stuck"; readonly step: Step; readonly maybeProblem: Option.Option<string> }
  /** `maybePasskeyRefusal` is why this phone got no passkey of its own, as it is shown. */
  | { readonly status: "done"; readonly username: string; readonly maybePasskeyRefusal: Option.Option<string> };

const LABELS: Readonly<Record<Step, string>> = {
  claim: "Signing in",
  passkey: "Creating passkey",
};

const WHAT_FAILED: Readonly<Record<Step, string>> = {
  claim: "Couldn’t sign in on this phone.",
  passkey: "Couldn’t add a passkey on this phone.",
};

/** A phone link opens a session and then adds a passkey. Session admin is chosen separately in Sessions. */
export function AddThisPhonePage({ link, onDone }: { readonly link: PhoneLink; readonly onDone: () => void }) {
  const [state, setState] = useState<State>({ status: "working", step: "claim" });
  useHoldRestart("addPhone", state.status !== "done");

  const runFrom = useCallback(
    async (first: Step) => {
      let maybePasskeyRefusal = Option.none<string>();
      const steps: ReadonlyArray<Step> = ["claim", "passkey"];
      for (const step of steps.slice(steps.indexOf(first))) {
        setState({ status: "working", step });
        try {
          if (step === "claim") await claimPhoneLink(link);
          if (step === "passkey") {
            const passkey = await addPasskeyHere();
            if (passkey.kind === "refused") maybePasskeyRefusal = Option.some(passkey.problem);
          }
        } catch (cause) {
          setState({ status: "stuck", step, maybeProblem: formatProblem(cause, WHAT_FAILED[step]) });
          return;
        }
      }
      // The phone is added by now, whether or not its account's name can be read.
      const maybeAccount = await loadSignedInAccount().catch(() => Option.none<Account>());
      const username = Option.match(maybeAccount, { onNone: () => "unknown", onSome: (account) => account.username });
      setState({ status: "done", username, maybePasskeyRefusal });
    },
    [link],
  );

  useEffect(() => {
    if (Platform.OS !== "web") runFrom("claim").catch(ignore);
  }, [runFrom]);

  if (Platform.OS === "web") {
    return (
      <Page>
        <PageContent>
          <Note>Phones only</Note>
        </PageContent>
      </Page>
    );
  }

  return (
    <Page>
      <PageContent>
        <Subtitle>Add this phone</Subtitle>
        {state.status === "working" && (
          <Panel>
            <Spinner color="color" />
            <Note>{LABELS[state.step]}</Note>
          </Panel>
        )}
        {state.status === "stuck" && (
          <Panel>
            {Option.match(state.maybeProblem, { onNone: () => <></>, onSome: (problem) => <ErrorText>{problem}</ErrorText> })}
            <PageButton
              emphasis="primary"
              onPress={() => {
                runFrom(state.step).catch(ignore);
              }}
            >
              Try again
            </PageButton>
          </Panel>
        )}
        {state.status === "done" && (
          <Panel>
            <Heading>{state.username}</Heading>
            <PageButton emphasis="primary" onPress={onDone}>
              Done
            </PageButton>
            {Option.match(state.maybePasskeyRefusal, { onNone: () => <></>, onSome: (problem) => <ErrorText>{problem}</ErrorText> })}
          </Panel>
        )}
      </PageContent>
    </Page>
  );
}
