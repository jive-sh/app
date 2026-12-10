import { useMemo } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { organizationServers } from "../server";
import { useAppearance } from "../theme";
import type { WorkflowDiagramProps } from "./interface";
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
  return (
    <WorkflowDiagramDom workflow={props.workflow} source={props.source}
      {...(url !== undefined && organization !== undefined ? { server: { organization, url } } : {})}
      {...(props.compare === undefined ? {} : { compare: props.compare })}
      commentCounts={commentCounts} dark={props.dark} colors={{ background: palette.background, text: palette.color }}
      getAccessToken={(name) => organizationServers.accessTokenFor(name)}
      onElement={async (tapped) => props.onElement(tapped)}
      {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: async (step: string) => props.onOpenSubWorkflow?.(step) })}
      dom={{
        // Expo exposes the initial props to the Android document before its bundle starts.
        useExpoDOMWebView: android, matchContents: true, nestedScrollEnabled: true, scrollEnabled: false,
        // Fit the diagram against the screen before measuring the contents, which are sized from the viewport.
        ...(android ? { containerStyle: { width: "100%", minHeight: Math.round(height / 2) } } : {}),
      }} />
  );
}
