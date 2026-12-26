import { Option } from "effect";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Image, Spinner } from "../theme/tamagui";

/** A QR code for `text`, drawn as an SVG data URI so it renders with a plain image on the website. */
export function QrCode({ text, label }: { readonly text: string; readonly label: string }) {
  const [maybeUri, setUri] = useState(Option.none<string>());
  useEffect(() => {
    let current = true;
    QRCode.toString(text, { type: "svg", margin: 1 }).then((svg) => {
      if (current) setUri(Option.some(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`));
    });
    return () => { current = false; };
  }, [text]);
  return Option.match(maybeUri, {
    onNone: () => <Spinner color="color" />,
    onSome: (uri) => <Image aria-label={label} src={uri} width={220} height={220} />,
  });
}
