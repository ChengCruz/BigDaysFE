import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorState } from "./ErrorState";
import { reportError } from "../../utils/errorReporting";
import { trackEvent } from "../../utils/analytics";
import { scrubPagePath } from "../../utils/routeTemplates";

interface Props { children: ReactNode; }
interface State { hasError: boolean; }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  // A render crash is the one failure the user always sees (the "Something went
  // wrong" screen), so it goes to both places: the error tracker gets the stack
  // to fix it, analytics counts how often people hit it and on which page.
  // reportError also logs to the console in dev, so no separate console.error.
  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, { source: "error_boundary", extra: { componentStack: info.componentStack } });
    trackEvent("error_boundary_shown", { page_path: scrubPagePath(window.location.pathname) });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center h-screen">
          <ErrorState
            message="Something went wrong. Please refresh the page."
            onRetry={() => this.setState({ hasError: false })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
