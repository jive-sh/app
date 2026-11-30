import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { loadSshPublicKey, messageOf } from "../session";
import { ErrorText, PublicKeyText } from "../theme/components";
import { Dim, PageColumn, Row, RowAction, RowActions, RowLabel } from "../theme/rows";
import { Spinner } from "../theme/tamagui";

type State =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly publicKey: string; readonly copied: boolean }
  | { readonly status: "failed"; readonly message: string };

/**
 * Account, Keychain: the account's SSH public key, which the server holds and signs commits and pushes with, shown in
 * full as one OpenSSH line so the person can add it to GitHub. The website copies it with Copy; in the app the text is
 * selectable, since copying there would need a native module the installed app lacks.
 */
export function KeychainPage() {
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
    <PageColumn>
      <RowLabel>SSH key</RowLabel>
      <Row role="group" aria-label="SSH key">
        <Dim>Jive signs your commits and pushes with it.</Dim>
        {state.status === "loading" ? <Spinner color="color" /> : null}
        {state.status === "shown" ? (
          <>
            <PublicKeyText aria-label="SSH public key" select="text" maxW="100%">{state.publicKey}</PublicKeyText>
            {Platform.OS === "web" ? (
              <RowActions><RowAction onPress={() => void copy(state.publicKey)}>{state.copied ? "Copied" : "Copy"}</RowAction></RowActions>
            ) : null}
          </>
        ) : null}
        {state.status === "failed" ? <ErrorText mt="0">{state.message}</ErrorText> : null}
      </Row>
    </PageColumn>
  );
}
