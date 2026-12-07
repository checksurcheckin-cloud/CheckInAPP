// Pointages qui comptent : ni écartés ni remplacés par une correction
// (décision #52). À mettre dans le `where` de TOUTE lecture de pointages qui
// sert un calcul (présence, prochain type, tableau de bord, prestations,
// historique) — le pointage corrigé reste en base, il ne compte plus.
export const ACTIVE_ENTRY = { correction: { is: null } } as const;
