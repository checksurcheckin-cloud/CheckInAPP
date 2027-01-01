import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { CRASH_MESSAGE } from '@horaires/api-client';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { logError } from '../lib/errors';

// Un écran qui plante affiche ce message ; « Recharger » remonte toute l'app
// (appairage et pointages en attente sont sur la tablette, rien n'est perdu).
// Police du système : Manrope n'est peut-être pas chargée ici.
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(err: unknown) {
    logError(err, 'écran');
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <View style={styles.container} accessibilityRole="alert">
        <Text style={styles.title}>{CRASH_MESSAGE.title}</Text>
        <Text style={styles.text}>{CRASH_MESSAGE.app}</Text>
        <Pressable style={styles.button} onPress={() => this.setState({ crashed: false })} accessibilityRole="button">
          <Text style={styles.buttonText}>Recharger</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, backgroundColor: colors.background },
  title: { fontSize: typography.sizes['2xl'], fontWeight: '700', color: colors.textPrimary, textAlign: 'center' },
  text: { fontSize: typography.sizes.lg, color: colors.textSecondary, textAlign: 'center' },
  button: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: radius.md, backgroundColor: colors.primary },
  buttonText: { fontSize: typography.sizes.lg, fontWeight: '600', color: colors.onPrimary },
});
