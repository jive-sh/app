import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { Spinner } from "../theme/tamagui";
import { loadSshPublicKey, messageOf } from "../session";
import { ActionButton, ErrorText, Heading, Note, Panel, PublicKeyText } from "../theme/components";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly publicKey: string; readonly copied: boolean }
  | { readonly status: "failed"; readonly message: string };

/**
 * "Security key": the account's SSH public key, which the server holds and signs commits and pushes with, shown in
 * full as one OpenSSH line so the person can add it to GitHub. The website copies it with a button; in the app the
 * text is selectable, since copying there would need a native module the installed app lacks.
 */
export function SecurityKeyPanel() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    loadSshPublicKey().then(
      (publicKey) => setState({ status: "shown", publicKey, copied: false }),
      (cause: unknown) => setState({ status: "failed", message: `Jive could not read your SSH key: ${messageOf(cause)}` }),
    );
  }, []);

  const copy = useCallback(async (publicKey: string) => {
    try {
      await navigator.clipboard.writeText(publicKey);
      setState({ status: "shown", publicKey, copied: true });
    } catch (cause) {
      setState({ status: "failed", message: `Copying failed: ${messageOf(cause)}` });
    }
  }, []);

  return (
    <Panel>
      <Heading>Security key</Heading>
      {state.status === "loading" ? <Spinner color="color" /> : null}
      {state.status === "shown" ? (
        <>
          <Note>Your SSH public key. Jive signs your commits and pushes with it.</Note>
          <PublicKeyText aria-label="SSH public key" select="text">{state.publicKey}</PublicKeyText>
          {Platform.OS === "web" ? (
            <ActionButton emphasis="secondary" onPress={() => void copy(state.publicKey)}>{state.copied ? "Copied" : "Copy"}</ActionButton>
          ) : null}
        </>
      ) : null}
      {state.status === "failed" ? <ErrorText>{state.message}</ErrorText> : null}
    </Panel>
  );
}
