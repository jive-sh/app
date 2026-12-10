import { useMemo } from "react";
import { Platform } from "react-native";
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
      // Android needs Expo's bridge to expose the initial props before the OTA's DOM bundle starts.
      dom={{ useExpoDOMWebView: Platform.OS === "android", matchContents: true, nestedScrollEnabled: true, scrollEnabled: false }} />
  );
}
