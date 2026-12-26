import { useAppearance } from "../theme";
import { Text } from "../theme/components";
import { WEIGHT_STRONG } from "../theme/shape";
import { XStack } from "../theme/tamagui";
import { jiveMarkSvg } from "./jiveMark";

/** The website's header: Jive's mark and name, in the theme's text colour, above every page's own header. */
export function SiteHeader() {
  const { palette } = useAppearance();
  return (
    <XStack items="center" px="4" pt="3" pb="2" role="banner">
      <a href="/" aria-label="Jive home" style={{ color: "inherit", textDecoration: "none" }}>
        <XStack items="center" gap="2">
          <span
            aria-hidden
            style={{ display: "flex", width: 32, height: 32 }}
            dangerouslySetInnerHTML={{ __html: jiveMarkSvg({ ink: palette.color, small: false, size: 32 }) }}
          />
          <Text fontSize={20} fontWeight={WEIGHT_STRONG}>
            Jive
          </Text>
        </XStack>
      </a>
    </XStack>
  );
}
