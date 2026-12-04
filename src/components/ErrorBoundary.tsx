import React from 'react';
import { Phone, RotateCcw, AlertTriangle } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[App ErrorBoundary]', error, info?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4FAF6] text-[#122B1E] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#D5EAD9] rounded-3xl p-8 text-center shadow-lg space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#EAF6EE] border border-[#BEE7CB] text-[#16A34A] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <h1 className="font-heading text-xl font-black text-[#0D2818] uppercase">
                MAX EXPERT 360 MOBILE
              </h1>
              <p className="text-sm text-[#3E6552] leading-relaxed">
                Une erreur temporaire est survenue lors de l’affichage de la page. Vous pouvez actualiser la page ou joindre Max directement par téléphone.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 py-3 px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Actualiser</span>
              </button>
              <a
                href="tel:+18736575102"
                className="flex-1 py-3 px-4 rounded-xl bg-[#F0FAF3] border border-[#BEE7CB] hover:border-[#16A34A] text-[#15803D] font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors"
              >
                <Phone className="w-4 h-4" />
                <span>873-657-5102</span>
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
