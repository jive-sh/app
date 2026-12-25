import { useRef, type ComponentRef, type ReactNode } from "react";
import { View, type ScrollView as NativeScrollView } from "react-native";
import { ScrollView } from "../theme/tamagui";
import { RevealContext } from "./context";
import { useRevealField } from "./useRevealField";

/** A scrolling panel drawn over the page. It brings its own fields above the keyboard, and the page under it stays put. */
export function RevealingScrollView({ children }: { readonly children: ReactNode }) {
  const scroller = useRef<ComponentRef<typeof NativeScrollView>>(null);
  const area = useRef<ComponentRef<typeof View>>(null);
  const offset = useRef(0);
  const reveal = useRevealField({ scroller, area, offset, enabled: true });
  return (
    <View ref={area} style={{ flexShrink: 1 }}>
      <ScrollView ref={scroller as never} keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => { offset.current = nativeEvent.contentOffset.y; }}>
        <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
      </ScrollView>
    </View>
  );
}
