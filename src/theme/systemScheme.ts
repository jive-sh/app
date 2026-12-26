import { Option } from "effect";
import { useSyncExternalStore } from "react";
import { Appearance } from "react-native";

const subscribe = (changed: () => void) => {
  const subscription = Appearance.addChangeListener(changed);
  return () => subscription.remove();
};

/**
 * Whether the phone or browser is set to light or dark, as React Native's own `useColorScheme` reads it on a phone.
 * React Native Web's reads the browser's setting on every render and ignores what it read. Chromium sends no change
 * event for a change a page has already read, so a render just after the change left the page in the old colours until
 * a reload. Here the page draws whatever it reads. None when the system doesn't say.
 */
export const useSystemScheme = () => Option.fromNullishOr(useSyncExternalStore(subscribe, Appearance.getColorScheme));
