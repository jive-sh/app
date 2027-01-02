import { Option } from "effect";
import QRCode from "qrcode";
import { useContext, useEffect, useState } from "react";
import { userError } from "../problem";
import { ErrorText } from "../theme/components";
import { Image, Spinner } from "../theme/tamagui";
import { PageViewportContext } from "./Screen";

const LARGEST_SIDE = 220;
const SMALLEST_SIDE = 120;
const ROOM_AROUND = 16;

/** A QR code for `text`, drawn as an SVG data URI so it renders with a plain image on the website. */
export function QrCode({ text, label }: { readonly text: string; readonly label: string }) {
  // A code is scanned whole, so in a short window it shrinks to what the page can show of it at once.
  const side = Option.match(useContext(PageViewportContext), {
    onNone: () => LARGEST_SIDE,
    onSome: ({ height }) => Math.max(SMALLEST_SIDE, Math.min(LARGEST_SIDE, height - ROOM_AROUND)),
  });
  const [maybeUri, setUri] = useState(Option.none<string>());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    QRCode.toString(text, { type: "svg", margin: 1 }).then(
      (svg) => {
        if (!current) return;
        setUri(Option.some(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`));
        setFailed(false);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [text]);
  if (failed) {
    return <ErrorText>{userError("Couldn’t draw the QR code.", "Your browser couldn’t create the image.", "Reload the page and try again.")}</ErrorText>;
  }
  return Option.match(maybeUri, {
    onNone: () => <Spinner color="color" />,
    onSome: (uri) => <Image aria-label={label} src={uri} width={side} height={side} />,
  });
}
