import { View } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useFullscreenFrame } from "./useFullscreenFrame";

/** Keeps the screen filled between one fullscreen diagram and the next, while the next one loads. */
export function FullscreenPending({ address }: { readonly address: string }) {
  const { frame, expandedHeight } = useFullscreenFrame({ address, start: true, onBack: () => undefined });
  return <View ref={frame} accessibilityLabel="Loading workflow" style={{ height: expandedHeight, alignItems: "center", justifyContent: "center" }}>
    <Spinner color="color" />
  </View>;
}
