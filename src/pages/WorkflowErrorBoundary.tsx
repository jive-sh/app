import { Option } from "effect";
import { Component, type ErrorInfo } from "react";
import { forgetUnreadAnswers } from "../convex";
import { reportWorkflowRenderError } from "../crashReports";
import { ErrorText, SmallButton } from "../theme/components";
import type { Content } from "../theme/content";
import { Row } from "../theme/rows";

interface Props {
  readonly children: Content;
  /** What is said in place of what couldn't be drawn. */
  readonly message: string;
  /** What Retry is called to a screen reader. */
  readonly retryLabel: string;
  /** Draws that message and Retry inside a page of its own, or as they are. */
  readonly layout: (retry: Content) => Content;
}
/** For the workflows as a whole. */
export const WORKFLOWS_PROBLEM = {
  message: "Workflows couldn’t open. An unexpected display error interrupted this page. Select Retry to reload it.",
  retryLabel: "Retry",
};
export const inPlace = (retry: Content): Content => retry;

export class WorkflowErrorBoundary extends Component<Props, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(cause: Error, info: ErrorInfo) {
    reportWorkflowRenderError(
      cause,
      Option.getOrElse(Option.fromNullishOr(info.componentStack), () => ""),
    );
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const { message, retryLabel, layout } = this.props;
    return layout(
      <Row>
        <ErrorText mt="0" text="left">
          {message}
        </ErrorText>
        <SmallButton
          emphasis="secondary"
          aria-label={retryLabel}
          onPress={() => {
            forgetUnreadAnswers();
            this.setState({ failed: false });
          }}
        >
          Retry
        </SmallButton>
      </Row>,
    );
  }
}
