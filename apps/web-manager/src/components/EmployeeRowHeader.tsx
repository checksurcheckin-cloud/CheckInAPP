import React from 'react';
import { colors, spacing, radius, typography } from '@horaires/ui-tokens';
import type { ComplianceViolation, User } from '@horaires/shared-types';
import { formatDurationLabel } from '../lib/date';
import { ComplianceBadge } from './ComplianceBadge';

type Props = {
  user: User;
  totalMinutes: number;
  // Alertes de conformité de l'employé sur la période (droit du travail).
  complianceIssues?: ComplianceViolation[];
  // Contrat non renseigné : contrôlé comme un temps plein majeur.
  missingContract?: boolean;
  // Employé d'un autre site venu en renfort (nom de son site).
  reinforcementFrom?: string;
};

// Première colonne de la grille planning, une ligne par employé : photo
// (initiales tant qu'il n'y a pas de vraie photo de profil dans le modèle
// User), nom, et total d'heures planifiées sur la période affichée.
export function EmployeeRowHeader({ user, totalMinutes, complianceIssues = [], missingContract = false, reinforcementFrom }: Props) {
  return (
    <div style={styles.row}>
      <span style={styles.avatar}>
        {user.firstName[0]}
        {user.lastName[0]}
      </span>
      <div style={styles.textCol}>
        <span style={styles.name}>
          {user.firstName} {user.lastName}
        </span>
        {reinforcementFrom ? (
          <span style={styles.reinforcement} title={`Rattaché(e) à ${reinforcementFrom}, avec un shift sur ce site`}>
            Renfort · {reinforcementFrom}
          </span>
        ) : null}
        <span style={styles.hours}>
          {formatDurationLabel(totalMinutes)}{' '}
          <ComplianceBadge violations={complianceIssues} showCount />
          {missingContract ? (
            <span style={styles.missingContract} title="Contrat non renseigné (page Équipe) : contrôlé comme un temps plein majeur">
              contrat ?
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRight: `1px solid ${colors.border}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    // Figée à gauche : seuls les jours défilent horizontalement.
    position: 'sticky',
    left: 0,
    zIndex: 2,
  },
  avatar: {
    width: 36,
    height: 36,
    minWidth: 36,
    borderRadius: radius.full,
    backgroundColor: colors.primaryTint,
    color: colors.primary,
    fontSize: typography.sizes.sm,
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  reinforcement: {
    fontSize: 11,
    fontWeight: 600,
    color: colors.neutral,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  name: {
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    color: colors.textPrimary,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  hours: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  missingContract: { fontSize: 10, fontWeight: 600, color: colors.warning },
};
