import { Alert } from 'react-native';
import { toUserMessage, type ErrorContext, type UserMessage } from '@horaires/api-client';

// Texte du dictionnaire (api-client, messages.ts), avec l'action à relancer.
export type Failure = UserMessage & { retry?: () => void };

// Détails techniques : console du développeur, jamais l'écran ni la production.
export function logError(err: unknown, where: unknown) {
  if (__DEV__) console.error('[erreur]', where, err);
}

export function failure(err: unknown, context: ErrorContext, retry?: () => unknown): Failure {
  logError(err, context);
  return { ...toUserMessage(err, context), retry: retry && (() => void retry()) };
}

export function alertFailure({ title, message, canRetry, retry }: Failure) {
  Alert.alert(title, message, canRetry && retry ? [{ text: 'Fermer', style: 'cancel' }, { text: 'Réessayer', onPress: retry }] : undefined);
}
