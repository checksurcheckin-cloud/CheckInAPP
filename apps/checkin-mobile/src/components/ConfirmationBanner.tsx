import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useThemedStyles, type Theme } from '../theme';
import type { Failure } from '../lib/errors';

// Durée d'affichage d'un message de confirmation ou d'erreur avant qu'il ne
// disparaisse de lui-même.
const AUTO_HIDE_MS = 5000;

export type Banner = { kind: 'success'; message: string } | ({ kind: 'error' } & Failure);

type Props = { banner: Banner; onHide: () => void };

// Le parent garde la main sur le contenu ; la bannière lui demande seulement
// de la retirer au bout de 5 s. Un nouveau message relance le délai. Avec un
// bouton « Réessayer », elle reste jusqu'à l'action suivante.
export function ConfirmationBanner({ banner, onHide }: Props) {
  const styles = useThemedStyles(makeStyles);
  const retry = banner.kind === 'error' && banner.canRetry ? banner.retry : undefined;
  useEffect(() => {
    if (retry) return;
    const timer = setTimeout(onHide, AUTO_HIDE_MS);
    return () => clearTimeout(timer);
    // onHide est souvent une fonction recréée à chaque rendu : seul un
    // nouveau message doit relancer le délai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [banner]);

  return (
    <View style={[styles.container, banner.kind === 'success' ? styles.success : styles.error]} accessibilityRole="alert">
      {banner.kind === 'error' ? <Text style={styles.text}>{banner.title}</Text> : null}
      <Text style={banner.kind === 'error' ? styles.detail : styles.text}>{banner.message}</Text>
      {retry ? (
        <Pressable onPress={retry} style={styles.retry} accessibilityRole="button">
          <Text style={styles.retryText}>Réessayer</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes }: Theme) =>
  StyleSheet.create({
  container: { borderRadius: radius.md, padding: spacing.lg, marginBottom: spacing.lg},
  success: { backgroundColor: c.success.fg },
  error: { backgroundColor: c.danger.fg },
  text: { color: c.onPrimary, ...typography.bodyStrong,  textAlign: 'center' },
  detail: { color: c.onPrimary, ...typography.small, textAlign: 'center', marginTop: spacing.xs },
  retry: { minHeight: sizes.touchMin, justifyContent: 'center', alignItems: 'center' },
  retryText: { color: c.onPrimary, ...typography.bodyStrong, textDecorationLine: 'underline' },
});
