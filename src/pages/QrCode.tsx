import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image } from "react-native";

/** A QR code for `text`, drawn as an SVG data URI so it renders with a plain Image on the website. */
export function QrCode({ text, label }: { readonly text: string; readonly label: string }) {
  const [uri, setUri] = useState<string | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void QRCode.toString(text, { type: "svg", margin: 1 }).then((svg) => {
      if (current) setUri(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    });
    return () => { current = false; };
  }, [text]);
  return uri === undefined
    ? <ActivityIndicator />
    : <Image accessibilityLabel={label} source={{ uri }} style={{ width: 220, height: 220 }} />;
}
