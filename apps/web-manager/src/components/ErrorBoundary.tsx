import React from 'react';
import { CRASH_MESSAGE } from '@horaires/api-client';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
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
      <div role="alert" style={styles.page}>
        <h1 style={styles.title}>{CRASH_MESSAGE.title}</h1>
        <p style={styles.text}>{CRASH_MESSAGE.web}</p>
        <button className="btn btn-gradient" style={styles.button} onClick={() => window.location.reload()}>
          Recharger la page
        </button>
      </div>
    );
  }
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '60vh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    textAlign: 'center',
  },
  title: { margin: 0, fontSize: typography.sizes.xl, fontWeight: 700, color: colors.textPrimary },
  text: { margin: 0, color: colors.textSecondary },
  button: {
    padding: `${spacing.sm}px ${spacing.lg}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
};
