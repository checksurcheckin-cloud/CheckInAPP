import { ApiClient, ApiError, errorKind, isNetworkError, toUserMessage, type ApiErrorKind } from './index';
import { CRASH_MESSAGE, ERROR_CONTEXTS } from './messages';

const KINDS: ApiErrorKind[] = [
  'network', 'unauthorized', 'forbidden', 'notFound', 'conflict', 'validation', 'tooManyRequests', 'server', 'unknown',
];
// Aucun terme technique à l'écran.
const JARGON = /fetch|network request|undefined|null|\berror\b|\b[1-5]\d\d\b|token|jwt|prisma|https?:|www\.|\/\w+\/|localhost|qrsecret/i;

const mockFetch = (impl: () => Promise<Response>) => jest.spyOn(globalThis, 'fetch').mockImplementation(impl);
const respond = (body: string | null, status: number) => mockFetch(async () => new Response(body, { status }));
const client = (timeoutMs?: number) => new ApiClient({ baseUrl: 'http://localhost:3000', timeoutMs });
const failure = async (timeoutMs?: number): Promise<ApiError> => {
  const err = await client(timeoutMs).getSites().then(
    () => { throw new Error('aurait dû échouer'); },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
};

afterEach(() => jest.restoreAllMocks());

describe('toUserMessage', () => {
  it.each(ERROR_CONTEXTS)('%s : un texte propre pour chaque catégorie', (context) => {
    for (const kind of KINDS) {
      const err = new ApiError(kind, { status: 500, serverMessage: 'PrismaClientKnownRequestError: token null' });
      const { title, message, canRetry } = toUserMessage(err, context);
      expect(title).toBeTruthy();
      expect(message).toMatch(/[.!]$/);
      expect(`${title} ${message}`).not.toMatch(JARGON);
      expect(canRetry).toBe(['network', 'server', 'tooManyRequests'].includes(kind));
    }
  });

  it('écran planté : texte propre aussi', () => {
    expect(Object.values(CRASH_MESSAGE).join(' ')).not.toMatch(JARGON);
  });

  it.each([
    ['login', 'unauthorized', 'Email ou mot de passe incorrect.'],
    ['login', 'forbidden', "Ce compte n'a pas accès à cet espace. Contactez votre responsable."],
    ['login', 'tooManyRequests', 'Trop de tentatives. Réessayez dans quelques minutes.'],
    ['saveShift', 'unauthorized', 'Votre session a expiré. Reconnectez-vous.'],
    ['loadPlanning', 'network', 'Impossible de se connecter. Vérifiez votre connexion internet et réessayez.'],
    ['saveSettings', 'server', 'Un problème est survenu de notre côté. Réessayez dans quelques instants.'],
    ['generic', 'forbidden', "Vous n'avez pas les droits pour faire cette action."],
    ['generic', 'notFound', "Cet élément n'existe plus. Rafraîchissez la page."],
    ['generic', 'validation', 'Certaines informations sont incorrectes. Vérifiez le formulaire.'],
    ['generic', 'unknown', 'Une erreur est survenue. Réessayez. Si le problème continue, contactez le support.'],
    ['clockInQr', 'unauthorized', 'Ce QR code a expiré. Actualisez-le sur votre téléphone.'],
    ['clockInPin', 'unauthorized', 'Code PIN incorrect. Réessayez.'],
  ] as const)('%s + %s', (context, kind, expected) => {
    expect(toUserMessage(new ApiError(kind), context).message).toBe(expected);
  });

  it('conflit : dépend de ce que faisait l’utilisateur', () => {
    const conflict = new ApiError('conflict', { status: 409 });
    expect(toUserMessage(conflict, 'saveShift').message).toContain('Cet horaire entre en conflit avec un autre.');
    expect(toUserMessage(conflict, 'approveSwap').message).toContain('Cet échange a déjà été traité');
  });

  it('reconnaît une erreur brute, sans jamais montrer son texte', () => {
    expect(toUserMessage(new TypeError('Failed to fetch')).canRetry).toBe(true);
    expect(errorKind(new TypeError('Network request failed'))).toBe('network');
    for (const raw of [new TypeError("Cannot read properties of undefined (reading 'x')"), 'oups', null, undefined, { message: 'x' }]) {
      expect(toUserMessage(raw).message).toBe('Une erreur est survenue. Réessayez. Si le problème continue, contactez le support.');
    }
  });
});

describe('ApiClient : toute panne devient une ApiError', () => {
  it.each([
    [400, 'validation'], [401, 'unauthorized'], [403, 'forbidden'], [404, 'notFound'], [409, 'conflict'],
    [415, 'validation'], [422, 'validation'], [429, 'tooManyRequests'], [500, 'server'], [503, 'server'], [418, 'unknown'],
  ] as const)('%i → %s', async (status, kind) => {
    respond('{"message":"détail"}', status);
    expect(await failure()).toMatchObject({ kind, status, serverMessage: 'détail' });
  });

  it('serveur injoignable', async () => {
    mockFetch(async () => { throw new TypeError('Failed to fetch'); });
    const err = await failure();
    expect(err).toMatchObject({ kind: 'network', status: null, retryable: true });
    expect(isNetworkError(err)).toBe(true);
  });

  it('délai dépassé', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
    );
    expect(await failure(20)).toMatchObject({ kind: 'network', status: null });
  });

  it.each([['page HTML', '<html>Bad gateway</html>'], ['corps vide', ''], ['JSON null', 'null']])('erreur avec %s', async (_label, body) => {
    respond(body, 502);
    expect((await failure()).kind).toBe('server');
  });

  it.each([['page HTML', '<html>Portail Wi-Fi</html>'], ['corps vide', '']])('réussite illisible : %s', async (_label, body) => {
    respond(body, 200);
    expect(await failure()).toMatchObject({ kind: 'network', retryable: true });
  });

  it('un tableau de messages de validation ne s’affiche jamais tel quel', async () => {
    respond('{"message":["email must be an email","password should not be empty"],"error":"Bad Request"}', 400);
    const err = await failure();
    expect(err.serverMessage).toContain('email must be an email');
    expect(toUserMessage(err, 'inviteUser').message).toBe('Certaines informations sont incorrectes. Vérifiez le formulaire.');
  });

  it('401 prévient l’app, 204 ne renvoie rien', async () => {
    const onUnauthorized = jest.fn();
    respond('{}', 401);
    await new ApiClient({ baseUrl: '', onUnauthorized }).getSites().catch(() => {});
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    respond(null, 204);
    await expect(client().deleteShift('1')).resolves.toBeUndefined();
  });
});
