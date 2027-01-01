import React, { useEffect, useState } from 'react';
import type { Absence, AbsenceType, CreateAbsencePayload, User } from '@horaires/shared-types';
import { ABSENCE_LABELS, ABSENCE_TYPES, NEEDS_CERTIFICATE, absenceEnd, absenceStart, dateKey } from '../lib/absences';
import { dialogStyles as styles } from './ContractDialog';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice } from './ErrorNotice';

type Props = {
  open: boolean;
  // Absence à modifier ; absent = nouvelle absence.
  absence?: Absence | null;
  // Employés que l'utilisateur peut gérer (décision #36).
  employees: User[];
  onClose: () => void;
  onSave: (payload: CreateAbsencePayload & { certificateReceived?: boolean }) => Promise<void>;
};

// Encoder (ou corriger) une absence côté manager : acceptée tout de suite.
// La maladie et l'accident de travail ne s'encodent qu'ici (décision #42).
export function AbsenceDialog({ open, absence, employees, onClose, onSave }: Props) {
  const today = dateKey(new Date());
  const [userId, setUserId] = useState('');
  const [type, setType] = useState<AbsenceType>('sick');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [note, setNote] = useState('');
  const [certificateReceived, setCertificateReceived] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<ErrorState>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setUserId(absence?.userId ?? '');
    setType(absence?.type ?? 'sick');
    setStartDate(absence ? absenceStart(absence) : today);
    setEndDate(absence ? absenceEnd(absence) : today);
    setNote(absence?.note ?? '');
    setCertificateReceived(absence?.certificateReceived ?? false);
  }, [open, absence, today]);

  if (!open) return null;

  const save = async () => {
    if (!userId) {
      setError('Choisissez un employé.');
      return;
    }
    if (endDate < startDate) {
      setError('La fin précède le début.');
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      await onSave({
        userId,
        type,
        startDate,
        endDate,
        note: note.trim(),
        ...(NEEDS_CERTIFICATE.includes(type) ? { certificateReceived } : {}),
      });
      onClose();
    } catch (err) {
      setError(failure(err, 'saveAbsence'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={styles.title}>{absence ? "Modifier l'absence" : 'Encoder une absence'}</h2>
          <p style={styles.subtitle}>
            Journées entières. Une absence encodée ici est acceptée tout de suite : l'employé ne peut plus être planifié
            sur ces jours, et ses shifts déjà planifiés deviennent « à couvrir ».
          </p>
        </div>

        <label style={styles.field}>
          <span style={styles.label}>Employé</span>
          <select style={styles.input} value={userId} disabled={Boolean(absence)} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Choisir…</option>
            {employees.map((u) => (
              <option key={u.id} value={u.id}>
                {u.firstName} {u.lastName}
              </option>
            ))}
          </select>
        </label>

        <label style={styles.field}>
          <span style={styles.label}>Type</span>
          <select style={styles.input} value={type} onChange={(e) => setType(e.target.value as AbsenceType)}>
            {ABSENCE_TYPES.map((t) => (
              <option key={t} value={t}>
                {ABSENCE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>

        <div style={{ display: 'flex', gap: 12 }}>
          <label style={{ ...styles.field, flex: 1 }}>
            <span style={styles.label}>Du</span>
            <input
              type="date"
              style={styles.input}
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (e.target.value > endDate) setEndDate(e.target.value);
              }}
            />
          </label>
          <label style={{ ...styles.field, flex: 1 }}>
            <span style={styles.label}>Au (inclus)</span>
            <input type="date" style={styles.input} value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
        </div>

        {NEEDS_CERTIFICATE.includes(type) ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
            <input type="checkbox" checked={certificateReceived} onChange={(e) => setCertificateReceived(e.target.checked)} />
            Certificat médical reçu
          </label>
        ) : null}

        <label style={styles.field}>
          <span style={styles.label}>Note (optionnel)</span>
          <input style={styles.input} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>

        <ErrorNotice error={error} onRetry={save} />

        <div style={styles.actions}>
          <button className="btn" style={styles.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={styles.primaryButton} disabled={isSaving} onClick={() => void save()}>
            {isSaving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}
