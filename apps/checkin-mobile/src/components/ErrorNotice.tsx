import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { toUserMessage, type ErrorContext } from '@horaires/api-client';
import { useThemedStyles, type Theme } from '../theme';
import type { Failure } from '../lib/errors';
import { withPressedFeedback } from '../lib/pressedStyle';

// Erreur affichée dans l'écran (connexion, chargement raté).
export function ErrorNotice({ error }: { error: Failure | null }) {
  const styles = useThemedStyles(makeStyles);
  if (!error) return null;
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>{error.title}</Text>
      <Text style={styles.message}>{error.message}</Text>
      {error.canRetry && error.retry ? (
        <Pressable onPress={error.retry} style={withPressedFeedback(styles.button)} accessibilityRole="button">
          <Text style={styles.buttonText}>Réessayer</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type LoadQuery = { isError: boolean; error: unknown; data: unknown; refetch: () => unknown };

// Écran sans rien à afficher parce qu'un chargement a échoué ; null sinon (le
// cache reste affiché quand un rechargement rate).
export function loadError(context: ErrorContext, ...queries: LoadQuery[]) {
  const failed = queries.filter((q) => q.isError && q.data === undefined);
  if (failed.length === 0) return null;
  return <ErrorNotice error={{ ...toUserMessage(failed[0].error, context), retry: () => failed.forEach((q) => void q.refetch()) }} />;
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes }: Theme) =>
  StyleSheet.create({
    box: { backgroundColor: c.danger.bg, borderRadius: radius.md, padding: spacing.lg, marginVertical: spacing.md, gap: spacing.xs },
    title: { ...typography.bodyStrong, color: c.danger.fg },
    message: { ...typography.small, color: c.danger.fg },
    button: { minHeight: sizes.touchMin, justifyContent: 'center', alignSelf: 'flex-start' },
    buttonText: { ...typography.bodyStrong, color: c.danger.fg, textDecorationLine: 'underline' },
  });
