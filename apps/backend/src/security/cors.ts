// Navigateurs autorisés à appeler l'API (CORS). Les apps mobiles et la
// tablette n'envoient pas d'en-tête Origin : elles ne sont pas concernées.
// - CORS_ORIGINS : domaines des apps web en production, séparés par des
//   virgules (ex. "https://manager.checkin.be,https://console.checkin.be").
// - localhost / 127.0.0.1 (tout port) : autorisés par défaut, pour lancer
//   web-manager et la console en local contre l'API déployée ; à couper avec
//   CORS_ALLOW_LOCALHOST=false une fois les apps web hébergées.
// Les jetons sont envoyés en en-tête (pas de cookie) : CORS est ici une
// protection en plus, pas la seule.
const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (LOCALHOST.test(origin)) return process.env.CORS_ALLOW_LOCALHOST !== 'false';
  const allowed = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return allowed.includes(origin);
}

// Forme attendue par `cors` (Express) et par socket.io.
export function corsOrigin(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) {
  callback(null, isAllowedOrigin(origin));
}
