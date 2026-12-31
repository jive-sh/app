import { Option, Schema } from "effect";
import type { DOMImperativeFactory } from "expo/dom";
import { createRef, useMemo, useState, useSyncExternalStore } from "react";
import { AppState, Platform, View, useWindowDimensions } from "react-native";
import { orgSessionTokenFor } from "../convex";
import { DiagramSession } from "../convex/diagramClient";
import { isAppStateShown } from "../foreground";

import { useStableOption } from "../stableOption";
import { useAppearance } from "../theme";
import { drawSome } from "../theme/drawSome";
import type { WorkflowDiagramProps } from "./interface";
import { useFullscreenFrame } from "./useFullscreenFrame";
import { usePanRelay } from "./usePanRelay";
import { VisiblePart, WebviewProps } from "./webviewProps";
import WorkflowDiagramDom from "./WorkflowDiagramDom";

export type { DiagramPanel, TappedElement, WorkflowComparison, WorkflowDiagramProps, WorkflowGraphs } from "./interface";

const writeVisiblePart = Schema.encodeSync(VisiblePart);

const onAppState = (listener: () => void) => {
  const listening = AppState.addEventListener("change", listener);
  return () => listening.remove();
};

/**
 * In the app, the website's diagram inside an Expo DOM component (`WorkflowDiagramDom`), sized to what it draws. The
 * webview passes touches to the diagram, so it pinches and pans as on jive.sh while the page scrolls around it.
 */
export function WorkflowDiagram(props: WorkflowDiagramProps) {
  const { palette } = useAppearance();
  const { height } = useWindowDimensions();
  const android = Platform.OS === "android";
  const isShown = useSyncExternalStore(onAppState, () => isAppStateShown(Option.fromNullishOr(AppState.currentState)));
  const commentCounts = useMemo(() => Object.fromEntries(props.commentCounts), [props.commentCounts]);
  const maybeServer = Option.flatMap(props.maybeOrganization, (organization) =>
    Option.map(Option.fromUndefinedOr(organization.convexServer), ({ url }) => ({ organization: organization.name, url })),
  );
  /** Expo puts the webview's functions only into a ref object that is still empty. It ignores a callback. */
  const [diagram] = useState(() => createRef<DOMImperativeFactory>());
  /** Calls a function of the diagram's webview, which may not be there yet. */
  const callDiagram = (name: string, ...args: ReadonlyArray<number>) => {
    const maybeCall = Option.flatMap(Option.fromNullOr(diagram.current), (webview) => Option.fromUndefinedOr(webview[name]));
    if (Option.isSome(maybeCall)) maybeCall.value(...args);
  };
  const { frame, maybeViewport, setFullscreen, maybeExpandedHeight } = useFullscreenFrame({
    address: props.address,
    start: props.startFullscreen,
    onBack: () => Option.match(props.maybePanel, { onNone: () => callDiagram("dismiss"), onSome: ({ close }) => close() }),
  });
  const receive = usePanRelay({
    maybeGroup: useStableOption(props.maybePanGroup),
    send: ({ dx, dy }) => callDiagram("pan", dx, dy),
  });
  const data = Schema.encodeSync(WebviewProps)({
    workflow: props.workflow,
    source: props.source,
    maybeCompare: props.maybeCompare,
    commentCounts,
    dark: props.dark,
    colors: { background: palette.background, text: palette.color },
    maybeServer,
    startFullscreen: props.startFullscreen,
    maybeExpandedHeight,
    isPanShared: Option.isSome(props.maybePanGroup),
    isAppShown: isShown,
  });
  /** The part of the diagram that shows on the screen, in the webview's own pixels. None while nothing is laid out. */
  const getVisibleRange = (viewportHeight: number) => {
    const maybePage = Option.flatMap(maybeViewport, ({ area }) => area.getElement());
    return Option.flatMap(Option.all({ page: maybePage, diagram: frame.getElement() }), (views) => {
      const page = views.page.getBoundingClientRect();
      const bounds = views.diagram.getBoundingClientRect();
      if (page.height === 0 || bounds.height === 0) return Option.none();
      const scale = viewportHeight / bounds.height;
      return Option.some({ top: (page.top - bounds.top) * scale, bottom: (page.bottom - bounds.top) * scale });
    });
  };
  // Expo's nested WebView takes every touch that starts inside it. Leave the page a strip for vertical swipes.
  return (
    <View ref={frame.attach} style={Option.match(maybeExpandedHeight, { onNone: () => ({ paddingHorizontal: 16 }), onSome: (height) => ({ height }) })}>
      <WorkflowDiagramDom
        ref={diagram}
        {...data}
        onFullscreenChange={async (open) => setFullscreen(open ? Option.some({ frame, address: props.address }) : Option.none())}
        getVisibleRange={(viewportHeight) => Promise.resolve(viewportHeight).then(getVisibleRange).then(writeVisiblePart)}
        onPan={async (delta) => receive(delta)}
        getOrgSessionToken={() =>
          Option.match(maybeServer, {
            onNone: async () => DiagramSession.SignedOut(),
            onSome: orgSessionTokenFor,
          })
        }
        onElement={async (tapped) => props.onElement(tapped)}
        onOpenSubWorkflow={async (step) => {
          if (Option.isSome(props.maybeOnOpenSubWorkflow)) props.maybeOnOpenSubWorkflow.value(step);
        }}
        dom={{
          // Expo exposes the initial props to the Android document before its bundle starts.
          useExpoDOMWebView: android,
          matchContents: true,
          nestedScrollEnabled: true,
          scrollEnabled: false,
          // Expo applies containerStyle after its content measurement. A full-screen dialog has no body height of its own.
          ...Option.match(maybeExpandedHeight, {
            onSome: (expandedHeight) => ({ containerStyle: { width: "100%", height: expandedHeight, maxHeight: expandedHeight } as const }),
            onNone: () => (android ? { containerStyle: { width: "100%", minHeight: Math.round(height / 2) } as const } : {}),
          }),
        }}
      />
      {Option.isSome(maybeExpandedHeight) && (
        <>
          {props.path}
          {drawSome(props.maybePanel, ({ content }) => content)}
        </>
      )}
    </View>
  );
}
