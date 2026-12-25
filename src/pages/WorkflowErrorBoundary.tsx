import { Component, type ErrorInfo, type ReactNode } from "react";
import { forgetUnreadAnswers } from "../convex";
import { reportWorkflowRenderError } from "../crashReports";
import { ActionButton, ErrorText } from "../theme/components";
import { Row } from "../theme/rows";

export class WorkflowErrorBoundary extends Component<{
  readonly children: ReactNode;
  readonly message?: string;
  readonly retryLabel?: string;
  readonly layoutFallback?: (retry: ReactNode) => ReactNode;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(cause: Error, { componentStack }: ErrorInfo) {
    reportWorkflowRenderError(cause, componentStack ?? "");
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { message = "Workflows couldn’t open.", retryLabel = "Retry" } = this.props;
    const retry = <Row>
      <ErrorText mt="0" text="left">{message}</ErrorText>
      <ActionButton emphasis="secondary" size="small" label={retryLabel} onPress={() => { forgetUnreadAnswers(); this.setState({ failed: false }); }}>Retry</ActionButton>
    </Row>;
    return this.props.layoutFallback === undefined ? retry : this.props.layoutFallback(retry);
  }
}
