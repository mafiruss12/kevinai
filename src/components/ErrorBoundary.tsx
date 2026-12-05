import React from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'Une erreur inattendue est survenue.';
    try {
      const parsed = JSON.parse(readable) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        readable = `Accès aux données refusé ou invalide (${parsed.operationType || 'op'} · ${parsed.path || 'racine'}).`;
      }
    } catch {
      // plain error message
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(error: Error) {
    console.error('[Kevin IA ErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-surface border border-line rounded-xl p-8 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wider text-err">Interruption détectée</p>
              <h1 className="font-display text-2xl font-medium tracking-tight">Kevin IA a protégé la session</h1>
              <p className="text-sm text-ink-muted leading-relaxed">{this.state.message}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-ink text-canvas text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <RotateCcw className="w-4 h-4" />
              Recharger l’espace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
