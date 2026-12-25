"use dom";

import { useDOMImperativeHandle, type DOMImperativeFactory, type DOMProps } from "expo/dom";
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import type { ActivityOptions, ActivityView, DiagramPanGroup } from "@jive-sh/workflow-platform/dashboard/index.ts";
import type { AccessTokenAnswer } from "../convex/accessToken";
import { openWebviewDiagramClient } from "../convex/webviewDiagram";
import { usePanRelay, type PanDelta } from "./usePanRelay";
import { DiagramCanvas } from "./DiagramCanvas";
import type { TappedElement, WorkflowDiagramProps } from "./interface";

/**
 * The app's diagram: a DOM component, which Expo bundles with each update and the app shows in a WebView, so
 * the website's own renderer (`DiagramCanvas`) draws it. Props cross from the app as JSON and its functions as async
 * calls back into the app. The webview holds no session: its client asks the app for each ten-minute token for the
 * organization's server, so the session token stays in the app's keystore.
 */
export default function WorkflowDiagramDom(props: {
  readonly ref: Ref<DOMImperativeFactory>;
  readonly expandedHeight: number | undefined;
  readonly startFullscreen?: boolean;
  readonly getVisibleRange: NonNullable<ActivityOptions["getVisibleRange"]>;
  readonly onFullscreenChange: NonNullable<ActivityOptions["onFullscreenChange"]>;
  readonly onPan?: (delta: PanDelta) => Promise<void>;
  readonly workflow: string;
  /** The organization's server, for a live source. */
  readonly server?: { readonly organization: string; readonly url: string };
  readonly source: WorkflowDiagramProps["source"];
  readonly compare?: WorkflowDiagramProps["compare"];
  readonly commentCounts: Readonly<Record<string, number>>;
  readonly dark: boolean;
  /** The page's own colours, so the webview reads as part of it. */
  readonly colors: { readonly background: string; readonly text: string };
  readonly getAccessToken?: () => Promise<AccessTokenAnswer>;
  readonly onElement: (element: TappedElement) => Promise<void>;
  readonly onOpenSubWorkflow?: (step: string) => Promise<void>;
  readonly dom?: DOMProps;
}) {
  const [group] = useState<DiagramPanGroup>(() => new Set());
  const activity = useRef<ActivityView>(null);
  const panGroup = props.onPan === undefined ? undefined : group;
  const receive = usePanRelay({ group: panGroup, send: delta => void props.onPan?.(delta) });
  useDOMImperativeHandle<DOMImperativeFactory>(props.ref, () => ({
    dismiss() {
      activity.current?.dismiss();
    },
    pan(dx, dy) {
      if (typeof dx === "number" && typeof dy === "number") receive({ dx, dy });
    },
  }), [receive]);
  const counts = useMemo(() => new Map(Object.entries(props.commentCounts)), [props.commentCounts]);
  const { organization, url } = props.server ?? {};
  const getAccessToken = props.getAccessToken;
  const connection = organization !== undefined && url !== undefined && getAccessToken !== undefined ? {
    key: `${organization} ${url}`,
    open: () => openWebviewDiagramClient({ organization, url, getAccessToken }),
  } : undefined;

  useEffect(() => {
    document.body.style.margin = "0";
    document.body.style.background = props.colors.background;
    document.body.style.color = props.colors.text;
  }, [props.colors.background, props.colors.text]);

  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", width: "100%", gap: 12,
      // The dialog is in the top layer. Keep Expo from measuring the taller, inactive page behind it.
      ...(props.expandedHeight === undefined ? { padding: "8px 0" } : { height: props.expandedHeight, overflow: "hidden" }),
      fontFamily: "sans-serif" }}>
      <DiagramCanvas panGroup={panGroup} workflow={props.workflow} source={props.source} {...(props.compare === undefined ? {} : { compare: props.compare })}
        getVisibleRange={props.getVisibleRange} startFullscreen={props.startFullscreen} onFullscreenChange={props.onFullscreenChange} activity={activity}
        commentCounts={counts} onElement={(tapped) => void props.onElement(tapped)}
        {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: (step: string) => void props.onOpenSubWorkflow?.(step) })}
        dark={props.dark} connection={connection} />
    </div>
  );
}
