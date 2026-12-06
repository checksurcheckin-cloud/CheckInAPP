import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { useAuth } from '../services/AuthService';
import { BrandLogo } from '../components/BrandLogo';
import { useTheme, useThemedStyles, type Theme } from '../theme';

export function LoginScreen() {
  const { login } = useAuth();
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const disabled = isSubmitting || !email || !password;

  const handleSubmit = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible. Vérifiez votre email et votre mot de passe.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.logo}>
        <BrandLogo width={180} />
      </View>
      <Text style={styles.title}>Connexion</Text>

      <Text style={styles.label}>Email</Text>
      <TextInput
        style={[styles.input, focused === 'email' && styles.inputFocused]}
        placeholder="prenom.nom@entreprise.be"
        placeholderTextColor={c.textTertiary}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        value={email}
        onChangeText={setEmail}
        onFocus={() => setFocused('email')}
        onBlur={() => setFocused(null)}
      />
      <Text style={styles.label}>Mot de passe</Text>
      <TextInput
        style={[styles.input, focused === 'password' && styles.inputFocused]}
        placeholderTextColor={c.textTertiary}
        secureTextEntry
        autoComplete="password"
        value={password}
        onChangeText={setPassword}
        onFocus={() => setFocused('password')}
        onBlur={() => setFocused(null)}
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, disabled && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={disabled}
        accessibilityRole="button"
      >
        {isSubmitting ? <ActivityIndicator color={c.onPrimary} /> : <Text style={styles.buttonText}>Se connecter</Text>}
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, opacity }: Theme) =>
  StyleSheet.create({
    container: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.lg, backgroundColor: c.background },
    logo: { alignItems: 'center', marginBottom: spacing.xxl },
    title: { ...typography.title, color: c.text, marginBottom: spacing.xl },
    label: { ...typography.small, color: c.textSecondary, marginBottom: spacing.xs },
    input: {
      ...typography.body,
      height: sizes.input,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radius.sm,
      paddingHorizontal: spacing.md,
      marginBottom: spacing.lg,
      color: c.text,
      backgroundColor: c.background,
    },
    inputFocused: { borderWidth: 2, borderColor: c.primary, paddingHorizontal: spacing.md - 1 },
    error: { ...typography.small, color: c.danger.fg, marginBottom: spacing.lg },
    button: {
      height: sizes.button,
      borderRadius: radius.md,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spacing.sm,
    },
    buttonPressed: { backgroundColor: c.primaryPressed },
    buttonDisabled: { opacity: opacity.disabled },
    buttonText: { ...typography.bodyStrong, color: c.onPrimary },
  });
