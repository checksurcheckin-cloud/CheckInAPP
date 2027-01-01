import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { apiClient, useAuth } from '../services/AuthService';
import { ApiError, toUserMessage } from '@horaires/api-client';
import { BrandLogo } from '../components/BrandLogo';
import { ErrorNotice } from '../components/ErrorNotice';
import { failure, type Failure } from '../lib/errors';
import { useTheme, useThemedStyles, type Theme } from '../theme';

export function LoginScreen() {
  const { login, sessionExpired } = useAuth();
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [focused, setFocused] = useState<'email' | 'password' | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const disabled = isSubmitting || !email || !password;
  // Mot de passe oublié : l'API envoie un lien par email (ou renvoie
  // l'invitation d'un compte jamais activé) ; même réponse si l'adresse
  // n'existe pas.
  const [mode, setMode] = useState<'login' | 'forgot' | 'sent'>('login');

  const handleForgot = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await apiClient.requestPasswordReset(email.trim());
      setMode('sent');
    } catch (err) {
      setError(failure(err, 'passwordReset'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const switchMode = (next: 'login' | 'forgot') => {
    setError(null);
    setMode(next);
  };

  const emailInput = (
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
  );

  if (mode !== 'login') {
    const forgotDisabled = isSubmitting || !email.trim();
    return (
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.logo}>
          <BrandLogo width={180} />
        </View>
        <Text style={styles.title}>Mot de passe oublié</Text>
        {mode === 'sent' ? (
          <Text style={styles.intro}>
            Si un compte existe pour <Text style={styles.introStrong}>{email.trim()}</Text>, un email vient de partir avec
            un lien pour choisir votre mot de passe. Pensez à regarder dans les spams.
          </Text>
        ) : (
          <>
            <Text style={styles.intro}>Indiquez votre email : vous recevrez un lien pour choisir un nouveau mot de passe.</Text>
            <Text style={styles.label}>Email</Text>
            {emailInput}
            <ErrorNotice error={error && { ...error, retry: handleForgot }} />
            <Pressable
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, forgotDisabled && styles.buttonDisabled]}
              onPress={handleForgot}
              disabled={forgotDisabled}
              accessibilityRole="button"
            >
              {isSubmitting ? <ActivityIndicator color={c.onPrimary} /> : <Text style={styles.buttonText}>Recevoir le lien</Text>}
            </Pressable>
          </>
        )}
        <Pressable style={styles.linkButton} onPress={() => switchMode('login')} accessibilityRole="button">
          <Text style={styles.linkText}>Retour à la connexion</Text>
        </Pressable>
      </KeyboardAvoidingView>
    );
  }

  const handleSubmit = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(failure(err, 'login'));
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
      {emailInput}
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

      <ErrorNotice error={error ? { ...error, retry: handleSubmit } : (sessionExpired ? toUserMessage(new ApiError('unauthorized'), 'sessionExpired') : null)} />

      <Pressable
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed, disabled && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={disabled}
        accessibilityRole="button"
      >
        {isSubmitting ? <ActivityIndicator color={c.onPrimary} /> : <Text style={styles.buttonText}>Se connecter</Text>}
      </Pressable>
      <Pressable style={styles.linkButton} onPress={() => switchMode('forgot')} accessibilityRole="button">
        <Text style={styles.linkText}>Mot de passe oublié ?</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, opacity, fonts }: Theme) =>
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
    intro: { ...typography.body, color: c.textSecondary, marginBottom: spacing.xl },
    introStrong: { fontFamily: fonts.semibold, color: c.text },
    linkButton: { minHeight: sizes.touchMin, alignItems: 'center', justifyContent: 'center', marginTop: spacing.md },
    linkText: { ...typography.small, fontFamily: fonts.semibold, color: c.primary },
  });
