import React from 'react';
import { CRASH_MESSAGE } from '@horaires/api-client';
import { logError } from '../lib/errors';

// Un écran qui plante affiche ce message au lieu d'une page blanche.
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(err: unknown) {
    logError(err, 'écran');
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="login" role="alert">
        <div className="login-card">
          <h1>{CRASH_MESSAGE.title}</h1>
          <p className="muted">{CRASH_MESSAGE.web}</p>
          <button className="btn btn-primary btn-block" onClick={() => window.location.reload()}>
            Recharger la page
          </button>
        </div>
      </div>
    );
  }
}
