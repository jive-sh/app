"use dom";

import type { WorkflowGraph } from "@jive-sh/workflow-platform";
import { ConvexClient } from "convex/browser";
import type { DOMProps } from "expo/dom";
import { useEffect, useMemo, useState } from "react";
import { DiagramCanvas } from "./DiagramCanvas";
import type { TappedElement } from "./interface";

/**
 * The app's diagram: a DOM component, which Expo bundles with each update and the app shows in react-native-webview, so
 * the website's own renderer (`DiagramCanvas`) draws it. Props cross from the app as JSON and its functions as async
 * calls back into the app. The webview holds no session: its client asks the app for each ten-minute token for the
 * organization's server, so the session token stays in the app's keystore.
 */
export default function WorkflowDiagramDom(props: {
  readonly workflow: string;
  /** The organization's server, for a live source. */
  readonly server?: { readonly organization: string; readonly url: string };
  readonly source: { readonly kind: "live" } | { readonly kind: "static"; readonly graphs: Readonly<Record<string, WorkflowGraph>> };
  readonly compare?: { readonly current: WorkflowGraph; readonly proposed: WorkflowGraph; readonly side: "current" | "proposed" };
  readonly commentCounts: Readonly<Record<string, number>>;
  readonly dark: boolean;
  /** The page's own colours, so the webview reads as part of it. */
  readonly colors: { readonly background: string; readonly text: string };
  readonly getAccessToken: (organization: string) => Promise<string | null>;
  readonly onElement: (element: TappedElement) => Promise<void>;
  readonly onOpenSubWorkflow?: (step: string) => Promise<void>;
  readonly dom?: DOMProps;
}) {
  const [problem, setProblem] = useState<string>();
  const counts = useMemo(() => new Map(Object.entries(props.commentCounts)), [props.commentCounts]);
  const { organization, url } = props.server ?? {};
  const getAccessToken = props.getAccessToken;
  const connection = organization !== undefined && url !== undefined ? {
    key: `${organization} ${url}`,
    open: () => {
      const client = new ConvexClient(url);
      client.setAuth(() => getAccessToken(organization));
      return client;
    },
  } : undefined;

  useEffect(() => {
    document.body.style.margin = "0";
    document.body.style.background = props.colors.background;
    document.body.style.color = props.colors.text;
  }, [props.colors.background, props.colors.text]);

  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", width: "100%", gap: 12, padding: "8px 0", fontFamily: "sans-serif" }}>
      {problem === undefined ? null : <p style={{ margin: "0 16px", fontSize: 14 }}>{`Couldn’t draw the diagram: ${problem}`}</p>}
      <DiagramCanvas workflow={props.workflow} source={props.source} {...(props.compare === undefined ? {} : { compare: props.compare })}
        commentCounts={counts} onElement={(tapped) => void props.onElement(tapped)}
        {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: (step: string) => void props.onOpenSubWorkflow?.(step) })}
        dark={props.dark} connection={connection} onProblem={setProblem} />
    </div>
  );
}
