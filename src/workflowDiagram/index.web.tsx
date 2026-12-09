import { useState } from "react";
import { organizationServers } from "../server";
import { Dim, Row } from "../theme/rows";
import { DiagramCanvas } from "./DiagramCanvas";
import type { WorkflowDiagramProps } from "./interface";

export type { TappedElement, WorkflowDiagramProps } from "./interface";

/** On the website, the diagram drawn in the page itself, its organization's server signed in with the page's session. */
export function WorkflowDiagram(props: WorkflowDiagramProps) {
  const [problem, setProblem] = useState<string>();
  const url = props.organization?.convexServer?.url;
  const organizationName = props.organization?.name;
  const connection = url !== undefined && organizationName !== undefined
    ? { key: `${organizationName} ${url}`, open: () => organizationServers.browserClientFor({ organization: organizationName, url }) }
    : undefined;
  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 0" }}>
      {problem === undefined ? null : <Row><Dim>{`Couldn’t draw the diagram: ${problem}`}</Dim></Row>}
      <DiagramCanvas workflow={props.workflow} source={props.source} {...(props.compare === undefined ? {} : { compare: props.compare })}
        commentCounts={props.commentCounts} onElement={props.onElement}
        {...(props.panGroup === undefined ? {} : { panGroup: props.panGroup })}
        {...(props.onOpenSubWorkflow === undefined ? {} : { onOpenSubWorkflow: props.onOpenSubWorkflow })}
        dark={props.dark} connection={connection} onProblem={setProblem} />
    </div>
  );
}
