import { useEffect, useRef } from "react";
import { BackHandler } from "react-native";

/** While `enabled`, Android's Back runs `onBack` instead of leaving the app. Of several, the one enabled last answers. */
export function useBackButton({ enabled, onBack }: { readonly enabled: boolean; readonly onBack: () => void }): void {
  const latestBack = useRef(onBack);
  latestBack.current = onBack;
  useEffect(() => {
    if (!enabled) return () => {};
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      latestBack.current();
      return true;
    });
    return () => back.remove();
  }, [enabled]);
}
