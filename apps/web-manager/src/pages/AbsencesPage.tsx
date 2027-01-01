import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Megaphone, Pencil, Plus, X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { Absence, CreateAbsencePayload, User } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { queryKeys, useAbsenceShifts, useAbsences, useSiteScope, useUsers } from '../lib/queries';
import { Dialog } from '../components/Dialog';
import { AbsenceDialog } from '../components/AbsenceDialog';
import {
  ABSENCE_LABELS,
  NEEDS_CERTIFICATE,
  absenceColors,
  absenceDays,
  absencePeriodLabel,
  dateKey,
} from '../lib/absences';
import { type ErrorContext } from '@horaires/api-client';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice, loadError } from '../components/ErrorNotice';

const NO_USERS: User[] = [];
const NO_ABSENCES: Absence[] = [];

function time(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}

// Absences (décision #42) : demandes de congé à décider, absences en cours
// et à venir (maladie encodée ici), et leurs shifts à couvrir.
export function AbsencesPage() {
  const queryClient = useQueryClient();
  const today = dateKey(new Date());
  const absencesQuery = useAbsences({ from: today });
  const users = useUsers().data ?? NO_USERS;
  const scope = useSiteScope().data?.scope ?? null;
  const absences = absencesQuery.data ?? NO_ABSENCES;
  const [dialog, setDialog] = useState<{ absence: Absence | null } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Absence | null>(null);
  const [error, setError] = useState<ErrorState>(null);

  // Même règle que la page Équipe (décision #36).
  const canManage = (u: { role?: string; siteId?: string | null } | undefined) =>
    Boolean(u) &&
    (!scope || scope.allSites || (u!.role === 'employee' && (!u!.siteId || scope.siteIds.includes(u!.siteId))));
  const manageableEmployees = useMemo(
    () => users.filter((u) => u.role === 'employee' && u.status !== 'disabled' && canManage(u)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [users, scope],
  );
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const nameOf = (a: Absence) => (a.user ? `${a.user.firstName} ${a.user.lastName}` : 'Employé');

  const requests = absences.filter((a) => a.status === 'requested');
  const current = absences.filter((a) => a.status === 'approved');

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.absences });

  const run = async (action: () => Promise<unknown>, context: ErrorContext) => {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(failure(err, context, () => run(action, context)));
    }
  };

  const save = async (payload: CreateAbsencePayload & { certificateReceived?: boolean }) => {
    const target = dialog?.absence;
    if (target) {
      await apiClient.updateAbsence(target.id, {
        type: payload.type,
        startDate: payload.startDate,
        endDate: payload.endDate,
        note: payload.note,
        certificateReceived: payload.certificateReceived,
      });
    } else {
      const created = await apiClient.createAbsence(payload);
      if (payload.certificateReceived) {
        await apiClient.updateAbsence(created.id, { certificateReceived: true });
      }
    }
    await refresh();
  };

  return (
    <div>
      <div style={styles.headerRow}>
        <div>
          <h1 style={styles.title}>Absences</h1>
          <p style={styles.intro}>
            Maladies et accidents s'encodent ici ; les congés sont demandés par les employés depuis l'app mobile. Une
            absence acceptée empêche de planifier l'employé et rend ses shifts « à couvrir ».
          </p>
        </div>
        <button className="btn btn-gradient" style={styles.primaryButton} onClick={() => setDialog({ absence: null })}>
          <Plus size={16} strokeWidth={2.5} />
          Encoder une absence
        </button>
      </div>

      <ErrorNotice error={error} />

      {loadError('loadAbsences', absencesQuery) ?? (absencesQuery.isPending ? (
        <p style={styles.muted}>Chargement…</p>
      ) : (
        <>
          <section style={styles.section}>
            <h2 style={styles.sectionTitle}>
              Demandes à traiter <span style={styles.count}>{requests.length}</span>
            </h2>
            {requests.length === 0 ? (
              <p style={styles.empty}>Aucune demande en attente.</p>
            ) : (
              <div style={styles.list}>
                {requests.map((a) => (
                  <AbsenceRow key={a.id} absence={a} name={nameOf(a)}>
                    {canManage(userById.get(a.userId)) ? (
                      <>
                        <button
                          className="btn"
                          style={styles.approveButton}
                          onClick={() => void run(() => apiClient.approveAbsence(a.id), 'handleAbsence')}
                        >
                          <Check size={14} strokeWidth={2.5} />
                          Accepter
                        </button>
                        <button
                          className="btn"
                          style={styles.secondaryButton}
                          onClick={() => void run(() => apiClient.rejectAbsence(a.id), 'handleAbsence')}
                        >
                          <X size={14} strokeWidth={2.5} />
                          Refuser
                        </button>
                      </>
                    ) : null}
                  </AbsenceRow>
                ))}
              </div>
            )}
          </section>

          <section style={styles.section}>
            <h2 style={styles.sectionTitle}>
              En cours et à venir <span style={styles.count}>{current.length}</span>
            </h2>
            {current.length === 0 ? (
              <p style={styles.empty}>Aucune absence en cours ni à venir.</p>
            ) : (
              <div style={styles.list}>
                {current.map((a) => {
                  const manageable = canManage(userById.get(a.userId));
                  return (
                    <AbsenceRow key={a.id} absence={a} name={nameOf(a)} showShifts manageable={manageable} onError={setError}>
                      {NEEDS_CERTIFICATE.includes(a.type) ? (
                        <label style={styles.certificate}>
                          <input
                            type="checkbox"
                            checked={a.certificateReceived}
                            disabled={!manageable}
                            onChange={(e) =>
                              void run(
                                () => apiClient.updateAbsence(a.id, { certificateReceived: e.target.checked }),
                                'saveAbsence',
                              )
                            }
                          />
                          Certificat reçu
                        </label>
                      ) : null}
                      {manageable ? (
                        <>
                          <button
                            className="btn btn-icon"
                            style={styles.iconButton}
                            title="Modifier"
                            onClick={() => setDialog({ absence: a })}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            className="btn btn-icon"
                            style={styles.iconButton}
                            title="Annuler cette absence"
                            onClick={() => setCancelTarget(a)}
                          >
                            <X size={15} />
                          </button>
                        </>
                      ) : null}
                    </AbsenceRow>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ))}

      <AbsenceDialog
        open={dialog !== null}
        absence={dialog?.absence ?? null}
        employees={manageableEmployees}
        onClose={() => setDialog(null)}
        onSave={save}
      />

      <Dialog
        open={cancelTarget !== null}
        variant="danger"
        title="Annuler cette absence ?"
        message={
          cancelTarget
            ? `${nameOf(cancelTarget)} redevient planifiable ${absencePeriodLabel(cancelTarget)}. Les shifts déjà remis sur le Shift market y restent.`
            : ''
        }
        confirmLabel="Annuler l'absence"
        cancelLabel="Garder"
        onClose={() => setCancelTarget(null)}
        onConfirm={() => {
          const target = cancelTarget;
          setCancelTarget(null);
          if (target) void run(() => apiClient.cancelAbsence(target.id), 'cancelAbsence');
        }}
      />
    </div>
  );
}

function AbsenceRow({
  absence,
  name,
  showShifts = false,
  manageable = false,
  onError,
  children,
}: {
  absence: Absence;
  name: string;
  showShifts?: boolean;
  manageable?: boolean;
  onError?: (error: ErrorState) => void;
  children?: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  const palette = absenceColors(absence.type);
  // Demande : les shifts déjà planifiés sur la période aident à décider ;
  // absence acceptée : ce sont les shifts à couvrir.
  const shiftsQuery = useAbsenceShifts(absence.id);
  const shifts = shiftsQuery.data ?? [];
  const [releasing, setReleasing] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const days = absenceDays(absence);

  const release = async () => {
    setConfirmRelease(false);
    setReleasing(true);
    onError?.(null);
    try {
      const result = await apiClient.releaseAbsenceShifts(absence.id);
      if (result.failed.length > 0) {
        onError?.(`${result.failed.length} shift(s) n'ont pas pu être remis sur le Shift market. Vérifiez-les dans le planning.`);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.absences }),
        queryClient.invalidateQueries({ queryKey: queryKeys.shifts }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pendingOffers }),
      ]);
    } catch (err) {
      onError?.(failure(err, 'releaseShifts', release));
    } finally {
      setReleasing(false);
    }
  };

  return (
    <div style={styles.row}>
      <div style={styles.rowMain}>
        <span style={{ ...styles.typeTag, backgroundColor: palette.bg, color: palette.fg }}>{ABSENCE_LABELS[absence.type]}</span>
        <div style={{ minWidth: 0 }}>
          <span style={styles.name}>{name}</span>
          <span style={styles.sub}>
            {absencePeriodLabel(absence)} · {days} jour{days > 1 ? 's' : ''}
            {absence.note ? ` · « ${absence.note} »` : ''}
          </span>
          {NEEDS_CERTIFICATE.includes(absence.type) && !absence.certificateReceived && absence.status === 'approved' ? (
            <span style={styles.warning}>Certificat attendu</span>
          ) : null}
        </div>
        <div style={styles.rowActions}>{children}</div>
      </div>

      {shifts.length > 0 ? (
        <div style={styles.shifts}>
          <span style={styles.shiftsTitle}>
            {showShifts
              ? `${shifts.length} shift${shifts.length > 1 ? 's' : ''} à couvrir`
              : `${shifts.length} shift${shifts.length > 1 ? 's' : ''} déjà planifié${shifts.length > 1 ? 's' : ''} sur la période`}
          </span>
          <div style={styles.shiftChips}>
            {shifts.map((s) => (
              <span key={s.id} style={styles.shiftChip}>
                {new Date(s.startsAt).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })} ·{' '}
                {time(s.startsAt)}–{time(s.endsAt)}
                {s.status === 'draft' ? ' · brouillon' : ''}
              </span>
            ))}
          </div>
          {showShifts && manageable ? (
            <button className="btn" style={styles.releaseButton} disabled={releasing} onClick={() => setConfirmRelease(true)}>
              <Megaphone size={14} />
              {releasing ? 'En cours…' : 'Tout remettre sur le Shift market'}
            </button>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={confirmRelease}
        variant="info"
        title="Remettre ces shifts sur le Shift market ?"
        message={`${name} est retiré de ${shifts.length} shift${shifts.length > 1 ? 's' : ''}. Les shifts publiés redeviennent des shifts ouverts (même public qu'avant) ; les brouillons restent des brouillons sans titulaire. Pour un shift précis, vous pouvez aussi glisser un remplaçant sur le planning.`}
        confirmLabel="Tout remettre sur le Shift market"
        cancelLabel="Annuler"
        onClose={() => setConfirmRelease(false)}
        onConfirm={() => void release()}
      />
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  headerRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md, flexWrap: 'wrap' },
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  intro: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `${spacing.xs}px 0 ${spacing.lg}px`, maxWidth: 720 },
  primaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  muted: { color: colors.textSecondary },
  section: { marginBottom: spacing.xl },
  sectionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    fontSize: typography.sizes.lg,
    fontWeight: 700,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.sm}px`,
  },
  count: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.full,
    padding: '1px 8px',
  },
  empty: { fontSize: typography.sizes.sm, color: colors.textSecondary, fontStyle: 'italic', margin: 0 },
  list: { display: 'flex', flexDirection: 'column', gap: spacing.sm },
  row: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    padding: spacing.md,
    boxShadow: shadows.sm,
  },
  rowMain: { display: 'flex', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap' },
  typeTag: { fontSize: typography.sizes.xs, fontWeight: 700, borderRadius: radius.full, padding: '3px 10px', whiteSpace: 'nowrap' },
  name: { display: 'block', fontWeight: 700, color: colors.textPrimary },
  sub: { display: 'block', fontSize: typography.sizes.sm, color: colors.textSecondary },
  warning: { display: 'inline-block', marginTop: 2, fontSize: typography.sizes.xs, fontWeight: 700, color: colors.warning },
  rowActions: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: spacing.sm },
  certificate: { display: 'flex', alignItems: 'center', gap: 6, fontSize: typography.sizes.sm, color: colors.textPrimary },
  approveButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  iconButton: { border: 'none', background: 'transparent', color: colors.textSecondary, cursor: 'pointer', padding: 4 },
  shifts: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTop: `1px dashed ${colors.border}`,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  shiftsTitle: { fontSize: typography.sizes.sm, fontWeight: 700, color: colors.warning },
  shiftChips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  shiftChip: {
    fontSize: typography.sizes.xs,
    backgroundColor: colors.warningTint,
    color: colors.warning,
    borderRadius: radius.full,
    padding: '2px 8px',
    textTransform: 'capitalize',
  },
  releaseButton: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.accent}`,
    backgroundColor: colors.accentTint,
    color: colors.accent,
    fontWeight: 600,
    cursor: 'pointer',
  },
};

