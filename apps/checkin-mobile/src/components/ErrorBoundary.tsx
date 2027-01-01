import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { CRASH_MESSAGE } from '@horaires/api-client';
import { useThemedStyles, type Theme } from '../theme';
import { logError } from '../lib/errors';

// Un écran qui plante affiche ce message ; « Recharger » remonte toute l'app.
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(err: unknown) {
    logError(err, 'écran');
  }

  render() {
    return this.state.crashed ? <Crashed onReload={() => this.setState({ crashed: false })} /> : this.props.children;
  }
}

function Crashed({ onReload }: { onReload: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.container} accessibilityRole="alert">
      <Text style={styles.title}>{CRASH_MESSAGE.title}</Text>
      <Text style={styles.text}>{CRASH_MESSAGE.app}</Text>
      <Pressable style={styles.button} onPress={onReload} accessibilityRole="button">
        <Text style={styles.buttonText}>Recharger</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes }: Theme) =>
  StyleSheet.create({
    container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, backgroundColor: c.background },
    title: { ...typography.heading, color: c.text, textAlign: 'center' },
    text: { ...typography.body, color: c.textSecondary, textAlign: 'center' },
    button: { minHeight: sizes.touchMin, justifyContent: 'center', paddingHorizontal: spacing.xl, borderRadius: radius.md, backgroundColor: c.primary },
    buttonText: { ...typography.bodyStrong, color: c.onPrimary },
  });
