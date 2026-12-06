// Charte graphique CheckIn — source unique des valeurs de design.
// Règles d'usage : docs/BRAND.md
import { useMemo } from 'react';
import { useColorScheme, TextStyle, ViewStyle } from 'react-native';

const palette = {
  ink: '#0B1220',
  white: '#FFFFFF',
  green600: '#079455', // brand : logo, icônes (pas de texte blanc dessus)
  green700: '#067647', // primary : boutons, liens
  green800: '#05603A', // primary pressé
  green400: '#47CD89', // brand / primary en mode sombre
  green50: '#ECFDF3',
};

export const colors = {
  light: {
    background: palette.white,
    surface: '#F4F5F7',
    border: '#E4E7EC',
    text: palette.ink,
    textSecondary: '#475467',
    textTertiary: '#667085',
    primary: palette.green700,
    primaryPressed: palette.green800,
    onPrimary: palette.white,
    primarySoft: palette.green50,
    brand: palette.green600,
    success: { fg: '#067647', bg: '#ECFDF3' },
    warning: { fg: '#B54708', bg: '#FFFAEB' },
    danger: { fg: '#B42318', bg: '#FEF3F2' },
    neutral: { fg: '#475467', bg: '#F2F4F7' },
    // Ajouts à la charte (BRAND.md, règle 2) — signalés :
    // voile derrière une modale / bottom sheet,
    overlay: 'rgba(11, 18, 32, 0.45)',
    // texte secondaire et fond translucide posés sur `primary` (bandeaux),
    onPrimaryMuted: 'rgba(255, 255, 255, 0.85)',
    onPrimarySubtle: 'rgba(255, 255, 255, 0.2)',
    // couleur de l'ombre des éléments flottants,
    shadow: palette.ink,
    // fond du QR de pointage : blanc dans les deux modes (lisibilité scan).
    qrBackground: palette.white,
  },
  dark: {
    background: palette.ink,
    surface: '#151D2E',
    border: '#263044',
    text: '#F4F5F7',
    textSecondary: '#98A2B3',
    textTertiary: '#7D8798',
    primary: palette.green400,
    primaryPressed: '#32B573',
    onPrimary: palette.ink,
    primarySoft: '#0F2E22',
    brand: palette.green400,
    success: { fg: '#47CD89', bg: '#0F2E22' },
    warning: { fg: '#FDB022', bg: '#33240A' },
    danger: { fg: '#F97066', bg: '#3A1512' },
    neutral: { fg: '#98A2B3', bg: '#1F2838' },
    overlay: 'rgba(0, 0, 0, 0.6)',
    onPrimaryMuted: 'rgba(11, 18, 32, 0.8)',
    onPrimarySubtle: 'rgba(11, 18, 32, 0.15)',
    shadow: '#000000',
    qrBackground: palette.white,
  },
} as const;

// Ajout à la charte (signalé) : teintes pour distinguer des cartes de shift
// voisines (marché) — jamais pour un statut. Fond pâle + texte assorti, une
// version par mode.
export const shiftPalette = {
  light: [
    { bg: '#FFF3E6', fg: '#B45309' },
    { bg: '#EAF2FF', fg: '#1D4ED8' },
    { bg: '#FDF0F6', fg: '#BE185D' },
    { bg: '#F3EEFF', fg: '#6D28D9' },
    { bg: '#ECFDF3', fg: '#067647' },
    { bg: '#FFFAEB', fg: '#A16207' },
    { bg: '#E6FBFF', fg: '#0E7490' },
    { bg: '#EEF2FF', fg: '#4338CA' },
  ],
  dark: [
    { bg: '#3A2510', fg: '#FDBA74' },
    { bg: '#132447', fg: '#93C5FD' },
    { bg: '#3B1528', fg: '#F9A8D4' },
    { bg: '#26184A', fg: '#C4B5FD' },
    { bg: '#0F2E22', fg: '#47CD89' },
    { bg: '#33240A', fg: '#FCD34D' },
    { bg: '#0C2E36', fg: '#67E8F9' },
    { bg: '#1E2350', fg: '#A5B4FC' },
  ],
} as const;

export type ColorScheme = keyof typeof colors;
export type ThemeColors = (typeof colors)[ColorScheme];

// Noms exportés par @expo-google-fonts/manrope
export const fonts = {
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  extrabold: 'Manrope_800ExtraBold',
} as const;

export const typography = {
  display: { fontFamily: fonts.extrabold, fontSize: 32, lineHeight: 40, letterSpacing: -0.8 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 32, letterSpacing: -0.4 },
  heading: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.medium, fontSize: 16, lineHeight: 24 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 24 },
  small: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16 },
} satisfies Record<string, TextStyle>;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;

export const radius = { sm: 8, md: 12, lg: 16, full: 999 } as const;

// tabBarClearance : place à laisser sous le contenu d'un écran à onglets pour
// qu'il ne passe pas sous la barre flottante (FloatingTabBar : 22 du bas +
// 66 de haut) — ajout signalé.
export const sizes = { touchMin: 44, input: 48, button: 52, tabBarClearance: 104 } as const;

// Ajout à la charte (signalé) : états (BRAND.md § Composants de base).
export const opacity = { pressed: 0.8, disabled: 0.4 } as const;

// BRAND.md § Badge statut : rayon full, padding 4 × 10 (10 hors de l'échelle
// d'espacement, d'où ce token dédié).
export const badge = { paddingVertical: 4, paddingHorizontal: 10 } as const;

// Ajout à la charte (signalé) : la seule ombre permise — bouton flottant et
// bottom sheet (BRAND.md § Ombres). Le reste : `surface` + `border`.
export function floatingShadow(color: string): ViewStyle {
  return { shadowColor: color, shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.16, shadowRadius: 16, elevation: 6 };
}

export function useTheme() {
  const scheme: ColorScheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return useMemo(
    () => ({
      scheme,
      colors: colors[scheme],
      shiftPalette: shiftPalette[scheme],
      typography,
      spacing,
      radius,
      sizes,
      fonts,
      opacity,
      badge,
      floatingShadow: floatingShadow(colors[scheme].shadow),
    }),
    [scheme],
  );
}

export type Theme = ReturnType<typeof useTheme>;

// Styles d'un composant dérivés du thème, recalculés seulement quand le mode
// clair/sombre change : `const styles = useThemedStyles(makeStyles)`.
export function useThemedStyles<T>(factory: (theme: Theme) => T): T {
  const theme = useTheme();
  return useMemo(() => factory(theme), [theme, factory]);
}
