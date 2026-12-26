import { useRef, type ComponentRef } from "react";
import { View } from "react-native";
import { useElementRef } from "../elementRef";
import { ScrollView } from "../theme/tamagui";
import { RevealContext } from "./context";
import { useRevealField } from "./useRevealField";
import type { Content } from "../theme/content";

/** A scrolling panel drawn over the page. It brings its own fields above the keyboard, and the page under it stays put. */
export function RevealingScrollView({ children }: { readonly children: Content }) {
  const scroller = useElementRef<ComponentRef<typeof ScrollView>>();
  const area = useElementRef<ComponentRef<typeof View>>();
  const offset = useRef(0);
  const reveal = useRevealField({ scroller, area, offset, enabled: true });
  return (
    <View ref={area.attach} style={{ flexShrink: 1 }}>
      <ScrollView
        ref={scroller.attach}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          offset.current = nativeEvent.contentOffset.y;
        }}
      >
        <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
      </ScrollView>
    </View>
  );
}
