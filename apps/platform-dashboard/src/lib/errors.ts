// Détails techniques : console du développeur, jamais l'écran ni la production.
export function logError(err: unknown, where: unknown) {
  if (import.meta.env.DEV) console.error('[erreur]', where, err);
}
