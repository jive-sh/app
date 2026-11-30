import type { ReactNode } from "react";
import type { LookName, Scheme } from "./palettes";
import { FontLanguage, Theme } from "./tamagui";

/** Draws what is inside it in one look: its colours and shape, and its face and weights. */
export function LookTheme({ look, scheme, children }: { readonly look: LookName; readonly scheme: Scheme; readonly children: ReactNode }) {
  return (
    <Theme name={`${scheme}_${look}`}>
      <FontLanguage body={look}>{children}</FontLanguage>
    </Theme>
  );
}
