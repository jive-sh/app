import { Effect, Option, pipe, Schema } from "effect";
import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { userError } from "../problem";
import { readJson } from "../readJson";
import { ErrorText, Heading, Note, PageButton, Panel } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { QrCode } from "./QrCode";

/**
 * Where the Android app installs from: `/install-links.json`, which every deploy writes into the website from the
 * newest EAS build of the production profile (jive-abstract-app-expo's install links). So the link is never in this
 * code, and a new build moves it on the next deploy.
 */
const INSTALL_LINKS_PATH = "/install-links.json";
const InstallLinks = Schema.Struct({ android: Schema.Struct({ url: Schema.String }) });

type Device = "android" | "iphone" | "computer";

function deviceOf(userAgent: string): Device {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iphone";
  return "computer";
}

/** None for a deploy that wrote no Android link. */
async function getAndroidInstallUrl(): Promise<Option.Option<string>> {
  const { maybeBody } = await Effect.runPromise(readJson({ url: window.location.origin + INSTALL_LINKS_PATH, cache: "no-store" }));
  return pipe(
    maybeBody,
    Option.flatMap(Schema.decodeUnknownOption(InstallLinks)),
    Option.map(({ android }) => android.url),
  );
}

/**
 * On the website: "Install the Jive app". An Android phone gets a link straight to the install page; a computer
 * gets the same link as a QR code to scan with the phone. Shown only when the deploy wrote an Android link.
 */
export function InstallAppPanel() {
  const [maybeUrl, setUrl] = useState(Option.none<string>());
  const [maybeProblem, setProblem] = useState(Option.none<string>());
  const device = deviceOf("navigator" in globalThis ? navigator.userAgent : "");

  useEffect(() => {
    getAndroidInstallUrl().then(setUrl, () => setUrl(Option.none()));
  }, []);

  return drawSome(maybeUrl, (url) => (
    <Panel>
      <Heading>The Jive app</Heading>
      {device === "android" && (
        <PageButton
          emphasis="primary"
          role="link"
          onPress={() => {
            setProblem(Option.none());
            Linking.openURL(url).catch(() =>
              setProblem(
                Option.some(
                  userError(
                    "Couldn’t open the app download.",
                    "Your device couldn’t open the download link.",
                    "Try again or download the Jive app from jive.sh in your browser.",
                  ),
                ),
              ),
            );
          }}
        >
          Install the Jive app
        </PageButton>
      )}
      {device === "computer" && <QrCode text={url} label="QR code to install the Jive app on Android" />}
      {device === "iphone" && <Note>Android only</Note>}
      {drawSome(maybeProblem, (problem) => (
        <ErrorText>{problem}</ErrorText>
      ))}
    </Panel>
  ));
}
