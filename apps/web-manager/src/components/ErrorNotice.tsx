import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { toUserMessage, type ErrorContext } from '@horaires/api-client';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import type { ErrorState } from '../lib/errors';
import { Dialog } from './Dialog';

type NoticeProps = {
  error: ErrorState;
  onRetry?: () => unknown;
  // Dans un <form> : « Réessayer » le renvoie.
  submit?: boolean;
};

// Bandeau d'erreur commun à tous les écrans.
export function ErrorNotice({ error, onRetry, submit }: NoticeProps) {
  if (!error) return null;
  const { title, message, canRetry, retry } =
    typeof error === 'string' ? { title: null, message: error, canRetry: false, retry: undefined } : error;
  const again = retry ?? onRetry;
  return (
    <div role="alert" style={styles.box}>
      <AlertTriangle size={16} strokeWidth={2.25} style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {title ? <strong style={{ display: 'block' }}>{title}</strong> : null}
        {message}
      </div>
      {canRetry && (again || submit) ? (
        <button type={again ? 'button' : 'submit'} className="btn" style={styles.retry} onClick={again ? () => void again() : undefined}>
          Réessayer
        </button>
      ) : null}
    </div>
  );
}

// Même contenu en fenêtre, pour une action faite loin du haut de la page
// (planning, échanges).
export function ErrorDialog({ error, onClose }: { error: Exclude<ErrorState, string>; onClose: () => void }) {
  const retry = error?.canRetry ? error.retry : undefined;
  return (
    <Dialog
      open={error !== null}
      variant="warning"
      title={error?.title ?? ''}
      message={error?.message ?? ''}
      cancelLabel={retry ? 'Fermer' : 'Compris'}
      confirmLabel="Réessayer"
      onConfirm={
        retry
          ? () => {
              onClose();
              retry();
            }
          : undefined
      }
      onClose={onClose}
    />
  );
}

type LoadQuery = { isError: boolean; error: unknown; data: unknown; refetch: () => unknown };

// Page sans rien à afficher parce qu'un chargement a échoué ; null sinon (un
// rechargement raté garde les dernières données à l'écran).
export function loadError(context: ErrorContext, ...queries: LoadQuery[]) {
  const failed = queries.filter((q) => q.isError && q.data === undefined);
  if (failed.length === 0) return null;
  return <ErrorNotice error={toUserMessage(failed[0].error, context)} onRetry={() => failed.forEach((q) => void q.refetch())} />;
}

const styles: Record<string, React.CSSProperties> = {
  box: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: spacing.sm,
    margin: `${spacing.sm}px 0`,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    backgroundColor: colors.dangerTint,
    color: colors.danger,
    fontSize: typography.sizes.sm,
    lineHeight: 1.45,
    textAlign: 'left',
  },
  retry: {
    flexShrink: 0,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.danger}`,
    backgroundColor: 'transparent',
    color: colors.danger,
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    cursor: 'pointer',
  },
};
