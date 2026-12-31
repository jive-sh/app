import { Option } from "effect";
import { AppState, Platform } from "react-native";

/** Whether the native app is at the front. React Native answers nothing until it knows. */
export const isAppActive = (): boolean => Option.contains(Option.fromNullishOr(AppState.currentState), "active");

/**
 * Whether the native app may be on the screen: in any state but the background, so a passing `inactive` (a call banner,
 * Control Centre) or a state React Native doesn't know yet still counts as seen.
 */
export const isAppStateShown = (maybeState: Option.Option<string>): boolean => !Option.contains(maybeState, "background");

/** Renewal runs on a visible tab or an active native app. */
export const isVisible = (): boolean => (Platform.OS === "web" ? document.visibilityState === "visible" : isAppActive());

/** Focus and visibility can both change as a browser tab returns. Notify once when it is visible and focused. */
export function onForeground(comeToFront: () => void): () => void {
  if (Platform.OS !== "web") {
    let foreground = isVisible();
    const listening = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      if (active && !foreground) comeToFront();
      foreground = active;
    });
    return () => listening.remove();
  }

  const isForeground = () => document.visibilityState === "visible" && document.hasFocus();
  let foreground = isForeground();
  const update = () => {
    const active = isForeground();
    if (active && !foreground) comeToFront();
    foreground = active;
  };
  document.addEventListener("visibilitychange", update);
  window.addEventListener("focus", update);
  window.addEventListener("blur", update);
  return () => {
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("focus", update);
    window.removeEventListener("blur", update);
  };
}
