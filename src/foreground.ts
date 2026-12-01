import { AppState, Platform } from "react-native";

/** Focus and visibility can both change as a browser tab returns. Notify once when it is visible and focused. */
export function onForeground(comeToFront: () => void): () => void {
  if (Platform.OS !== "web") {
    let foreground = AppState.currentState !== "background" && AppState.currentState !== "inactive";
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
