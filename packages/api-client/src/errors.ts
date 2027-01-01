// Erreurs des appels à l'API, communes à toutes les apps.
//
// Une ApiError ne s'affiche JAMAIS telle quelle : le texte montré vient
// toujours de toUserMessage() (messages.ts). `message`, `status` et
// `serverMessage` sont réservés aux journaux de développement et à la logique.

export type ApiErrorKind =
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'notFound'
  | 'conflict'
  | 'validation'
  | 'tooManyRequests'
  | 'server'
  | 'unknown';

const RETRYABLE: ReadonlySet<ApiErrorKind> = new Set(['network', 'server', 'tooManyRequests']);

export function isRetryable(kind: ApiErrorKind): boolean {
  return RETRYABLE.has(kind);
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  // null : aucune réponse du serveur.
  readonly status: number | null;
  readonly serverMessage: string | null;
  readonly retryable: boolean;

  constructor(
    kind: ApiErrorKind,
    { status = null, serverMessage = null, detail }: { status?: number | null; serverMessage?: string | null; detail?: string } = {},
  ) {
    super(detail ?? `${kind}${status ? ` (${status})` : ''}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.serverMessage = serverMessage;
    this.retryable = isRetryable(kind);
  }
}

export function kindOfStatus(status: number): ApiErrorKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'notFound';
  if (status === 409) return 'conflict';
  // 413 / 415 : fichier trop lourd ou d'un format refusé.
  if (status === 400 || status === 422 || status === 413 || status === 415) return 'validation';
  if (status === 429) return 'tooManyRequests';
  if (status === 408) return 'network';
  if (status >= 500) return 'server';
  return 'unknown';
}

// Textes des moteurs (Chrome, Firefox, Safari, React Native) quand une requête
// n'obtient aucune réponse.
const NETWORK_FAILURE = /failed to fetch|network ?(request failed|error)|load failed|timed? ?out/i;

export function errorKind(err: unknown): ApiErrorKind {
  if (err instanceof ApiError) return err.kind;
  if (err instanceof Error && (err.name === 'AbortError' || NETWORK_FAILURE.test(err.message))) return 'network';
  return 'unknown';
}

// Coupure réseau : le serveur n'a pas répondu. À réessayer, contrairement à un
// refus.
export function isNetworkError(err: unknown): boolean {
  return errorKind(err) === 'network';
}
