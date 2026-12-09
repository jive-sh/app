import Constants from "expo-constants";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Keyboard, Platform, StatusBar, TextInput, View, type ScrollView as NativeScrollView } from "react-native";
import { buildUpdateText, useBuildUpdate, type BuildUpdate } from "../appBuildUpdate";
import { updateStatusText, useAppUpdate } from "../appUpdate";
import { topInset } from "../insets/topInset";
import { RevealContext } from "../keyboard/context";
import { coveredBy, revealBy } from "../keyboard/reveal";
import { runningVersion, runningVersionText } from "../runningVersion";
import { SiteHeader } from "../siteHeader";
import { useAppearance, type Scheme } from "../theme";
import { ActionButton, ErrorText, Text } from "../theme/components";
import { ScrollView, YStack } from "../theme/tamagui";

/**
 * Android draws the app under its status bar and its navigation bar. React Native reports the status bar's height and
 * not the navigation bar's, so the bottom is the tallest one, three buttons (48); the gesture bar is shorter.
 */
const TOP_INSET = Platform.OS === "android" ? topInset({ fromWindow: StatusBar.currentHeight, fromResources: Constants.statusBarHeight }) : 0;
const BOTTOM_INSET = Platform.OS === "android" ? 48 : 0;

/** The room left between the field being typed into and the keyboard. */
const FIELD_ROOM = 16;
/** Long enough for the page to be laid out again around a keyboard that just opened. */
const REVEAL_AFTER_MS = 120;

/** The status bar's icons: dark on the light theme, light on the dark theme. */
const STATUS_BAR_STYLES: Readonly<Record<Scheme, "dark-content" | "light-content">> = { light: "dark-content", dark: "light-content" };

const VersionTextContext = createContext("");
const BuildUpdateContext = createContext<BuildUpdate>({ kind: "none" });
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
 * its newest version (`appUpdate`), so it is drawn once and stays while the page inside it changes.
 */
export function Screen({ children, sessionProblem }: { readonly children: ReactNode; readonly sessionProblem?: string | undefined }) {
  const { scheme, palette } = useAppearance();
  const buildUpdate = useBuildUpdate();
  const appUpdate = useAppUpdate(palette);
  // A newer build is what the phone needs next; an update check on the old one says nothing it can act on.
  const updateText = buildUpdate.kind === "available" ? buildUpdateText(buildUpdate) : updateStatusText(appUpdate);
  const version = runningVersionText(runningVersion);
  const keyboardTop = useKeyboardTop();
  const [appBottom, setAppBottom] = useState(0);
  const covered = coveredBy({ appBottom, keyboardTop });
  return (
    <KeyboardTopContext.Provider value={keyboardTop}>
    <BuildUpdateContext.Provider value={buildUpdate}>
    <VersionTextContext.Provider value={updateText === undefined ? version : `${version} · ${updateText}`}>
      <YStack flex={1} bg="background" pb={Math.max(BOTTOM_INSET, covered)} onLayout={({ nativeEvent }) => setAppBottom(nativeEvent.layout.y + nativeEvent.layout.height)}>
        <StatusBar barStyle={STATUS_BAR_STYLES[scheme]} />
        <SessionProblemContext.Provider value={sessionProblem}>{children}</SessionProblemContext.Provider>
      </YStack>
    </VersionTextContext.Provider>
    </BuildUpdateContext.Provider>
    </KeyboardTopContext.Provider>
  );
}

/**
 * A page: the website's header (`siteHeader`) and an optional header of its own, which stay at the top, under
 * Android's status bar, and content that scrolls below them. The page ends with the line naming the code that runs
 * (`runningVersion`) and, in the app, what it is doing about a newer version.
 */
export function Page({ header, children }: { readonly header?: ReactNode; readonly children: ReactNode }) {
  const versionText = useContext(VersionTextContext);
  const buildUpdate = useContext(BuildUpdateContext);
  const sessionProblem = useContext(SessionProblemContext);
  const keyboardTop = useContext(KeyboardTopContext);
  const scroller = useRef<ComponentRef<typeof NativeScrollView>>(null);
  const area = useRef<ComponentRef<typeof View>>(null);
  const offset = useRef(0);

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
      <YStack pt={TOP_INSET} bg={header === undefined ? "background" : "strip-background"}><SiteHeader />{header}</YStack>
      <View ref={area} style={{ flex: 1 }}>
      <ScrollView ref={scroller as never} flex={1} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }} scrollEventThrottle={16} onScroll={({ nativeEvent }) => { offset.current = nativeEvent.contentOffset.y; }}>
        <RevealContext.Provider value={reveal}><YStack grow={1} shrink={0}>
          {sessionProblem === undefined ? null : <ErrorText px="4" self="center">{sessionProblem}</ErrorText>}
          {children}
        </YStack></RevealContext.Provider>
        {buildUpdate.kind === "available" ? <YStack px="6" pt="4" items="center">
          <ActionButton emphasis="primary" size="small" onPress={buildUpdate.install}>Install the new app build</ActionButton>
        </YStack> : null}
        <Text aria-label="Version" select="text" color="muted-color" fontSize={12} pb="6" px="6" pt="4" text="center">{versionText}</Text>
      </ScrollView>
      </View>
    </>
  );
}
