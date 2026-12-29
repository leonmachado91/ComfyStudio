import { AlertTriangle, ExternalLink, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface ExtensionErrorBoundaryProps {
  appId: string;
  slot: string;
  comfyUrl?: string;
  children: ReactNode;
}

interface ExtensionErrorBoundaryState {
  error: Error | null;
}

export class ExtensionErrorBoundary extends Component<
  ExtensionErrorBoundaryProps,
  ExtensionErrorBoundaryState
> {
  state: ExtensionErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ExtensionErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ComfyStudio:${this.props.appId}/${this.props.slot}]`, error, info);
  }

  componentDidUpdate(prevProps: ExtensionErrorBoundaryProps): void {
    if (prevProps.appId !== this.props.appId && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isCompact = this.props.slot === "composer" || this.props.slot === "inspector";

    if (isCompact) {
      return (
        <div
          className="ext-fallback-compact"
          role="alert"
          title={this.state.error.message}
        >
          <AlertTriangle size={13} />
          <span>Falha em {this.props.slot}</span>
          <button
            type="button"
            className="icon-chip"
            aria-label="Recarregar painel"
            onClick={() => this.setState({ error: null })}
          >
            <RotateCcw size={12} />
          </button>
        </div>
      );
    }

    return (
      <div className="empty-stage ext-fallback" role="alert">
        <AlertTriangle size={24} color="#fb4934" />
        <h1>Falha ao renderizar extensão ({this.props.appId})</h1>
        <p>{this.state.error.message}</p>
        <div className="ext-fallback-actions">
          <button
            type="button"
            className="pill active"
            onClick={() => this.setState({ error: null })}
          >
            <RotateCcw size={13} />
            <span>Recarregar painel</span>
          </button>
          {this.props.comfyUrl && (
            <a
              href={this.props.comfyUrl}
              target="_blank"
              rel="noreferrer"
              className="pill"
            >
              <ExternalLink size={13} />
              <span>Abrir no ComfyUI</span>
            </a>
          )}
        </div>
      </div>
    );
  }
}
