// Jetons du web-manager : ceux de @horaires/ui-tokens (charte CheckIn,
// apps/checkin-mobile/docs/BRAND.md), avec une échelle de texte et des rayons
// plus denses pour un écran de bureau (grille planning, tableaux). Vite
// redirige « @horaires/ui-tokens » ici pour le web-manager seulement
// (vite.config.ts). Mêmes noms et mêmes formes que le paquet partagé.
export * from '../../../../packages/ui-tokens/src/index';
import * as shared from '../../../../packages/ui-tokens/src/index';

// Boutons, champs, badges : 8 ; cartes et panneaux : 12 ; modales : 16
// (rayons de la charte, un cran plus serré pour les petits boutons du web).
export const radius: typeof shared.radius = {
  sm: 8,
  md: 8,
  lg: 12,
  xl: 16,
  full: 9999,
};

// Texte courant à 14 (13 pour les tableaux denses), titres sur l'échelle de
// la charte (heading 18, title 24, display 32). Rien sous 12.
export const typography: typeof shared.typography = {
  ...shared.typography,
  sizes: {
    xs: 12,
    sm: 13,
    md: 14,
    lg: 18,
    xl: 24,
    '2xl': 32,
  },
};
