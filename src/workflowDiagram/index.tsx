import { Linking } from "react-native";
import { ActionButton } from "../theme/components";
import { Dim, Row } from "../theme/rows";
import type { WorkflowDiagramProps } from "./interface";

export type { TappedElement, WorkflowDiagramProps } from "./interface";

/**
 * In the app, the diagram opens on jive.sh in the phone's browser: drawing it takes a browser engine, which the app
 * would get only from new native code, and new native code would cut installed apps off from over-the-air updates.
 */
export function WorkflowDiagram({ address }: WorkflowDiagramProps) {
  return (
    <Row>
      <Dim>The diagram opens in your browser.</Dim>
      <ActionButton emphasis="secondary" size="small" role="link" onPress={() => void Linking.openURL(address)}>Open diagram</ActionButton>
    </Row>
  );
}
