import React, { useState } from 'react';
import type { AbsenceType, WorkEntryAnomaly } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { ABSENCE_LABELS, ABSENCE_TYPES } from '../lib/absences';
import { dialogStyles as s } from './ContractDialog';
import { colors } from '@horaires/ui-tokens';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice } from './ErrorNotice';

type Choice = 'worked' | 'absent' | 'unjustified';

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' });
}

// Corriger une anomalie de pointage (décision #44) plutôt que seulement la
// marquer traitée. Départ oublié : on saisit l'heure de départ. Shift sans
// pointage : il a travaillé (arrivée/départ), il était absent (absence
// encodée), ou absence injustifiée. Rien n'efface le pointage d'origine : on
// ajoute des pointages « manuel » tracés (auteur, motif), puis le jour est
// recalculé.
export function RegularizeDialog({
  anomaly,
  onClose,
  onDone,
}: {
  anomaly: WorkEntryAnomaly;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const isMissingOut = anomaly.kind === 'missing_clock_out';
  const [choice, setChoice] = useState<Choice>('worked');
  const [clockIn, setClockIn] = useState(anomaly.plannedStart ?? '09:00');
  const [clockOut, setClockOut] = useState(anomaly.plannedEnd ?? '17:00');
  const [absenceType, setAbsenceType] = useState<AbsenceType>('sick');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [saving, setSaving] = useState(false);
  const plannedHours = anomaly.plannedMinutes ? Math.round((anomaly.plannedMinutes / 60) * 100) / 100 : 0;

  const save = async () => {
    if (comment.trim().length < 3) return setError('Indiquez un motif (il est tracé).');
    setSaving(true);
    setError(null);
    const base = { userId: anomaly.userId, siteId: anomaly.siteId, date: anomaly.date, comment: comment.trim() };
    try {
      if (isMissingOut) {
        await apiClient.regularizeWorkAnomaly({ ...base, action: 'clock_out', clockOut });
        await onDone(`Départ de ${clockOut} ajouté pour ${anomaly.name}, journée recalculée.`);
      } else if (choice === 'worked') {
        await apiClient.regularizeWorkAnomaly({ ...base, action: 'worked', clockIn, clockOut });
        await onDone(`Présence de ${clockIn} à ${clockOut} ajoutée pour ${anomaly.name}, journée recalculée.`);
      } else if (choice === 'unjustified') {
        await apiClient.regularizeWorkAnomaly({ ...base, action: 'unjustified', hours: plannedHours });
        await onDone(`Absence injustifiée de ${plannedHours} h encodée pour ${anomaly.name}.`);
      } else {
        // Une absence encodée par le manager est acceptée tout de suite
        // (décision #42) ; le recalcul en fait la prestation du jour.
        await apiClient.createAbsence({
          userId: anomaly.userId,
          type: absenceType,
          startDate: anomaly.date,
          endDate: anomaly.date,
          note: comment.trim(),
        });
        await apiClient.recomputeWorkEntries({ from: anomaly.date, to: anomaly.date, siteId: anomaly.siteId });
        await onDone(`${ABSENCE_LABELS[absenceType]} encodée pour ${anomaly.name}, journée recalculée.`);
      }
      onClose();
    } catch (err) {
      setError(failure(err, 'regularize'));
    } finally {
      setSaving(false);
    }
  };

  const option = (value: Choice, label: string, hint: string) => (
    <label style={styles.option}>
      <input type="radio" name="choice" checked={choice === value} onChange={() => setChoice(value)} />
      <span>
        <strong>{label}</strong>
        <span style={styles.optionHint}>{hint}</span>
      </span>
    </label>
  );

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>{isMissingOut ? "Saisir l'heure de départ" : 'Régulariser le shift'}</h2>
          <p style={s.subtitle}>
            {anomaly.name} · {dayLabel(anomaly.date)} — {anomaly.detail}
            {anomaly.plannedStart ? ` Prévu de ${anomaly.plannedStart} à ${anomaly.plannedEnd}.` : ''}
          </p>
        </div>

        {isMissingOut ? (
          <label style={s.field}>
            <span style={s.label}>Heure de départ réelle</span>
            <input type="time" style={s.input} value={clockOut} onChange={(e) => setClockOut(e.target.value)} />
            <span style={s.hint}>
              Arrivée pointée à {anomaly.clockInAt}. Un départ plus tôt que l'arrivée compte pour le lendemain (nuit).
            </span>
          </label>
        ) : (
          <>
            {option('worked', 'Il a travaillé', 'Saisir son arrivée et son départ (pointage oublié, badge perdu…).')}
            {choice === 'worked' ? (
              <div style={{ display: 'flex', gap: 12 }}>
                <label style={{ ...s.field, flex: 1 }}>
                  <span style={s.label}>Arrivée</span>
                  <input type="time" style={s.input} value={clockIn} onChange={(e) => setClockIn(e.target.value)} />
                </label>
                <label style={{ ...s.field, flex: 1 }}>
                  <span style={s.label}>Départ</span>
                  <input type="time" style={s.input} value={clockOut} onChange={(e) => setClockOut(e.target.value)} />
                </label>
              </div>
            ) : null}
            {option('absent', 'Il était absent', 'Encoder son absence (maladie, congé…) pour ce jour.')}
            {choice === 'absent' ? (
              <label style={s.field}>
                <span style={s.label}>Type d'absence</span>
                <select style={s.input} value={absenceType} onChange={(e) => setAbsenceType(e.target.value as AbsenceType)}>
                  {ABSENCE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ABSENCE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {option(
              'unjustified',
              'Absence injustifiée',
              plannedHours > 0 ? `Encoder ${plannedHours} h d'absence injustifiée (ABS_INJ, non payée).` : 'Encoder une absence injustifiée (ABS_INJ).',
            )}
          </>
        )}

        <label style={s.field}>
          <span style={s.label}>Motif</span>
          <input
            style={s.input}
            value={comment}
            maxLength={500}
            placeholder={isMissingOut ? 'ex. oubli confirmé par le responsable' : 'ex. badge oublié, certificat reçu…'}
            onChange={(e) => setComment(e.target.value)}
          />
          <span style={s.hint}>Tracé avec votre nom. Le pointage d'origine n'est jamais modifié.</span>
        </label>

        <ErrorNotice error={error} onRetry={save} />
        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={s.primaryButton} disabled={saving} onClick={() => void save()}>
            {saving ? 'Enregistrement…' : 'Régulariser'}
          </button>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  option: { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 14, cursor: 'pointer' },
  optionHint: { display: 'block', fontSize: 12, color: colors.textSecondary },
};
