// Design tokens partagés (web-manager, checkin-pos, platform-dashboard) aux
// valeurs de la charte CheckIn — source : apps/checkin-mobile/docs/BRAND.md
// (l'app mobile a son propre thème, src/theme.ts, avec mode sombre).
//
// Correspondance avec la charte, côté web et tablette :
// - `background` = fond de page (charte `surface`, gris très clair) ;
// - `surface` = cartes, panneaux, champs (charte `background`, blanc) + `border`
//   — la variante « background + border » de la carte de la charte.
// Les noms historiques (`primaryTint`, `accent`…) sont gardés pour ne rien
// casser ; les ajouts à la charte sont signalés.
export const colors = {
  primary: '#067647', // boutons, liens, état actif
  primaryDark: '#05603A', // primary pressé / survolé
  primaryTint: '#ECFDF3', // charte `primarySoft` : fond de sélection, badge
  onPrimary: '#FFFFFF',
  brand: '#079455', // logo, icônes décoratives — jamais pour du texte
  // Ancien accent secondaire (teal) : ramené sur la marque, la charte n'a
  // qu'une couleur.
  accent: '#079455',
  accentTint: '#ECFDF3',
  // Statuts (toujours avec un texte ou une icône) : `x` = texte, `xTint` = fond.
  success: '#067647',
  successTint: '#ECFDF3',
  warning: '#B54708',
  warningTint: '#FFFAEB',
  danger: '#B42318',
  dangerTint: '#FEF3F2',
  neutral: '#475467',
  neutralTint: '#F2F4F7',
  background: '#F4F5F7',
  surface: '#FFFFFF',
  textPrimary: '#0B1220',
  textSecondary: '#475467',
  textMuted: '#667085', // charte `textTertiary`
  border: '#E4E7EC',
  // Ajouts à la charte (signalés) : bordure appuyée (survol d'une carte),
  // fond de survol, voile derrière une modale.
  borderStrong: '#D0D5DD',
  hover: '#F2F4F7',
  overlay: 'rgba(11, 18, 32, 0.45)',
};

// Ajout à la charte (signalé) : teintes pour distinguer des cartes de shift
// voisines (planning, marché) — jamais pour un statut. Mêmes valeurs que
// `shiftPalette.light` de checkin-mobile. Toujours 8 entrées : les modèles de
// shift enregistrés gardent un index de 0 à 7.
export const shiftPalette = [
  { bg: '#FFF3E6', text: '#B45309' }, // orange
  { bg: '#EAF2FF', text: '#1D4ED8' }, // bleu
  { bg: '#FDF0F6', text: '#BE185D' }, // rose
  { bg: '#F3EEFF', text: '#6D28D9' }, // violet
  { bg: '#ECFDF3', text: '#067647' }, // vert
  { bg: '#FFFAEB', text: '#A16207' }, // ambre
  { bg: '#E6FBFF', text: '#0E7490' }, // cyan
  { bg: '#EEF2FF', text: '#4338CA' }, // indigo
];

// Pas de dégradé dans la charte : aplats. Noms gardés pour les composants
// existants.
export const gradients = {
  brand: colors.primary,
  brandHover: colors.primaryDark,
};

// Ombres « à éviter » (charte) : aucune sur les cartes. Seuls les éléments
// flottants (menu déroulant, modale) en gardent une.
export const shadows = {
  sm: 'none',
  md: '0 4px 12px rgba(11, 18, 32, 0.08)',
  lg: '0 8px 16px rgba(11, 18, 32, 0.16)',
};

// Équivalent React Native (checkin-pos) : pas d'ombre sauf `lg` (élément
// flottant, bottom sheet).
const noNativeShadow = {
  shadowColor: '#0B1220',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0,
  shadowRadius: 0,
  elevation: 0,
};
export const nativeShadow = {
  sm: noNativeShadow,
  md: noNativeShadow,
  lg: {
    shadowColor: '#0B1220',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 6,
  },
};

// Base 4 (charte : xs 4 · sm 8 · md 12 · lg 16 · xl 24 · xxl 32). Les noms
// historiques gardent leurs valeurs, toutes sur l'échelle de la charte.
export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
};

// Charte : sm 8 (inputs, petits boutons) · md 12 (boutons, cartes) · lg 16
// (modales, bottom sheets) · full (badges, avatars).
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 16,
  full: 9999,
};

// Manrope partout. React Native : noms de @expo-google-fonts/manrope (à
// charger avec useFonts) ; web : Google Fonts (index.html).
export const fonts = {
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
};

export const typography = {
  fontFamily: fonts.medium,
  fontFamilyDisplay: "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
  fontFamilyBody: "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
  // Échelle de la charte : caption 12, small 14, body 16, heading 18, title
  // 24, display 32.
  sizes: {
    xs: 12,
    sm: 14,
    md: 16,
    lg: 18,
    xl: 24,
    '2xl': 32,
  },
};
