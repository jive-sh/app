import { useEffect, useState } from "react";
import { Linking } from "react-native";
import { ActionButton, Heading, Note, Panel } from "../theme/components";
import { QrCode } from "./QrCode";

/**
 * Where the Android app installs from: `/install-links.json`, which every deploy writes into the website from the
 * newest EAS build of the production profile (jive-abstract-app-expo's install links). So the link is never in this
 * code, and a new build moves it on the next deploy.
 */
const INSTALL_LINKS_PATH = "/install-links.json";

type Device = "android" | "iphone" | "computer";

function deviceOf(userAgent: string): Device {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iphone";
  return "computer";
}

async function androidInstallUrl(): Promise<string | undefined> {
  const response = await fetch(INSTALL_LINKS_PATH, { cache: "no-store" });
  if (!response.ok) return undefined;
  const links = await response.json() as { android?: { url?: unknown } };
  return typeof links.android?.url === "string" ? links.android.url : undefined;
}

/**
 * On the website: "Install the Jive app". An Android phone gets a link straight to the install page; a computer
 * gets the same link as a QR code to scan with the phone. Shown only when the deploy wrote an Android link.
 */
export function InstallAppPanel() {
  const [url, setUrl] = useState<string | undefined>(undefined);
  const device = deviceOf(typeof navigator === "undefined" ? "" : navigator.userAgent);

  useEffect(() => {
    androidInstallUrl().then(setUrl, () => setUrl(undefined));
  }, []);

  if (url === undefined) return null;
  return (
    <Panel>
      <Heading>The Jive app</Heading>
      {device === "android" ? (
        <>
          <ActionButton emphasis="primary" role="link" onPress={() => void Linking.openURL(url)}>Install the Jive app</ActionButton>
          <Note>Approve sign-ins from your phone. Android asks to allow installing from your browser the first time.</Note>
        </>
      ) : null}
      {device === "computer" ? (
        <>
          <QrCode text={url} label="QR code to install the Jive app on Android" />
          <Note>Scan with your Android phone's camera to install the Jive app, which approves sign-ins from your phone.</Note>
        </>
      ) : null}
      {device === "iphone" ? <Note>The Jive app is on Android for now; the iPhone app comes later.</Note> : null}
    </Panel>
  );
}
