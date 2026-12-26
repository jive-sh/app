import { useAppearance } from "../theme";
import { FAMILIES } from "../theme/families";
import { LOOK_NAMES, LOOKS } from "../theme/palettes";
import { Text } from "../theme/components";
import { LookTheme } from "../theme/LookTheme";
import { XStack, YStack } from "../theme/tamagui";
import { OUTLINE, RADIUS_CONTROL, WEIGHT_STRONG, WEIGHT_TEXT } from "../theme/shape";

/**
 * The themes, each a live swatch drawn in itself: a strip with a chosen tab, a row and a button, over its name. The chosen
 * one is marked ✓ and thickly outlined in the page's own text colour, so it never rests on colour.
 */
export function ThemePicker() {
  const { look, chooseLook, scheme } = useAppearance();
  return (
    <XStack role="radiogroup" aria-label="Theme" flexWrap="wrap" gap="3">
      {LOOK_NAMES.map((name) => {
        const chosen = name === look;
        const { label } = LOOKS[name];
        // Set on the text itself: on the web a font language inside another resolves by stylesheet order.
        const face = { fontFamily: FAMILIES[LOOKS[name].shape.family] };
        return (
          <YStack
            key={name}
            role="radio"
            tabIndex={0}
            aria-label={label}
            aria-checked={chosen}
            onPress={() => chooseLook(name)}
            cursor="pointer"
            gap="1"
            w={150}
            grow={1}
            maxW={200}
          >
            <YStack borderWidth={3} borderColor={chosen ? "color" : "line-color"} p={2}>
              <LookTheme look={name} scheme={scheme}>
                <YStack bg="background">
                  <XStack bg="strip-background">
                    <XStack flex={1} items="center" justify="center" minH={24} borderBottomWidth={3} borderColor="primary-background">
                      <Text style={face} fontSize={11} fontWeight={WEIGHT_STRONG}>
                        Tab
                      </Text>
                    </XStack>
                    <XStack flex={1} items="center" justify="center" minH={24} borderBottomWidth={3} borderColor="strip-line">
                      <Text style={face} fontSize={11} color="muted-color">
                        Tab
                      </Text>
                    </XStack>
                  </XStack>
                  <XStack items="center" justify="space-between" px="2" py="1-5" borderBottomWidth={1} borderColor="line-color">
                    <Text style={face} fontSize={12} fontWeight={WEIGHT_STRONG}>
                      Row
                    </Text>
                    <Text style={face} fontSize={11} color="muted-color">
                      ○ 2 days
                    </Text>
                  </XStack>
                  <XStack
                    items="center"
                    justify="center"
                    m="2"
                    py="1"
                    bg="primary-background"
                    {...OUTLINE}
                    borderColor="primary-background"
                    rounded={RADIUS_CONTROL}
                  >
                    <Text style={face} fontSize={12} color="primary-color" fontWeight={WEIGHT_STRONG}>
                      Button
                    </Text>
                  </XStack>
                </YStack>
              </LookTheme>
            </YStack>
            <Text fontSize={14} text="center" fontWeight={chosen ? WEIGHT_STRONG : WEIGHT_TEXT}>
              {chosen ? `✓ ${label}` : label}
            </Text>
          </YStack>
        );
      })}
    </XStack>
  );
}
