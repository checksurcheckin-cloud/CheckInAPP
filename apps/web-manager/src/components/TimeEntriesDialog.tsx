import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TimeEntryDayItem, TimeEntrySource, TimeEntryType } from '@horaires/shared-types';
import { colors, radius, spacing, typography } from '@horaires/ui-tokens';
import { apiClient } from '../services/AuthService';
import { queryKeys } from '../lib/queries';
import { dialogStyles as s } from './ContractDialog';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice, loadError } from './ErrorNotice';

const TYPE_LABELS: Record<TimeEntryType, string> = {
  clock_in: 'Arrivée',
  clock_out: 'Départ',
  break_start: 'Début de pause',
  break_end: 'Fin de pause',
};

const SOURCE_LABELS: Record<TimeEntrySource, string> = {
  qr_scan_own_phone: 'QR du téléphone',
  badge_scan: 'Badge',
  pin_code: 'PIN',
  gps: 'GPS',
  manual_by_manager: 'Saisie manuelle',
};

type Action = { kind: 'correct' | 'void' | 'restore'; entry: TimeEntryDayItem };

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' });
}

// Pointages d'un employé sur une journée, avec la couche de corrections
// (décision #52) : le pointage brut n'est jamais modifié. Corriger ajoute un
// pointage manuel qui le remplace, écarter le retire du calcul, restaurer
// annule la correction — chaque geste avec un motif, tracé dans le journal.
export function TimeEntriesDialog({
  userId,
  siteId,
  date,
  name,
  locked,
  onClose,
  onChanged,
}: {
  userId: string;
  siteId: string;
  date: string;
  name: string;
  // Mois clôturé pour ce magasin : consultation seulement.
  locked: boolean;
  onClose: () => void;
  onChanged: (message: string) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const queryKey = [...queryKeys.workEntries, 'time-entry-day', userId, siteId, date];
  const dayQuery = useQuery({ queryKey, queryFn: () => apiClient.getTimeEntryDay({ userId, siteId, date }) });
  const entries = dayQuery.data?.entries ?? [];
  const timezone = dayQuery.data?.timezone ?? 'Europe/Brussels';
  const [action, setAction] = useState<Action | null>(null);

  const timeOf = (iso: string) =>
    new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit', timeZone: timezone });
  const byId = new Map(entries.map((e) => [e.id, e]));
  // Réception d'un pointage hors connexion : avec la date si ce n'est plus le
  // même jour.
  const receivedOf = (iso: string, capturedIso: string) => {
    const day = (d: string) => new Date(d).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', timeZone: timezone });
    return day(iso) === day(capturedIso) ? `à ${timeOf(iso)}` : `le ${day(iso)} à ${timeOf(iso)}`;
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={{ ...s.box, width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>Pointages</h2>
          <p style={s.subtitle}>
            {name} · {dayLabel(date)}. Un pointage n'est jamais modifié : une correction le remplace ou l'écarte, avec
            votre nom et le motif.
          </p>
        </div>

        {dayQuery.isPending ? (
          <p style={styles.muted}>Chargement…</p>
        ) : dayQuery.isError && !dayQuery.data ? (
          loadError('loadTimeEntries', dayQuery)
        ) : entries.length === 0 ? (
          <p style={styles.muted}>Aucun pointage ce jour-là.</p>
        ) : (
          <ul style={styles.list}>
            {entries.map((e) => {
              const out = e.correction !== null;
              const replacement = e.correction?.replacementEntryId ? byId.get(e.correction.replacementEntryId) : undefined;
              const replaced = e.replacesEntryId ? byId.get(e.replacesEntryId) : undefined;
              return (
                <li key={e.id} style={{ ...styles.row, ...(out ? styles.rowOut : {}) }}>
                  <div style={styles.rowMain}>
                    <span style={{ ...styles.time, ...(out ? styles.struck : {}) }}>
                      {timeOf(e.timestamp)}
                      {e.nextDay ? <span style={styles.nextDay}> lendemain</span> : null}
                    </span>
                    <span style={{ ...styles.type, ...(out ? styles.struck : {}) }}>{TYPE_LABELS[e.type]}</span>
                    <span style={styles.meta}>
                      {SOURCE_LABELS[e.source]}
                      {e.deviceLabel ? ` · ${e.deviceLabel}` : ''}
                      {e.source === 'manual_by_manager' && e.createdByName ? ` · par ${e.createdByName}` : ''}
                    </span>
                    {!locked ? (
                      <span style={styles.actions}>
                        {out ? (
                          <button className="btn" style={styles.link} onClick={() => setAction({ kind: 'restore', entry: e })}>
                            Restaurer
                          </button>
                        ) : (
                          <>
                            <button className="btn" style={styles.link} onClick={() => setAction({ kind: 'correct', entry: e })}>
                              Corriger
                            </button>
                            <button className="btn" style={styles.link} onClick={() => setAction({ kind: 'void', entry: e })}>
                              Écarter
                            </button>
                          </>
                        )}
                      </span>
                    ) : null}
                  </div>
                  {e.correction ? (
                    <p style={styles.note}>
                      {e.correction.kind === 'void' ? 'Écarté' : `Remplacé par ${replacement ? timeOf(replacement.timestamp) : 'une correction'}`}
                      {e.correction.byName ? ` par ${e.correction.byName}` : ''} : « {e.correction.reason} »
                    </p>
                  ) : replaced ? (
                    <p style={styles.noteOk}>
                      Corrige le pointage de {timeOf(replaced.timestamp)}
                      {e.creationReason ? ` : « ${e.creationReason} »` : ''}
                    </p>
                  ) : e.source === 'manual_by_manager' && e.creationReason ? (
                    <p style={styles.noteOk}>« {e.creationReason} »</p>
                  ) : null}
                  {e.capturedOffline ? (
                    <p style={styles.noteOffline}>
                      Pointé sur la tablette hors connexion, reçu {receivedOf(e.recordedAt, e.timestamp)}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {locked ? <p style={styles.muted}>Le mois est clôturé pour ce magasin : les pointages ne se corrigent plus ici.</p> : null}

        {action ? (
          <ActionForm
            action={action}
            timeOf={timeOf}
            onCancel={() => setAction(null)}
            onDone={async (message) => {
              setAction(null);
              // Comme la régularisation : la journée est recalculée tout de
              // suite, les prestations suivent la correction.
              let recomputed = true;
              await apiClient.recomputeWorkEntries({ from: date, to: date, siteId }).catch(() => {
                recomputed = false;
              });
              await queryClient.invalidateQueries({ queryKey });
              await onChanged(recomputed ? `${message} Journée recalculée.` : `${message} Recalculez le jour pour mettre les prestations à jour.`);
            }}
          />
        ) : null}

        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}

function ActionForm({
  action,
  timeOf,
  onCancel,
  onDone,
}: {
  action: Action;
  timeOf: (iso: string) => string;
  onCancel: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const { entry } = action;
  const [time, setTime] = useState(timeOf(entry.timestamp));
  const [nextDay, setNextDay] = useState(entry.nextDay);
  const [type, setType] = useState<TimeEntryType>(entry.type);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [saving, setSaving] = useState(false);

  const title =
    action.kind === 'correct'
      ? `Corriger le pointage de ${timeOf(entry.timestamp)}`
      : action.kind === 'void'
        ? `Écarter le pointage de ${timeOf(entry.timestamp)}`
        : `Restaurer le pointage de ${timeOf(entry.timestamp)}`;
  const hint =
    action.kind === 'correct'
      ? "Un pointage manuel à la bonne heure le remplace. L'original reste visible, barré."
      : action.kind === 'void'
        ? 'Il ne comptera plus (double scan, mauvaise personne…). Il reste visible, barré.'
        : entry.correction?.replacementEntryId
          ? "Il compte de nouveau, et le pointage qui le remplaçait est écarté."
          : 'Il compte de nouveau.';

  const save = async () => {
    if (reason.trim().length < 3) return setError('Indiquez un motif (il est tracé).');
    setSaving(true);
    setError(null);
    try {
      if (action.kind === 'correct') {
        await apiClient.correctTimeEntry(entry.id, { time, nextDay, type, reason: reason.trim() });
        await onDone(`Pointage corrigé : ${TYPE_LABELS[type].toLowerCase()} à ${time}.`);
      } else if (action.kind === 'void') {
        await apiClient.voidTimeEntry(entry.id, reason.trim());
        await onDone('Pointage écarté.');
      } else {
        await apiClient.restoreTimeEntry(entry.id, reason.trim());
        await onDone('Pointage restauré.');
      }
    } catch (err) {
      setError(failure(err, 'correctTimeEntry'));
      setSaving(false);
    }
  };

  return (
    <div style={styles.form}>
      <strong style={styles.formTitle}>{title}</strong>
      <span style={s.hint}>{hint}</span>
      {action.kind === 'correct' ? (
        <div style={{ display: 'flex', gap: spacing.md, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ ...s.field, flex: 1, minWidth: 140 }}>
            <span style={s.label}>Type</span>
            <select style={s.input} value={type} onChange={(e) => setType(e.target.value as TimeEntryType)}>
              {(Object.keys(TYPE_LABELS) as TimeEntryType[]).map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label style={{ ...s.field, width: 120 }}>
            <span style={s.label}>Heure</span>
            <input type="time" style={s.input} value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label style={styles.checkbox}>
            <input type="checkbox" checked={nextDay} onChange={(e) => setNextDay(e.target.checked)} />
            Le lendemain
          </label>
        </div>
      ) : null}
      <label style={s.field}>
        <span style={s.label}>Motif</span>
        <input
          style={s.input}
          value={reason}
          maxLength={500}
          autoFocus
          placeholder={action.kind === 'void' ? 'ex. scanné deux fois' : 'ex. oubli confirmé par le responsable'}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <ErrorNotice error={error} onRetry={save} />
      <div style={s.actions}>
        <button className="btn" style={s.secondaryButton} onClick={onCancel}>
          Annuler
        </button>
        <button className="btn" style={s.primaryButton} disabled={saving} onClick={() => void save()}>
          {saving ? 'Enregistrement…' : action.kind === 'correct' ? 'Corriger' : action.kind === 'void' ? 'Écarter' : 'Restaurer'}
        </button>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  muted: { color: colors.textSecondary, fontSize: typography.sizes.sm, margin: 0 },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: spacing.xs },
  row: {
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    padding: `${spacing.sm}px ${spacing.md}px`,
  },
  rowOut: { backgroundColor: colors.background },
  rowMain: { display: 'flex', alignItems: 'center', gap: spacing.md, flexWrap: 'wrap' },
  time: { fontWeight: 700, fontVariantNumeric: 'tabular-nums', width: 108, flexShrink: 0, color: colors.textPrimary },
  nextDay: { fontWeight: 500, fontSize: typography.sizes.xs, color: colors.textSecondary },
  type: { fontWeight: 600, color: colors.textPrimary, minWidth: 110 },
  struck: { textDecoration: 'line-through', color: colors.textMuted },
  meta: { flex: 1, color: colors.textSecondary, fontSize: typography.sizes.sm },
  actions: { display: 'flex', gap: spacing.xs },
  link: {
    background: 'none',
    border: 'none',
    color: colors.primary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
    padding: `${spacing.xs}px ${spacing.sm}px`,
  },
  note: { margin: `${spacing.xs}px 0 0`, fontSize: typography.sizes.xs, color: colors.textSecondary },
  noteOk: { margin: `${spacing.xs}px 0 0`, fontSize: typography.sizes.xs, color: colors.primary },
  noteOffline: { margin: `${spacing.xs}px 0 0`, fontSize: typography.sizes.xs, color: colors.textSecondary },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.background,
  },
  formTitle: { color: colors.textPrimary, fontSize: typography.sizes.md },
  checkbox: { display: 'flex', alignItems: 'center', gap: spacing.xs, fontSize: typography.sizes.sm, paddingBottom: spacing.sm },
};
