import React, { useEffect, useState } from 'react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { ContractType, PayrollStatus, User } from '@horaires/shared-types';

export const CONTRACT_LABELS: Record<ContractType, string> = {
  full_time: 'Temps plein',
  part_time: 'Temps partiel',
  student: 'Étudiant',
  flexi_job: 'Flexi-job',
};

export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  blue_collar: 'Ouvrier',
  white_collar: 'Employé',
};

export type ContractPayload = {
  contractType: ContractType | null;
  weeklyContractHours: number | null;
  birthDate: string | null;
  // Absents d'un import CSV qui ne les contient pas : non modifiés.
  payrollStatus?: PayrollStatus | null;
  externalPayrollId?: string | null;
};

// Libellé court pour la colonne Contrat de la page Équipe.
export function contractLabel(user: User): string | null {
  if (!user.contractType) return null;
  const hours = user.contractType === 'part_time' && user.weeklyContractHours ? ` · ${user.weeklyContractHours} h` : '';
  return `${CONTRACT_LABELS[user.contractType]}${hours}`;
}

// Champs du contrat tels que saisis (texte), partagés par la fiche Contrat et
// la fenêtre « Ajouter un employé » (InviteUserDialog).
export type ContractForm = {
  contractType: ContractType | '';
  hours: string;
  birthDate: string;
  payrollStatus: PayrollStatus | '';
  externalPayrollId: string;
};

export const EMPTY_CONTRACT_FORM: ContractForm = {
  contractType: '',
  hours: '',
  birthDate: '',
  payrollStatus: '',
  externalPayrollId: '',
};

export function contractFormOf(user: User): ContractForm {
  return {
    contractType: user.contractType ?? '',
    hours: user.weeklyContractHours != null ? String(user.weeklyContractHours) : '',
    birthDate: user.birthDate ? user.birthDate.slice(0, 10) : '',
    payrollStatus: user.payrollStatus ?? '',
    externalPayrollId: user.externalPayrollId ?? '',
  };
}

// Contrôle et conversion ; les heures ne valent que pour un temps partiel.
export function contractPayloadOf(form: ContractForm): { payload: ContractPayload } | { error: string } {
  const parsedHours = form.hours.trim() === '' ? null : Number(form.hours.replace(',', '.'));
  if (form.contractType === 'part_time' && parsedHours !== null && (Number.isNaN(parsedHours) || parsedHours < 1 || parsedHours > 50)) {
    return { error: 'Heures par semaine : entre 1 et 50.' };
  }
  return {
    payload: {
      contractType: form.contractType || null,
      weeklyContractHours: form.contractType === 'part_time' ? parsedHours : null,
      birthDate: form.birthDate || null,
      payrollStatus: form.payrollStatus || null,
      externalPayrollId: form.externalPayrollId.trim() || null,
    },
  };
}

export function ContractFields({ value, onChange }: { value: ContractForm; onChange: (next: ContractForm) => void }) {
  const set = (patch: Partial<ContractForm>) => onChange({ ...value, ...patch });
  return (
    <>
      <div style={{ display: 'flex', gap: 12 }}>
        <label style={{ ...styles.field, flex: 1 }}>
          <span style={styles.label}>Type de contrat</span>
          <select
            style={styles.input}
            value={value.contractType}
            onChange={(e) => set({ contractType: e.target.value as ContractType | '' })}
          >
            <option value="">Non renseigné</option>
            {(Object.keys(CONTRACT_LABELS) as ContractType[]).map((type) => (
              <option key={type} value={type}>
                {CONTRACT_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
        {value.contractType === 'part_time' ? (
          <label style={{ ...styles.field, flex: 1 }}>
            <span style={styles.label}>Heures / semaine</span>
            <input
              style={styles.input}
              inputMode="decimal"
              placeholder="ex. 20"
              value={value.hours}
              onChange={(e) => set({ hours: e.target.value })}
            />
          </label>
        ) : null}
      </div>

      <label style={styles.field}>
        <span style={styles.label}>Date de naissance</span>
        <input style={styles.input} type="date" value={value.birthDate} onChange={(e) => set({ birthDate: e.target.value })} />
        <span style={styles.hint}>Pour les règles des moins de 18 ans (nuit, dimanche, durées, repos).</span>
      </label>

      <div style={{ display: 'flex', gap: 12 }}>
        <label style={{ ...styles.field, flex: 1 }}>
          <span style={styles.label}>Statut (paie)</span>
          <select
            style={styles.input}
            value={value.payrollStatus}
            onChange={(e) => set({ payrollStatus: e.target.value as PayrollStatus | '' })}
          >
            <option value="">Non renseigné</option>
            {(Object.keys(PAYROLL_STATUS_LABELS) as PayrollStatus[]).map((s) => (
              <option key={s} value={s}>
                {PAYROLL_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label style={{ ...styles.field, flex: 1 }}>
          <span style={styles.label}>Matricule secrétariat social</span>
          <input
            style={styles.input}
            value={value.externalPayrollId}
            maxLength={40}
            placeholder="ex. 000123"
            onChange={(e) => set({ externalPayrollId: e.target.value })}
          />
        </label>
      </div>
    </>
  );
}

type Props = {
  employee: User | null;
  onClose: () => void;
  onSave: (userId: string, payload: ContractPayload) => Promise<void>;
};

// Contrat d'un employé : utilisé uniquement par les contrôles de conformité
// du planning (droit du travail belge) — temps partiel, étudiant et mineur
// n'ont pas les mêmes limites.
export function ContractDialog({ employee, onClose, onSave }: Props) {
  const [form, setForm] = useState<ContractForm>(EMPTY_CONTRACT_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!employee) return;
    setForm(contractFormOf(employee));
    setError(null);
  }, [employee]);

  if (!employee) return null;

  const handleSave = async () => {
    setError(null);
    const checked = contractPayloadOf(form);
    if ('error' in checked) {
      setError(checked.error);
      return;
    }
    setIsSaving(true);
    try {
      await onSave(employee.id, checked.payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de la mise à jour');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={styles.title}>Contrat</h2>
          <p style={styles.subtitle}>
            {employee.firstName} {employee.lastName} — sert à vérifier le planning avec le droit du travail et à
            préparer l'export de paie.
          </p>
        </div>

        <ContractFields value={form} onChange={setForm} />

        {error ? <p style={styles.error}>{error}</p> : null}

        <div style={styles.actions}>
          <button className="btn" style={styles.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={styles.primaryButton} disabled={isSaving} onClick={handleSave}>
            {isSaving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}

export const dialogStyles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    backgroundColor: colors.overlay,
    backdropFilter: 'blur(6px)',
    WebkitBackdropFilter: 'blur(6px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    animation: 'fade-in 0.15s ease',
  },
  box: {
    width: 420,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 64px)',
    overflowY: 'auto',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    boxShadow: shadows.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.md,
    animation: 'scale-in 0.15s ease',
  },
  title: {
    fontFamily: typography.fontFamilyDisplay,
    fontSize: typography.sizes.lg,
    fontWeight: 700,
    color: colors.textPrimary,
    margin: 0,
  },
  subtitle: { margin: '4px 0 0', fontSize: typography.sizes.sm, color: colors.textSecondary, lineHeight: 1.5 },
  field: { display: 'flex', flexDirection: 'column', gap: 6 },
  label: { fontSize: typography.sizes.sm, fontWeight: 600, color: colors.textPrimary },
  input: {
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
  },
  hint: { fontSize: typography.sizes.xs, color: colors.textSecondary },
  error: { color: colors.danger, fontSize: typography.sizes.sm, margin: 0 },
  actions: { display: 'flex', gap: spacing.sm, justifyContent: 'flex-end', marginTop: spacing.sm },
  secondaryButton: {
    padding: `${spacing.sm}px ${spacing.lg}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  primaryButton: {
    padding: `${spacing.sm}px ${spacing.lg}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
};

const styles = dialogStyles;
