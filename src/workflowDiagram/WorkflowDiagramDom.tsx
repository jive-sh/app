"use dom";

import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";
import { Option, Schema } from "effect";
import { useEffect, useMemo, useRef, useState, type createRef } from "react";
import type { ActivityView, DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { DiagramSession } from "../convex/diagramClient";
import { openWebviewDiagramClient } from "../convex/webviewDiagram";
import { ignore } from "../ignore";
import { useStableMaybe } from "../stableMaybe";
import { usePanRelay, type PanDelta } from "./usePanRelay";
import { DiagramCanvas } from "./DiagramCanvas";
import type { TappedElement } from "./interface";
import { createSentVisibility } from "./visibility";
import { createVisibleRange } from "./visibleRange";
import { VisiblePart, WebviewProps } from "./webviewProps";

/** The app's own functions, which the webview calls over Expo's bridge. */
interface AppCalls {
  readonly getVisibleRange: () => Promise<typeof VisiblePart.Encoded>;
  readonly onFullscreenChange: (isFullscreen: boolean) => Promise<void>;
  readonly onPan: (delta: PanDelta) => Promise<void>;
  readonly getOrgSessionToken: () => Promise<DiagramSession>;
  readonly onElement: (element: TappedElement) => Promise<void>;
  readonly onOpenSubWorkflow: (step: string) => Promise<void>;
}

const readProps = Schema.decodeUnknownSync(WebviewProps);
const readVisiblePart = Schema.decodeUnknownSync(VisiblePart);
const readDelta = Schema.decodeUnknownOption(Schema.Tuple([Schema.Number, Schema.Number]));

/**
 * The app's diagram: a DOM component, which Expo bundles with each update and the app shows in a WebView, so
 * the website's own renderer (`DiagramCanvas`) draws it. Props cross from the app as JSON and its functions as async
 * calls back into the app. The app gives the webview only the selected organization's session token.
 */
export default function WorkflowDiagramDom({
  ref,
  dom: _,
  getVisibleRange,
  onFullscreenChange,
  onPan,
  getOrgSessionToken,
  onElement,
  onOpenSubWorkflow,
  ...sent
}: AppCalls &
  typeof WebviewProps.Encoded & {
    readonly ref: ReturnType<typeof createRef<DOMImperativeFactory>>;
    readonly dom: DOMProps;
  }) {
  const { workflow, source, maybeCompare, dark, colors, maybeServer, startFullscreen, maybeExpandedHeight, isPanShared, isAppShown } = readProps(sent);
  const [group] = useState<DiagramPanGroup>(() => new Set());
  const view = useRef(Option.none<ActivityView>());
  const [visibility] = useState(() => createSentVisibility(isAppShown));
  useEffect(() => visibility.set(isAppShown), [visibility, isAppShown]);
  const isFullscreen = useRef(startFullscreen);
  const sentHeight = useRef(maybeExpandedHeight);
  sentHeight.current = maybeExpandedHeight;
  const [visibleRange] = useState(() =>
    createVisibleRange({
      isSettled: !startFullscreen,
      readLayout: () => ({
        maybeExpandedHeight: sentHeight.current,
        isFullscreen: isFullscreen.current,
        windowHeight: window.innerHeight,
        contentHeight: document.body.clientHeight,
      }),
      measure: () => getVisibleRange().then(readVisiblePart),
    }),
  );
  // What the app sends and the window's new size arrive in either order.
  useEffect(() => visibleRange.onSent());
  useEffect(() => {
    window.addEventListener("resize", visibleRange.onResize);
    return () => window.removeEventListener("resize", visibleRange.onResize);
  }, [visibleRange]);
  const maybePanGroup = useStableMaybe(isPanShared ? Option.some(group) : Option.none());
  const receive = usePanRelay({
    maybeGroup: maybePanGroup,
    send: (delta) => {
      onPan(delta).catch(ignore);
    },
  });
  useDOMImperativeHandle<DOMImperativeFactory>(
    ref,
    () => ({
      dismiss() {
        if (Option.isSome(view.current)) view.current.value.dismiss();
      },
      pan(...sentDelta) {
        const maybeDelta = readDelta(sentDelta);
        if (Option.isSome(maybeDelta)) receive({ dx: maybeDelta.value[0], dy: maybeDelta.value[1] });
      },
    }),
    [receive],
  );
  const counts = useMemo(() => new Map(Object.entries(sent.commentCounts)), [sent.commentCounts]);
  const maybeConnection = Option.map(maybeServer, ({ organization, url }) => ({
    key: `${organization} ${url}`,
    open: () => openWebviewDiagramClient({ organization, url, getOrgSessionToken }),
  }));

  useEffect(() => {
    document.body.style.margin = "0";
    document.body.style.background = colors.background;
    document.body.style.color = colors.text;
  }, [colors.background, colors.text]);

  return (
    <div
      className="jive-workflow-diagram"
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        gap: 12,
        // The dialog is in the top layer. Keep Expo from measuring the taller, inactive page behind it.
        ...Option.match(maybeExpandedHeight, { onNone: () => ({ padding: "8px 0" }), onSome: (height) => ({ height, overflow: "hidden" }) }),
        fontFamily: "sans-serif",
      }}
    >
      <DiagramCanvas
        maybePanGroup={maybePanGroup}
        workflow={workflow}
        source={source}
        maybeCompare={maybeCompare}
        maybeGetVisibleRange={Option.some(visibleRange.getVisibleRange)}
        startFullscreen={startFullscreen}
        onFullscreenChange={(open) => {
          // A diagram that starts in fullscreen says so too.
          if (isFullscreen.current !== open) {
            isFullscreen.current = open;
            visibleRange.onSwitch();
          }
          return onFullscreenChange(open);
        }}
        view={view}
        path={<></>}
        maybePanel={Option.none()}
        commentCounts={counts}
        onElement={(tapped) => {
          onElement(tapped).catch(ignore);
        }}
        maybeOnOpenSubWorkflow={Option.some((step: string) => {
          onOpenSubWorkflow(step).catch(ignore);
        })}
        dark={dark}
        maybeConnection={maybeConnection}
        visibility={visibility}
      />
    </div>
  );
}
