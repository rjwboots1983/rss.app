import { Component, type ErrorInfo, type ReactNode } from "react";

interface ReaderErrorBoundaryProps {
  articleUrl: string;
  children: ReactNode;
}

interface ReaderErrorBoundaryState {
  hasError: boolean;
}

export class ReaderErrorBoundary extends Component<
  ReaderErrorBoundaryProps,
  ReaderErrorBoundaryState
> {
  override state: ReaderErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ReaderErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Failure is isolated to the article body; fallback UI guides the user safely.
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="article-body">
          <p className="muted-copy">
            Unable to render this article inline. You can open the original page safely in a new
            tab.
          </p>
          <p>
            <a
              className="btn-secondary btn-link"
              href={this.props.articleUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
            >
              Open original article
            </a>
          </p>
        </div>
      );
    }

    return this.props.children;
  }
}
