import React from 'react';
import { toUserMessage, type ErrorContext } from '@horaires/api-client';

// Erreur d'une requête, avec le texte du dictionnaire (api-client, messages.ts).
// Sans `onRetry`, « Réessayer » renvoie le formulaire qui l'entoure.
export function ErrorNotice({ error, context, onRetry }: { error: unknown; context: ErrorContext; onRetry?: () => unknown }) {
  if (!error) return null;
  const { title, message, canRetry } = toUserMessage(error, context);
  return (
    <div role="alert" className="error-notice">
      <div>
        <strong>{title}</strong>
        <span>{message}</span>
      </div>
      {canRetry ? (
        <button type={onRetry ? 'button' : 'submit'} className="btn" onClick={onRetry && (() => void onRetry())}>
          Réessayer
        </button>
      ) : null}
    </div>
  );
}
