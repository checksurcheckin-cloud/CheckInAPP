// Jetons du web-manager : ceux de @horaires/ui-tokens, aux valeurs de
// DESIGN.md (base monochrome façon Cal.com, rigueur Linear/Notion). Vite
// redirige « @horaires/ui-tokens » ici pour le web-manager seulement
// (vite.config.ts) : checkin-mobile et checkin-pos gardent les jetons
// partagés. Mêmes noms et mêmes formes que le paquet partagé, pour que les
// styles existants n'aient rien à changer.
export * from '../../../../packages/ui-tokens/src/index';
import * as shared from '../../../../packages/ui-tokens/src/index';

// `primary` = accent interactif (liens, focus, sélection, jour courant) ;
// l'action primaire noire est portée par .btn-gradient (index.css).
export const colors: typeof shared.colors = {
  primary: '#5E6AD2',
  primaryDark: '#4F5BC4',
  primaryTint: '#EEF0FB',
  accent: '#0D9488',
  accentTint: '#E6F6F4',
  success: '#16A34A',
  successTint: '#ECFDF3',
  warning: '#D97706',
  warningTint: '#FFF7E6',
  danger: '#DC2626',
  background: '#FBFBFA',
  surface: '#FFFFFF',
  textPrimary: '#111111',
  textSecondary: '#5F5F5B',
  border: '#E6E6E3',
};

// Pas de dégradé (DESIGN.md « À éviter ») : aplat noir de l'action primaire.
export const gradients: typeof shared.gradients = {
  brand: '#111111',
  brandHover: '#2A2A2A',
};

export const shadows: typeof shared.shadows = {
  sm: '0 1px 2px rgba(0, 0, 0, 0.04)',
  md: '0 4px 12px rgba(0, 0, 0, 0.08)',
  lg: '0 12px 32px rgba(0, 0, 0, 0.12)',
};

// Boutons, champs, badges : 6 ; cartes et panneaux : 10 ; modales : 12.
export const radius: typeof shared.radius = {
  sm: 6,
  md: 6,
  lg: 10,
  xl: 12,
  full: 9999,
};

// Échelle DESIGN.md : Display 28, H1 22, H2 17, Body 14, Small 13, Caption 12.
export const typography: typeof shared.typography = {
  ...shared.typography,
  fontFamilyDisplay: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  fontFamilyBody: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  sizes: {
    xs: 12,
    sm: 13,
    md: 14,
    lg: 17,
    xl: 22,
    '2xl': 28,
  },
};

// Couleurs des postes de DESIGN.md (fond pastel + texte saturé). Toujours 8
// entrées : les modèles de shift enregistrés gardent un index de 0 à 7.
export const shiftPalette: typeof shared.shiftPalette = [
  { bg: '#EEF0FB', text: '#5E6AD2' }, // salle
  { bg: '#FDEEEE', text: '#E5484D' }, // cuisine
  { bg: '#FFF4E5', text: '#D97706' }, // bar
  { bg: '#E6F6F4', text: '#0D9488' }, // caisse
  { bg: '#F3EEFE', text: '#7C3AED' }, // logistique
  { bg: '#F0F0EF', text: '#525252' }, // management
  { bg: '#E8F3F8', text: '#0E7490' },
  { bg: '#F6F1E7', text: '#8A6A1F' },
];
