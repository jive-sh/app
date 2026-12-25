import Constants from "expo-constants";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { AccessibilityInfo, Keyboard, Platform, requireNativeComponent, StatusBar, TextInput, UIManager, View, type ScrollView as NativeScrollView, type ViewProps } from "react-native";
import { useBuildUpdate } from "../appBuildUpdate";
import { updateStatusText, useAppUpdate } from "../appUpdate";
import { topInset } from "../insets/topInset";
import { RevealContext } from "../keyboard/context";
import { coveredBy, revealBy } from "../keyboard/reveal";
import { runningVersion, runningVersionText } from "../runningVersion";
import { SiteHeader } from "../siteHeader";
import { useAppearance, type Scheme } from "../theme";
import { ErrorText, Text } from "../theme/components";
import { ScrollView, YStack } from "../theme/tamagui";
import { UpdateRequiredPage } from "./UpdateRequiredPage";

/**
 * React Native's JS SafeAreaView is a plain View on Android. Its bundled Android view reads the system bars
 * and display cutout from WindowInsets, including the smaller gesture bar. Keep the old padding only for
 * runtimes without that view. Adding it on top of the system's insets leaves bands around a fullscreen diagram.
 */
const AndroidSafeArea = Platform.OS === "android" && UIManager.hasViewManagerConfig("RCTSafeAreaView")
  ? requireNativeComponent<ViewProps>("RCTSafeAreaView") : undefined;
const needsPadding = Platform.OS === "android" && !AndroidSafeArea;
const TOP_INSET = needsPadding ? topInset({ fromWindow: StatusBar.currentHeight, fromResources: Constants.statusBarHeight }) : 0;
const BOTTOM_INSET = needsPadding ? 48 : 0;

/** The room left between the field being typed into and the keyboard. */
const FIELD_ROOM = 16;
/** Long enough for the page to be laid out again around a keyboard that just opened. */
const REVEAL_AFTER_MS = 120;

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<Scheme, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

const VersionTextContext = createContext("");
type PageFrame = RefObject<ComponentRef<typeof View> | null>;
interface FullscreenDiagram {
  readonly frame: PageFrame;
  readonly address: string;
}
export const PageViewportContext = createContext<{
  readonly area: PageFrame;
  readonly fullscreen: FullscreenDiagram | undefined;
  readonly height: number;
  readonly setFullscreen: (diagram: FullscreenDiagram | undefined) => void;
} | undefined>(undefined);
const SessionProblemContext = createContext<string | undefined>(undefined);

/** Where Android's keyboard begins, from the top of the screen; undefined while it is closed. Android draws it over the app. */
const KeyboardTopContext = createContext<number | undefined>(undefined);

function useKeyboardTop(): number | undefined {
  const [top, setTop] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (Platform.OS === "web") return;
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => setTop(endCoordinates.screenY));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setTop(undefined));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  return top;
}

/**
 * What every page is drawn in: the theme's background behind the whole screen and Android's bars. It keeps the app on
 * its newest version (`appUpdate`), so it is drawn once and stays while the page inside it changes. While jive.sh names
 * a build no over-the-air update can reach (`appBuildUpdate`), it draws only the page asking to update the app.
 */
export function Screen({ children, sessionProblem }: { readonly children: ReactNode; readonly sessionProblem?: string | undefined }) {
  const { scheme, palette } = useAppearance();
  const buildUpdate = useBuildUpdate();
  const appUpdate = useAppUpdate(palette);
  const updateText = updateStatusText(appUpdate);
  const version = runningVersionText(runningVersion);
  const keyboardTop = useKeyboardTop();
  const [appBottom, setAppBottom] = useState(0);
  const covered = coveredBy({ appBottom, keyboardTop });
  const content = (
    <KeyboardTopContext.Provider value={keyboardTop}>
    <VersionTextContext.Provider value={updateText === undefined ? version : `${version} · ${updateText}`}>
      <YStack flex={1} bg="background" pb={Math.max(BOTTOM_INSET, covered)} onLayout={({ nativeEvent }) => setAppBottom(nativeEvent.layout.y + nativeEvent.layout.height)}>
        <StatusBar barStyle={STATUS_BAR_STYLES[scheme]} />
        {buildUpdate.kind === "required"
          ? <YStack flex={1} pt={TOP_INSET}><UpdateRequiredPage update={buildUpdate} /></YStack>
          : <SessionProblemContext.Provider value={sessionProblem}>{children}</SessionProblemContext.Provider>}
      </YStack>
    </VersionTextContext.Provider>
    </KeyboardTopContext.Provider>
  );
  return AndroidSafeArea
    ? <AndroidSafeArea style={{ flex: 1, backgroundColor: palette.background }}>{content}</AndroidSafeArea>
    : content;
}

/**
 * A page: the website's header (`siteHeader`) and an optional header of its own, which stay at the top, under
 * Android's status bar, and content that scrolls below them. The page ends with the line naming the code that runs
 * (`runningVersion`) and, in the app, what it is doing about a newer version.
 */
export function Page({ header, children, keepDiagramInPlace }: {
  readonly header?: ReactNode;
  readonly children: ReactNode;
  readonly keepDiagramInPlace?: boolean;
}) {
  const versionText = useContext(VersionTextContext);
  const sessionProblem = useContext(SessionProblemContext);
  const keyboardTop = useContext(KeyboardTopContext);
  const scroller = useRef<ComponentRef<typeof NativeScrollView>>(null);
  const area = useRef<ComponentRef<typeof View>>(null);
  const offset = useRef(0);
  const [fullscreen, setFullscreen] = useState<FullscreenDiagram>();
  const [height, setHeight] = useState(0);
  const previousOffset = useRef<number | undefined>(undefined);
  const resizePage = (nextHeight: number) => {
    setHeight(nextHeight);
    // Android scrolls the focused WebView into view when the header returns. Restore after that layout.
    if (!fullscreen && previousOffset.current !== undefined) {
      scroller.current?.scrollTo({ y: previousOffset.current, animated: false });
      previousOffset.current = undefined;
    }
  };
  // Keep the same WebView and its gesture state in the page while it fills the scroll area.
  useLayoutEffect(() => {
    if (!fullscreen) return;
    const content = scroller.current?.getInnerViewRef()?.getBoundingClientRect();
    const frame = fullscreen.frame.current?.getBoundingClientRect();
    if (!content || !frame) return;
    if (previousOffset.current === undefined) previousOffset.current = offset.current;
    scroller.current?.scrollTo({ y: frame.top - content.top, animated: false });
  }, [fullscreen, height]);

  // Android otherwise aligns the entire WebView with the top of the page when a zoom button takes focus.
  // Keep native focus scrolling for assistive navigation and whenever an input is in use.
  const diagram = Platform.OS === "android" && keepDiagramInPlace;
  const [screenReader, setScreenReader] = useState(true);
  useEffect(() => {
    if (!diagram) return;
    let awaitingInitialValue = true;
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", enabled => {
      awaitingInitialValue = false;
      setScreenReader(enabled);
    });
    void AccessibilityInfo.isScreenReaderEnabled().then(enabled => {
      if (awaitingInitialValue) setScreenReader(enabled);
    });
    return () => { awaitingInitialValue = false; subscription.remove(); };
  }, [diagram]);

  const reveal = useCallback(() => {
    // Browsers bring the field into view themselves.
    if (Platform.OS === "web") return;
    const field = TextInput.State.currentlyFocusedInput();
    if (field === null || field === undefined || area.current === null) return;
    area.current.measureInWindow((_x, top, _width, height) => field.measureInWindow((_fx, fieldTop, _fw, fieldHeight) => {
      const bottom = keyboardTop === undefined ? top + height : Math.min(top + height, keyboardTop);
      const by = revealBy({ field: { top: fieldTop, bottom: fieldTop + fieldHeight }, visible: { top, bottom }, room: FIELD_ROOM });
      if (by !== 0) scroller.current?.scrollTo({ y: Math.max(0, offset.current + by), animated: false });
    }));
  }, [keyboardTop]);

  // Once the page is drawn shorter for a keyboard that just opened.
  useEffect(() => {
    if (keyboardTop === undefined) return;
    const timer = setTimeout(reveal, REVEAL_AFTER_MS);
    return () => clearTimeout(timer);
  }, [keyboardTop, reveal]);
  return (
    <>
      <YStack pt={TOP_INSET} bg={header === undefined ? "background" : "strip-background"}>
        {fullscreen ? null : <><SiteHeader />{header}</>}
      </YStack>
      <View ref={area} style={{ flex: 1 }} onLayout={({ nativeEvent }) => resizePage(nativeEvent.layout.height)}>
      <ScrollView ref={scroller as never} flex={1} keyboardShouldPersistTaps="handled" scrollEnabled={!fullscreen}
        {...(diagram && !screenReader && keyboardTop === undefined ? { scrollsChildToFocus: false } : {})}
        contentContainerStyle={{ flexGrow: 1 }} scrollEventThrottle={16} onScroll={({ nativeEvent }) => { offset.current = nativeEvent.contentOffset.y; }}>
        <PageViewportContext.Provider value={{ area, fullscreen, height, setFullscreen }}>
          <RevealContext.Provider value={reveal}><YStack grow={1} shrink={0}>
            {sessionProblem === undefined ? null : <ErrorText px="4" self="center">{sessionProblem}</ErrorText>}
            {children}
          </YStack></RevealContext.Provider>
        </PageViewportContext.Provider>
        <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="6" px="6" pt="4" text="center">{versionText}</Text>
      </ScrollView>
      </View>
    </>
  );
}
