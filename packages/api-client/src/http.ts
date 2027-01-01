import { ApiError, kindOfStatus } from './errors';

export const DEFAULT_TIMEOUT_MS = 15_000;

// Corps d'une réponse en erreur : JSON Nest ({ message: string | string[] }),
// ou n'importe quoi d'autre (page HTML d'un proxy, rien du tout).
function serverMessageOf(text: string): string | null {
  try {
    const message = (JSON.parse(text) as { message?: unknown } | null)?.message;
    if (Array.isArray(message)) return message.join(' ; ');
    return typeof message === 'string' ? message : null;
  } catch {
    return text.slice(0, 300) || null;
  }
}

// Une requête JSON : rend le corps, ou lève TOUJOURS une ApiError.
export async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  { timeoutMs = DEFAULT_TIMEOUT_MS, onUnauthorized }: { timeoutMs?: number; onUnauthorized?: () => void } = {},
): Promise<T> {
  const label = `${init.method ?? 'GET'} ${url}`;
  const controller = new AbortController();
  // Couvre aussi la lecture du corps : un serveur peut répondre puis se taire.
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { ...init, signal: controller.signal });
    text = res.status === 204 ? '' : await res.text();
  } catch (err) {
    throw new ApiError('network', { detail: `${label} : ${controller.signal.aborted ? `sans réponse après ${timeoutMs} ms` : String(err)}` });
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) onUnauthorized?.();
  if (!res.ok) {
    const serverMessage = serverMessageOf(text);
    throw new ApiError(kindOfStatus(res.status), {
      status: res.status,
      serverMessage,
      detail: `${label} : ${res.status} ${serverMessage ?? ''}`.trim(),
    });
  }
  // 204 (ex : DELETE /shifts/:id) n'a pas de corps.
  if (res.status === 204) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // Réussite illisible (portail Wi-Fi, proxy) : ce n'est pas l'API qui a
    // répondu. Traité comme une coupure : la tablette garde le pointage.
    throw new ApiError('network', { detail: `${label} : réponse illisible` });
  }
}
