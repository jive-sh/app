import { Option } from "effect";
import { View } from "react-native";
import { Spinner } from "../theme/tamagui";
import { useFullscreenFrame } from "./useFullscreenFrame";

/** Keeps the screen filled between one fullscreen diagram and the next, while the next one loads. */
export function FullscreenPending({ address }: { readonly address: string }) {
  const { frame, maybeExpandedHeight } = useFullscreenFrame({ address, start: true, onBack: () => {} });
  const height = Option.match(maybeExpandedHeight, { onNone: () => ({}), onSome: (height) => ({ height }) });
  return (
    <View ref={frame.attach} accessibilityLabel="Loading workflow" style={{ ...height, alignItems: "center", justifyContent: "center" }}>
      <Spinner color="color" />
    </View>
  );
}
