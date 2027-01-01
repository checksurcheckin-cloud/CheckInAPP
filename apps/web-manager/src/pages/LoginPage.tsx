import checkinLogo from '../assets/checkin-logo.svg';
import React, { useState } from 'react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { apiClient, useAuth } from '../services/AuthService';
import { ApiError, toUserMessage } from '@horaires/api-client';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice } from '../components/ErrorNotice';

// Fond « C géant » : le symbole du logo (mêmes tracés que checkin-mark.svg),
// agrandi et débordant à gauche ; la carte est à droite. Taille et position
// dans index.css (.login-*), carte recentrée sur petit écran.
function LoginBackdrop() {
  return (
    <svg
      className="login-backdrop"
      aria-hidden="true"
      viewBox="0 0 48 48"
      fill="none"
      strokeWidth={6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M37.4 12.75 A17.5 17.5 0 1 0 37.4 35.25" stroke={colors.primary} />
      <path d="M18.5 24 L23 28.5 L32 19" stroke="var(--color-brand-light)" />
    </svg>
  );
}

export function LoginPage() {
  const { login, sessionExpired } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Mot de passe oublié : on demande l'adresse, l'API envoie un lien par
  // email (ou renvoie l'invitation d'un compte jamais activé).
  const [mode, setMode] = useState<'login' | 'forgot' | 'sent'>('login');

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(failure(err, 'loginManager'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (mode !== 'login') {
    return (
      <div className="login-page" style={styles.container}>
        <LoginBackdrop />
        <form style={styles.card} onSubmit={handleForgot}>
          <img src={checkinLogo} alt="CheckIn" style={styles.logo} />
          <h1 style={styles.title}>Mot de passe oublié</h1>
          {mode === 'sent' ? (
            <p style={styles.subtitleBlock}>
              Si un compte existe pour <strong>{email.trim()}</strong>, un email vient de partir avec un lien pour choisir
              un nouveau mot de passe. Pensez à regarder dans les spams.
            </p>
          ) : (
            <>
              <p style={styles.subtitleBlock}>Indiquez votre email : vous recevrez un lien pour choisir un nouveau mot de passe.</p>
              <label style={styles.field}>
                <span style={styles.label}>Email</span>
                <input
                  style={styles.input}
                  type="email"
                  placeholder="prenom.nom@entreprise.be"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus
                />
              </label>
              <ErrorNotice error={error} submit />
              <button className="btn btn-gradient" style={styles.button} type="submit" disabled={isSubmitting || !email.trim()}>
                {isSubmitting ? 'Envoi…' : 'Recevoir le lien'}
              </button>
            </>
          )}
          <button type="button" className="btn" style={styles.linkButton} onClick={() => switchMode('login')}>
            Retour à la connexion
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="login-page" style={styles.container}>
      <LoginBackdrop />
      <form style={styles.card} onSubmit={handleSubmit}>
        <img src={checkinLogo} alt="CheckIn" style={styles.logo} />
        <h1 style={styles.title}>Espace manager</h1>
        <p style={styles.subtitle}>Connectez-vous pour gérer le planning</p>
        <label style={styles.field}>
          <span style={styles.label}>Email</span>
          <input
            style={styles.input}
            type="email"
            placeholder="prenom.nom@entreprise.be"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label style={styles.field}>
          <span style={styles.label}>Mot de passe</span>
          <input
            style={styles.input}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <ErrorNotice error={error ?? (sessionExpired ? toUserMessage(new ApiError('unauthorized'), 'sessionExpired') : null)} submit />
        <button
          className="btn btn-gradient"
          style={styles.button}
          type="submit"
          disabled={isSubmitting || !email || !password}
        >
          {isSubmitting ? 'Connexion…' : 'Se connecter'}
        </button>
        <button type="button" className="btn" style={styles.linkButton} onClick={() => switchMode('forgot')}>
          Mot de passe oublié ?
        </button>
      </form>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    position: 'relative',
    overflow: 'hidden',
    // Vert de la marque (charte : `brand`, élément graphique) — tout le texte
    // reste dans la carte blanche, jamais posé sur ce vert.
    background: colors.brand,
  },
  card: {
    position: 'relative',
    width: 360,
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    border: `1px solid ${colors.border}`,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.md,
  },
  logo: { width: 160, height: 'auto', marginBottom: spacing.sm },
  title: {
    fontSize: typography.sizes.xl,
    fontWeight: 700,
    color: colors.textPrimary,
    textAlign: 'center',
    margin: 0,
  },
  subtitle: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    margin: 0,
    marginTop: -spacing.sm,
    marginBottom: spacing.xs,
  },
  subtitleBlock: {
    fontSize: typography.sizes.md,
    lineHeight: 1.5,
    color: colors.textSecondary,
    textAlign: 'center',
    margin: 0,
  },
  linkButton: {
    background: 'none',
    border: 'none',
    color: colors.primary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
    padding: spacing.sm,
  },
  field: { width: '100%', display: 'flex', flexDirection: 'column', gap: spacing.xs },
  label: { fontSize: typography.sizes.md, fontWeight: 500, color: colors.textSecondary },
  // Champ de la charte : hauteur 48, rayon sm, focus = bordure primary (index.css).
  input: {
    width: '100%',
    height: 48,
    padding: `0 ${spacing.md - 4}px`,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.md,
  },
  // Bouton principal de la charte : hauteur 52, rayon md (12).
  button: {
    width: '100%',
    height: 52,
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    border: 'none',
    fontWeight: 600,
    fontSize: typography.sizes.md,
    cursor: 'pointer',
  },
};
