import checkinLogo from '../assets/checkin-logo.svg';
import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import { useAuth } from '../services/AuthService';
import { queryKeys } from '../lib/queries';
import { SiteForm } from '../components/SiteForm';

// Première connexion d'une entreprise qui n'a encore aucun magasin (ex. tout
// juste créée depuis la console plateforme) : tout le reste de l'app
// travaille magasin par magasin (planning, présence, tablettes…), donc rien
// n'est accessible avant le premier. L'admin le crée ici ; un manager attend
// que l'admin l'ait fait (seul l'admin gère les sites, décision #37).
export function FirstSiteSetupPage() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin';

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <img src={checkinLogo} alt="CheckIn" style={styles.logo} />
        {isAdmin ? (
          <>
            <h1 style={styles.title}>Créez votre premier magasin</h1>
            <p style={styles.text}>
              Bienvenue{user?.firstName ? `, ${user.firstName}` : ''} ! Le planning, le pointage et votre équipe
              s’organisent magasin par magasin. Vous pourrez en ajouter d’autres ensuite dans Sites.
            </p>
            <div style={styles.form}>
              <SiteForm
                site={null}
                isAdmin
                framed={false}
                submitLabel="Créer le magasin"
                // La liste rechargée contient le magasin : l'app s'ouvre.
                onSaved={() => queryClient.invalidateQueries({ queryKey: queryKeys.siteScope })}
              />
            </div>
          </>
        ) : (
          <>
            <h1 style={styles.title}>Aucun magasin pour l’instant</h1>
            <p style={styles.text}>
              L’admin de votre entreprise doit d’abord créer un magasin. Revenez ensuite : cette page s’ouvrira toute
              seule sur votre espace.
            </p>
          </>
        )}
        <button type="button" className="btn" style={styles.logoutButton} onClick={logout}>
          <LogOut size={14} strokeWidth={2.25} />
          Déconnexion
        </button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    background: colors.background,
  },
  card: {
    width: '100%',
    maxWidth: 560,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    border: `1px solid ${colors.border}`,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.md,
  },
  logo: { width: 140, height: 'auto', marginBottom: spacing.sm },
  title: { fontSize: typography.sizes.xl, fontWeight: 700, color: colors.textPrimary, textAlign: 'center', margin: 0 },
  text: { fontSize: typography.sizes.md, lineHeight: 1.5, color: colors.textSecondary, textAlign: 'center', margin: 0 },
  form: { alignSelf: 'stretch', marginTop: spacing.sm },
  logoutButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    border: 'none',
    background: 'none',
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
  },
};
