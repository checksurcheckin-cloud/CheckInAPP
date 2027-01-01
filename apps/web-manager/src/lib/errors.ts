import { toUserMessage, type ErrorContext, type UserMessage } from '@horaires/api-client';

// Ce qu'un écran affiche : un texte du dictionnaire (api-client, messages.ts)
// ou une vérification de formulaire faite sur place (texte simple).
export type ErrorState = string | (UserMessage & { retry?: () => void }) | null;

// Détails techniques : console du développeur, jamais l'écran ni la production.
export function logError(err: unknown, where: unknown) {
  if (import.meta.env.DEV) console.error('[erreur]', where, err);
}

// `retry` : pour une action dont les données ne changent pas entre-temps. Un
// formulaire passe plutôt `onRetry` à ErrorNotice, pour renvoyer ses valeurs à jour.
export function failure(err: unknown, context: ErrorContext, retry?: () => unknown) {
  logError(err, context);
  return { ...toUserMessage(err, context), retry: retry && (() => void retry()) };
}
