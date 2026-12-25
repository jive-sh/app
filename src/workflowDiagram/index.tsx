import type { DOMImperativeFactory } from "expo/dom";
import { useContext, useEffect, useMemo, useRef, type ComponentRef } from "react";
import { BackHandler, Platform, View, useWindowDimensions } from "react-native";
import { PageViewportContext } from "../pages/Screen";
import { organizationServers } from "../server";
import { useAppearance } from "../theme";
import type { WorkflowDiagramProps } from "./interface";
import { usePanRelay, type PanDelta } from "./usePanRelay";
import WorkflowDiagramDom from "./WorkflowDiagramDom";

export type { TappedElement, WorkflowDiagramProps } from "./interface";

/**
 * In the app, the website's diagram inside an Expo DOM component (`WorkflowDiagramDom`), sized to what it draws. The
 * webview passes touches to the diagram, so it pinches and pans as on jive.sh while the page scrolls around it.
 */
export function WorkflowDiagram(props: WorkflowDiagramProps) {
  const { palette } = useAppearance();
  const { height } = useWindowDimensions();
  const android = Platform.OS === "android";
  const commentCounts = useMemo(() => Object.fromEntries(props.commentCounts), [props.commentCounts]);
  const url = props.organization?.convexServer?.url;
  const organization = props.organization?.name;
  const diagram = useRef<DOMImperativeFactory>(null);
  const frame = useRef<ComponentRef<typeof View>>(null);
  const viewport = useContext(PageViewportContext);
  const expanded = viewport?.fullscreen?.frame === frame;
  const expandedHeight = expanded ? viewport.height : undefined;
  const setFullscreen = viewport?.setFullscreen;
  useEffect(() => {
    if (!expanded) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      diagram.current?.exitFullscreen?.();
      return true;
    });
    return () => {
      back.remove();
      setFullscreen?.(undefined);
    };
  }, [expanded, setFullscreen]);
  const receive = usePanRelay({
    group: props.panGroup,
    send: ({ dx, dy }) => diagram.current?.pan?.(dx, dy),
  });
  // Expo's nested WebView takes every touch that starts inside it. Leave the page a strip for vertical swipes.
  return (
    <View ref={frame} style={expanded ? { height: expandedHeight } : { paddingHorizontal: 16 }}>
      <WorkflowDiagramDom ref={diagram} workflow={props.workflow} source={props.source}
        expandedHeight={expandedHeight}
        onFullscreenChange={async (open) => setFullscreen?.(open ? { frame, address: props.address } : undefined)}
        getVisibleRange={async (viewportHeight) => {
          const page = viewport?.area.current?.getBoundingClientRect();
          const bounds = frame.current?.getBoundingClientRect();
          if (!page || !bounds || !page.height || !bounds.height) return null;
          const scale = viewportHeight / bounds.height;
          return { top: (page.top - bounds.top) * scale, bottom: (page.bottom - bounds.top) * scale };
        }}
        {...(url !== undefined && organization !== undefined ? { server: { organization, url } } : {})}
        {...(props.compare === undefined ? {} : { compare: props.compare })}
        commentCounts={commentCounts} dark={props.dark} colors={{ background: palette.background, text: palette.color }}
        {...(props.panGroup === undefined ? {} : { onPan: async (delta: PanDelta) => receive(delta) })}
        {...(organization === undefined ? {} : { getAccessToken: () => organizationServers.accessTokenFor(organization) })}
        onElement={async (tapped) => props.onElement(tapped)}
        {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: async (step: string) => props.onOpenSubWorkflow?.(step) })}
        dom={{
          // Expo exposes the initial props to the Android document before its bundle starts.
          useExpoDOMWebView: android, matchContents: true, nestedScrollEnabled: true, scrollEnabled: false,
          // Expo applies containerStyle after its content measurement. A full-screen dialog has no body height of its own.
          ...(expanded ? { containerStyle: { width: "100%", height: expandedHeight, maxHeight: expandedHeight } }
            : android ? { containerStyle: { width: "100%", minHeight: Math.round(height / 2) } } : {}),
        }} />
    </View>
  );
}
