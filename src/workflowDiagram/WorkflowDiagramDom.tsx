"use dom";

import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";
import { Option, Schema } from "effect";
import { useEffect, useMemo, useRef, useState, type createRef } from "react";
import type { ActivityView, DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { AccessTokenAnswer } from "../convex/accessToken";
import { openWebviewDiagramClient } from "../convex/webviewDiagram";
import { useStableOption } from "../stableOption";
import { usePanRelay, type PanDelta } from "./usePanRelay";
import { DiagramCanvas } from "./DiagramCanvas";
import type { TappedElement } from "./interface";
import { VisiblePart, WebviewProps } from "./webviewProps";

/** The app's own functions, which the webview calls over Expo's bridge. */
interface AppCalls {
  readonly getVisibleRange: (viewportHeight: number) => Promise<typeof VisiblePart.Encoded>;
  readonly onFullscreenChange: (isFullscreen: boolean) => Promise<void>;
  readonly onPan: (delta: PanDelta) => Promise<void>;
  readonly getAccessToken: () => Promise<AccessTokenAnswer>;
  readonly onElement: (element: TappedElement) => Promise<void>;
  readonly onOpenSubWorkflow: (step: string) => Promise<void>;
}

const readProps = Schema.decodeUnknownSync(WebviewProps);
const readVisiblePart = Schema.decodeUnknownSync(VisiblePart);
const readDelta = Schema.decodeUnknownOption(Schema.Tuple([Schema.Number, Schema.Number]));

/**
 * The app's diagram: a DOM component, which Expo bundles with each update and the app shows in a WebView, so
 * the website's own renderer (`DiagramCanvas`) draws it. Props cross from the app as JSON and its functions as async
 * calls back into the app. The webview holds no session: its client asks the app for each ten-minute token for the
 * organization's server, so the session token stays in the app's keystore.
 */
export default function WorkflowDiagramDom({
  ref,
  dom: _,
  getVisibleRange,
  onFullscreenChange,
  onPan,
  getAccessToken,
  onElement,
  onOpenSubWorkflow,
  ...sent
}: AppCalls &
  typeof WebviewProps.Encoded & {
    readonly ref: ReturnType<typeof createRef<DOMImperativeFactory>>;
    readonly dom: DOMProps;
  }) {
  const { workflow, source, maybeCompare, dark, colors, maybeServer, startFullscreen, maybeExpandedHeight, isPanShared } = readProps(sent);
  const [group] = useState<DiagramPanGroup>(() => new Set());
  const view = useRef(Option.none<ActivityView>());
  const maybePanGroup = useStableOption(isPanShared ? Option.some(group) : Option.none());
  const receive = usePanRelay({
    maybeGroup: maybePanGroup,
    send: (delta) => {
      onPan(delta);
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
    open: () => openWebviewDiagramClient({ organization, url, getAccessToken }),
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
        maybeGetVisibleRange={Option.some((viewportHeight: number) => getVisibleRange(viewportHeight).then(readVisiblePart))}
        startFullscreen={startFullscreen}
        onFullscreenChange={onFullscreenChange}
        view={view}
        path={<></>}
        maybePanel={Option.none()}
        commentCounts={counts}
        onElement={(tapped) => {
          onElement(tapped);
        }}
        maybeOnOpenSubWorkflow={Option.some((step: string) => {
          onOpenSubWorkflow(step);
        })}
        dark={dark}
        maybeConnection={maybeConnection}
      />
    </div>
  );
}
