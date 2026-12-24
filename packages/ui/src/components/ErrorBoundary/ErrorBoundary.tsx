import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";

import styles from "./ErrorBoundary.module.css";

export interface ErrorBoundaryProps {
  children: ReactNode;
  // Rendered in place of the children once one of them has thrown. A render
  // prop rather than a plain node so a caller can name what broke ("the map
  // window") without this component knowing anything about the app.
  fallback?: (error: Error, reset: () => void) => ReactNode;
  // Bumping this remounts the boundary's subtree and clears a caught error —
  // pass the id of whatever is being displayed so navigating away from a
  // broken thing doesn't leave its error on screen.
  resetKey?: unknown;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

// A render error anywhere below this stops at this boundary instead of
// unmounting the whole React tree. Has to be a class: getDerivedStateFromError
// and componentDidCatch have no hook equivalent.
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.reset();
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
    // Logged unconditionally: the fallback below deliberately doesn't show a
    // stack, so without this the only record of what actually broke would be
    // gone.
    console.error("Unhandled render error:", error, info.componentStack);
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback(error, this.reset);
    }

    return (
      <div className={styles.fallback} role="alert">
        <p className={styles.title}>Something went wrong.</p>
        <p className={styles.detail}>{error.message}</p>
        <button type="button" className={styles.retry} onClick={this.reset}>
          Try again
        </button>
      </div>
    );
  }
}
