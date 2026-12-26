import { Option } from "effect";
import type { ComponentRef } from "react";
import type { View } from "react-native";
import { openDiagramClient } from "../convex";
import { useElementRef } from "../elementRef";
import { DiagramCanvas } from "./DiagramCanvas";
import { useSetFullscreen } from "./fullscreen";
import type { WorkflowDiagramProps } from "./interface";

export type { TappedElement, WorkflowDiagramProps } from "./interface";

/** On the website, the diagram drawn in the page itself, its organization's server signed in with the page's session. */
export function WorkflowDiagram(props: WorkflowDiagramProps) {
  const url = props.organization?.convexServer?.url;
  const organizationName = props.organization?.name;
  const connection = url !== undefined && organizationName !== undefined
    ? { key: `${organizationName} ${url}`, open: () => openDiagramClient({ organization: organizationName, url }) }
    : undefined;
  const setFullscreen = useSetFullscreen();
  /** Only tells the page which diagram is fullscreen. The browser fills the window with it. */
  const frame = useElementRef<ComponentRef<typeof View>>();
  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 16px" }}>
      <DiagramCanvas workflow={props.workflow} source={props.source} {...(props.compare === undefined ? {} : { compare: props.compare })}
        commentCounts={props.commentCounts} onElement={props.onElement}
        {...(props.panGroup === undefined ? {} : { panGroup: props.panGroup })}
        {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: props.onOpenSubWorkflow })}
        startFullscreen={props.startFullscreen} path={props.path} panel={props.panel}
        onFullscreenChange={async (open) => setFullscreen(open ? Option.some({ frame, address: props.address }) : Option.none())}
        dark={props.dark} connection={connection} />
    </div>
  );
}
