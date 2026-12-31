import { Option, pipe } from "effect";
import { useRef, type ComponentRef } from "react";
import type { View } from "react-native";
import type { ActivityView } from "@jive-sh/workflow-platform/dashboard/index.ts";
import { openDiagramClient } from "../convex";
import { useElementRef } from "../elementRef";
import { DiagramCanvas } from "./DiagramCanvas";
import { useSetFullscreen } from "./fullscreen";
import type { WorkflowDiagramProps } from "./interface";
import { documentVisibility } from "./visibility";

export type { DiagramPanel, TappedElement, WorkflowComparison, WorkflowDiagramProps, WorkflowGraphs } from "./interface";

/** On the website, the diagram drawn in the page itself, its organization's server signed in with the page's session. */
export function WorkflowDiagram({ maybeOrganization, address, ...drawn }: WorkflowDiagramProps) {
  const maybeConnection = pipe(
    maybeOrganization,
    Option.flatMap((organization) =>
      Option.map(Option.fromUndefinedOr(organization.convexServer), ({ url }) => ({
        key: `${organization.name} ${url}`,
        open: () => openDiagramClient({ organization: organization.name, url }),
      })),
    ),
  );
  const setFullscreen = useSetFullscreen();
  /** Only tells the page which diagram is fullscreen. The browser fills the window with it. */
  const frame = useElementRef<ComponentRef<typeof View>>();
  const view = useRef(Option.none<ActivityView>());
  return (
    <div className="jive-workflow-diagram" style={{ display: "flex", flexDirection: "column", gap: 12, padding: "8px 16px" }}>
      <DiagramCanvas
        {...drawn}
        maybeConnection={maybeConnection}
        view={view}
        maybeGetVisibleRange={Option.none()}
        visibility={documentVisibility}
        onFullscreenChange={async (open) => setFullscreen(open ? Option.some({ frame, address }) : Option.none())}
      />
    </div>
  );
}
