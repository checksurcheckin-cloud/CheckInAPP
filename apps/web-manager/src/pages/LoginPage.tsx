import React, { useState } from 'react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { useAuth } from '../services/AuthService';

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de connexion');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={styles.container}>
      <form style={styles.card} onSubmit={handleSubmit}>
        <img src="/checkin-logo.svg" alt="CheckIn" style={styles.logo} />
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
        {error ? <p style={styles.error}>{error}</p> : null}
        <button
          className="btn btn-gradient"
          style={styles.button}
          type="submit"
          disabled={isSubmitting || !email || !password}
        >
          {isSubmitting ? 'Connexion…' : 'Se connecter'}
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
    justifyContent: 'center',
    background: colors.background,
  },
  card: {
    width: 360,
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
  error: { color: colors.danger, fontSize: typography.sizes.sm, margin: 0, textAlign: 'center' },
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
