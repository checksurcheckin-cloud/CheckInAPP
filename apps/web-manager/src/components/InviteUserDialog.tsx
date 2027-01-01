import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { colors, spacing, typography } from '@horaires/ui-tokens';
import type { Site, UserRole } from '@horaires/shared-types';
import {
  ContractFields,
  contractPayloadOf,
  dialogStyles,
  EMPTY_CONTRACT_FORM,
  type ContractForm,
  type ContractPayload,
} from './ContractDialog';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice } from './ErrorNotice';

export type InvitePayload = {
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  siteId?: string;
} & Partial<{
  contractType: NonNullable<ContractPayload['contractType']>;
  weeklyContractHours: number;
  birthDate: string;
  payrollStatus: NonNullable<ContractPayload['payrollStatus']>;
  externalPayrollId: string;
}>;

type Props = {
  open: boolean;
  // Magasins proposés (ceux du manager s'il est limité, décision #36).
  sites: Site[];
  // Manager limité : employé seulement, rattaché à un de ses magasins.
  scoped: boolean;
  defaultSiteId: string;
  onClose: () => void;
  // Lève une erreur pour l'afficher dans la fenêtre (ex. email déjà utilisé).
  onInvite: (payload: InvitePayload) => Promise<void>;
};

// « Ajouter un employé » : l'invitation (identité, rôle, magasin) et son
// contrat (conformité du planning, export de paie) en une seule fois — le
// compte n'est jamais créé à moitié.
export function InviteUserDialog({ open, sites, scoped, defaultSiteId, onClose, onInvite }: Props) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('employee');
  const [siteId, setSiteId] = useState('');
  const [contract, setContract] = useState<ContractForm>(EMPTY_CONTRACT_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<ErrorState>(null);

  // Formulaire vierge à chaque ouverture.
  useEffect(() => {
    if (!open) return;
    setFirstName('');
    setLastName('');
    setEmail('');
    setRole('employee');
    setSiteId(defaultSiteId);
    setContract(EMPTY_CONTRACT_FORM);
    setError(null);
  }, [open, defaultSiteId]);

  if (!open) return null;

  const canSubmit = firstName.trim() !== '' && lastName.trim() !== '' && email.trim() !== '' && (!scoped || siteId !== '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    const checked = contractPayloadOf(contract);
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    const c = checked.payload;
    setIsSaving(true);
    try {
      await onInvite({
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        role,
        siteId: siteId || undefined,
        ...(c.contractType ? { contractType: c.contractType } : {}),
        ...(c.weeklyContractHours != null ? { weeklyContractHours: c.weeklyContractHours } : {}),
        ...(c.birthDate ? { birthDate: c.birthDate } : {}),
        ...(c.payrollStatus ? { payrollStatus: c.payrollStatus } : {}),
        ...(c.externalPayrollId ? { externalPayrollId: c.externalPayrollId } : {}),
      });
      onClose();
    } catch (err) {
      setError(failure(err, 'inviteUser'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <form style={{ ...s.box, width: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div>
          <h2 style={s.title}>Ajouter un employé</h2>
          <p style={s.subtitle}>
            Il recevra une invitation pour choisir son mot de passe. Son PIN pour la tablette est créé tout de suite.
          </p>
        </div>

        <h3 style={styles.section}>Identité</h3>
        <div style={styles.row}>
          <label style={{ ...s.field, flex: 1 }}>
            <span style={s.label}>Prénom</span>
            <input style={s.input} value={firstName} autoFocus onChange={(e) => setFirstName(e.target.value)} />
          </label>
          <label style={{ ...s.field, flex: 1 }}>
            <span style={s.label}>Nom</span>
            <input style={s.input} value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </label>
        </div>
        <label style={s.field}>
          <span style={s.label}>Email</span>
          <input style={s.input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <span style={s.hint}>L'invitation part à cette adresse ; c'est aussi son identifiant de connexion.</span>
        </label>

        <h3 style={styles.section}>Rôle et magasin</h3>
        <div style={styles.row}>
          {scoped ? null : (
            <label style={{ ...s.field, flex: 1 }}>
              <span style={s.label}>Rôle</span>
              <select style={s.input} value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                <option value="employee">Employé</option>
                <option value="manager">Manager</option>
              </select>
            </label>
          )}
          <label style={{ ...s.field, flex: 1 }}>
            <span style={s.label}>Magasin</span>
            <select style={s.input} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {scoped ? null : <option value="">Aucun magasin</option>}
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <h3 style={styles.section}>
          Contrat <span style={styles.optional}>— facultatif, modifiable ensuite</span>
        </h3>
        <p style={{ ...s.hint, margin: 0 }}>
          Sert à vérifier le planning avec le droit du travail et à préparer l'export de paie. Non renseigné, il est
          contrôlé comme un temps plein majeur.
        </p>
        <ContractFields value={contract} onChange={setContract} />

        <ErrorNotice error={error} submit />

        <div style={s.actions}>
          <button type="button" className="btn" style={s.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button
            type="submit"
            className="btn"
            style={{ ...s.primaryButton, display: 'inline-flex', alignItems: 'center', gap: spacing.xs }}
            disabled={isSaving || !canSubmit}
          >
            <UserPlus size={16} strokeWidth={2.25} />
            {isSaving ? 'Envoi…' : "Ajouter et inviter"}
          </button>
        </div>
      </form>
    </div>
  );
}

const s = dialogStyles;

const styles: Record<string, React.CSSProperties> = {
  section: {
    margin: `${spacing.sm}px 0 0`,
    paddingTop: spacing.sm,
    borderTop: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
    fontWeight: 700,
    color: colors.textPrimary,
  },
  optional: { fontWeight: 500, color: colors.textSecondary },
  row: { display: 'flex', gap: spacing.md },
};
