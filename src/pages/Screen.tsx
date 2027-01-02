import { Option, pipe } from "effect";
import Constants from "expo-constants";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Keyboard, Platform, requireNativeComponent, StatusBar, UIManager, View, type ViewProps } from "react-native";
import { useBuildUpdate } from "../appBuildUpdate";
import { getUpdateText, useAppUpdate } from "../appUpdate";
import { useElementRef, type ElementRef } from "../elementRef";
import { ignore } from "../ignore";
import { topInset } from "../insets/topInset";
import { KeyboardTopContext, RevealContext } from "../keyboard/context";
import { coveredBy } from "../keyboard/reveal";
import { useRevealField } from "../keyboard/useRevealField";
import { runningVersion, runningVersionText } from "../runningVersion";
import { SiteHeader } from "../siteHeader";
import { useStableMaybe } from "../stableMaybe";
import { useAppearance, type Scheme } from "../theme";
import { ErrorText, Text } from "../theme/components";
import { drawSome } from "../theme/drawSome";
import { ScrollView, YStack } from "../theme/tamagui";
import { createPageOverlay, PageOverlayContext, PageOverlayOutlet, type PageOverlay } from "./OverPage";
import { UpdateRequiredPage } from "./UpdateRequiredPage";
import type { Content } from "../theme/content";

/**
 * React Native's JS SafeAreaView is a plain View on Android. Its bundled Android view reads the system bars
 * and display cutout from WindowInsets, including the smaller gesture bar. Keep the old padding only for
 * runtimes without that view. Adding it on top of the system's insets leaves bands around a fullscreen diagram.
 */
const maybeAndroidSafeArea =
  Platform.OS === "android" && UIManager.hasViewManagerConfig("RCTSafeAreaView")
    ? Option.some(requireNativeComponent<ViewProps>("RCTSafeAreaView"))
    : Option.none();
const needsPadding = Platform.OS === "android" && Option.isNone(maybeAndroidSafeArea);
const TOP_INSET = needsPadding ? topInset({ maybeFromWindow: Option.fromNullishOr(StatusBar.currentHeight), fromResources: Constants.statusBarHeight }) : 0;
const BOTTOM_INSET = needsPadding ? 48 : 0;

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<Scheme, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

const VersionTextContext = createContext("");
type PageFrame = ElementRef<ComponentRef<typeof View>>;
interface FullscreenDiagram {
  readonly frame: PageFrame;
  readonly address: string;
}
interface PageViewport {
  readonly area: PageFrame;
  readonly maybeFullscreen: Option.Option<FullscreenDiagram>;
  readonly height: number;
  readonly setFullscreen: (maybeDiagram: Option.Option<FullscreenDiagram>) => void;
}
export const PageViewportContext = createContext(Option.none<PageViewport>());
const SessionProblemContext = createContext(Option.none<string>());

function useKeyboardTop(): Option.Option<number> {
  const [maybeTop, setTop] = useState(Option.none<number>());
  useEffect(() => {
    if (Platform.OS === "web") return () => {};
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => setTop(Option.some(endCoordinates.screenY)));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setTop(Option.none()));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return useStableMaybe(maybeTop);
}

/**
 * What every page is drawn in: the theme's background behind the whole screen and Android's bars. It keeps the app on
 * its newest version (`appUpdate`), so it is drawn once and stays while the page inside it changes. While jive.sh names
 * a build no over-the-air update can reach (`appBuildUpdate`), it draws only the page asking to update the app.
 */
export function Screen({ children, maybeSessionProblem }: { readonly children: Content; readonly maybeSessionProblem: Option.Option<string> }) {
  const { scheme, palette } = useAppearance();
  const buildUpdate = useBuildUpdate();
  const appUpdate = useAppUpdate(palette);
  const version = runningVersionText(runningVersion);
  const maybeKeyboardTop = useKeyboardTop();
  const [appBottom, setAppBottom] = useState(0);
  const covered = coveredBy({ appBottom, maybeKeyboardTop });
  const content = (
    <KeyboardTopContext.Provider value={maybeKeyboardTop}>
      <VersionTextContext.Provider
        value={Option.match(getUpdateText(appUpdate), { onNone: () => version, onSome: (updateText) => `${version} · ${updateText}` })}
      >
        <YStack
          flex={1}
          bg="background"
          pb={Math.max(BOTTOM_INSET, covered)}
          onLayout={({ nativeEvent }) => setAppBottom(nativeEvent.layout.y + nativeEvent.layout.height)}
        >
          <StatusBar barStyle={STATUS_BAR_STYLES[scheme]} />
          {buildUpdate.kind === "required" ? (
            <YStack flex={1} pt={TOP_INSET}>
              <UpdateRequiredPage update={buildUpdate} />
            </YStack>
          ) : (
            <SessionProblemContext.Provider value={maybeSessionProblem}>{children}</SessionProblemContext.Provider>
          )}
        </YStack>
      </VersionTextContext.Provider>
    </KeyboardTopContext.Provider>
  );
  return Option.match(maybeAndroidSafeArea, {
    onNone: () => content,
    onSome: (AndroidSafeArea) => <AndroidSafeArea style={{ flex: 1, backgroundColor: palette.background }}>{content}</AndroidSafeArea>,
  });
}

/** A page with nothing above its content but the website's header. */
export const Page = ({ children }: { readonly children: Content }) => (
  <PageUnder maybeHeader={Option.none()} keepDiagramInPlace={false}>
    {children}
  </PageUnder>
);

/**
 * A page: the website's header (`siteHeader`) and an optional header of its own, which stay at the top, under
 * Android's status bar, and content that scrolls below them. The page ends with the line naming the code that runs
 * (`runningVersion`) and, in the app, what it is doing about a newer version. In the app, what its content draws over the
 * page (`OverPage`) comes after both, so it stays where it is while the page scrolls.
 */
export function PageUnder({
  maybeHeader,
  children,
  keepDiagramInPlace,
}: {
  readonly maybeHeader: Option.Option<Content>;
  readonly children: Content;
  readonly keepDiagramInPlace: boolean;
}) {
  const versionText = useContext(VersionTextContext);
  const maybeSessionProblem = useContext(SessionProblemContext);
  const maybeKeyboardTop = useContext(KeyboardTopContext);
  const scroller = useElementRef<ComponentRef<typeof ScrollView>>();
  const area = useElementRef<ComponentRef<typeof View>>();
  const offset = useRef(0);
  const [maybeFullscreen, setFullscreen] = useState(Option.none<FullscreenDiagram>());
  // In the app the page makes room for the diagram. A browser draws it above a page that stays as it was.
  const maybeFilling = Platform.OS === "web" ? Option.none() : maybeFullscreen;
  const isFilled = Option.isSome(maybeFilling);
  const [height, setHeight] = useState(0);
  const maybePreviousOffset = useRef(Option.none<number>());
  const scrollTo = useCallback(
    (y: number) => {
      const maybeScroller = scroller.getElement();
      if (Option.isSome(maybeScroller)) maybeScroller.value.scrollTo({ y, animated: false });
    },
    [scroller],
  );
  const resizePage = (nextHeight: number) => {
    setHeight(nextHeight);
    // Android scrolls the focused WebView into view when the header returns. Restore after that layout.
    if (!isFilled && Option.isSome(maybePreviousOffset.current)) {
      scrollTo(maybePreviousOffset.current.value);
      maybePreviousOffset.current = Option.none();
    }
  };
  // Keep the same WebView and its gesture state in the page while it fills the scroll area.
  useLayoutEffect(() => {
    if (Option.isNone(maybeFilling)) return;
    // The header has just made room. Measured before the next frame, so the diagram is never laid out at the height from before.
    const maybeArea = area.getElement();
    if (Option.isSome(maybeArea)) setHeight(maybeArea.value.getBoundingClientRect().height);
    const maybeContent = pipe(
      scroller.getElement(),
      Option.flatMap((drawn) => Option.fromNullishOr(drawn.getInnerViewRef())),
    );
    const maybeFrame = maybeFilling.value.frame.getElement();
    if (Option.isNone(maybeContent) || Option.isNone(maybeFrame)) return;
    if (Option.isNone(maybePreviousOffset.current)) maybePreviousOffset.current = Option.some(offset.current);
    scrollTo(maybeFrame.value.getBoundingClientRect().top - maybeContent.value.getBoundingClientRect().top);
  }, [maybeFilling, height, area, scroller, scrollTo]);

  // Android otherwise aligns the entire WebView with the top of the page when a zoom button takes focus.
  // Keep native focus scrolling for assistive navigation and whenever an input is in use.
  const diagram = Platform.OS === "android" && keepDiagramInPlace;
  const [screenReader, setScreenReader] = useState(true);
  useEffect(() => {
    if (!diagram) return () => {};
    let awaitingInitialValue = true;
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", (enabled) => {
      awaitingInitialValue = false;
      setScreenReader(enabled);
    });
    // Without an answer the page goes on scrolling as it does for a screen reader.
    AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => {
        if (awaitingInitialValue) setScreenReader(enabled);
      })
      .catch(ignore);
    return () => {
      awaitingInitialValue = false;
      subscription.remove();
    };
  }, [diagram]);

  const reveal = useRevealField({ scroller, area, offset });
  const [maybeOverlay] = useState(() => (Platform.OS === "web" ? Option.none<PageOverlay>() : Option.some(createPageOverlay())));
  return (
    <>
      <YStack pt={TOP_INSET} bg={Option.isNone(maybeHeader) ? "background" : "strip-background"}>
        {!isFilled && (
          <>
            <SiteHeader />
            {Option.getOrElse(maybeHeader, () => (
              <></>
            ))}
          </>
        )}
      </YStack>
      <View ref={area.attach} style={{ flex: 1 }} onLayout={({ nativeEvent }) => resizePage(nativeEvent.layout.height)}>
        <ScrollView
          ref={scroller.attach}
          flex={1}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!isFilled}
          {...(isFilled || (diagram && !screenReader && Option.isNone(maybeKeyboardTop)) ? { scrollsChildToFocus: false } : {})}
          contentContainerStyle={{ flexGrow: 1 }}
          scrollEventThrottle={16}
          onScroll={({ nativeEvent }) => {
            offset.current = nativeEvent.contentOffset.y;
          }}
        >
          <PageViewportContext.Provider value={Option.some({ area, maybeFullscreen, height, setFullscreen })}>
            <RevealContext.Provider value={reveal}>
              <YStack grow={1} shrink={0}>
                {drawSome(maybeSessionProblem, (problem) => (
                  <ErrorText px="4" self="center">
                    {problem}
                  </ErrorText>
                ))}
                <PageOverlayContext.Provider value={maybeOverlay}>{children}</PageOverlayContext.Provider>
              </YStack>
            </RevealContext.Provider>
          </PageViewportContext.Provider>
          <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="6" px="6" pt="4" text="center">
            {versionText}
          </Text>
        </ScrollView>
      </View>
      {drawSome(maybeOverlay, (overlay) => (
        <PageOverlayOutlet overlay={overlay} />
      ))}
    </>
  );
}
