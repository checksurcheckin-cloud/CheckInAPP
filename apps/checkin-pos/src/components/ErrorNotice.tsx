import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { colors, spacing, radius, typography, fonts } from '@horaires/ui-tokens';
import type { Failure } from '../lib/errors';
import { withPressedFeedback } from '../lib/pressedStyle';

// Erreur qui attend une action (PIN à retaper, tablette à relier) : gros
// texte, lisible debout devant la tablette. Les échecs de scan passent par
// ConfirmationOverlay, qui disparaît tout seul.
export function ErrorNotice({ error }: { error: Failure | null }) {
  if (!error) return null;
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>{error.title}</Text>
      <Text style={styles.message}>{error.message}</Text>
      {error.canRetry && error.retry ? (
        <Pressable style={withPressedFeedback(styles.button)} onPress={error.retry} accessibilityRole="button">
          <Text style={styles.buttonText}>Réessayer</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.dangerTint, borderRadius: radius.md, padding: spacing.lg, gap: spacing.xs, marginTop: spacing.md },
  title: { fontSize: typography.sizes.xl, fontFamily: fonts.bold, color: colors.danger },
  message: { fontSize: typography.sizes.lg, fontFamily: fonts.semibold, color: colors.danger },
  button: {
    alignSelf: 'flex-start',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.danger,
  },
  buttonText: { color: colors.onPrimary, fontFamily: fonts.semibold, fontSize: typography.sizes.lg },
});
