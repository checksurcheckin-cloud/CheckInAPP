import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { WifiOff, X } from 'lucide-react-native';
import { useTheme, useThemedStyles, type Theme } from '../theme';

type Props = { onClose: () => void };

// Le pointage par PIN/badge est toujours géré par le terminal du site
// (SiteDevice, authentifié en tant qu'appareil — voir CLAUDE.md), jamais
// par le téléphone : ce panneau est donc informatif, pas un vrai clavier
// PIN fonctionnel — il n'y a rien à envoyer depuis un téléphone qui n'a
// pas de réseau.
export function PinFallbackNotice({ onClose }: Props) {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.banner}>
      <View style={styles.iconWrap}>
        <WifiOff size={18} strokeWidth={2} color={c.text} />
      </View>
      <View style={styles.textWrap}>
        <Text style={styles.title}>Connexion indisponible</Text>
        <Text style={styles.text}>
          Identifiez-vous directement sur la tablette du site avec votre badge ou votre code PIN.
        </Text>
      </View>
      <Pressable onPress={onClose} hitSlop={13} accessibilityRole="button" accessibilityLabel="Fermer">
        <X size={18} strokeWidth={2} color={c.textSecondary} />
      </Pressable>
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts }: Theme) =>
  StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: c.warning.bg,
    borderRadius: radius.md,
    padding: spacing.lg,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: c.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  title: { ...typography.small, fontFamily: fonts.bold,  color: c.text, marginBottom: spacing.xs},
  text: { ...typography.small, color: c.textSecondary },
});
