import type { Absence, AbsenceType } from '@horaires/shared-types';
import { shiftPalette } from '@horaires/ui-tokens';

// Absences (décision #42) : libellés, couleurs et lecture par jour.

export const ABSENCE_LABELS: Record<AbsenceType, string> = {
  sick: 'Maladie',
  work_accident: 'Accident de travail',
  annual_leave: 'Congé annuel',
  family_leave: 'Petit chômage',
  unpaid_leave: 'Congé sans solde',
  training: 'Formation',
  other: 'Autre absence',
};

export const ABSENCE_TYPES = Object.keys(ABSENCE_LABELS) as AbsenceType[];

// Maladie et accident : seuls où l'on suit le certificat médical.
export const NEEDS_CERTIFICATE: AbsenceType[] = ['sick', 'work_accident'];

// Maladie/accident en violet, congés en bleu-vert : distincts du rose des
// indisponibilités déclarées (décision #14).
export function absenceColors(type: AbsenceType): { bg: string; fg: string } {
  return NEEDS_CERTIFICATE.includes(type) ? { bg: shiftPalette[3].bg, fg: shiftPalette[3].text } : { bg: shiftPalette[1].bg, fg: shiftPalette[1].text };
}

export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function absenceStart(a: Absence): string {
  return a.startDate.slice(0, 10);
}

export function absenceEnd(a: Absence): string {
  return a.endDate.slice(0, 10);
}

// Absence acceptée de cet employé ce jour-là (date locale "YYYY-MM-DD").
export function absenceOn(absences: Absence[], userId: string, day: string): Absence | undefined {
  return absences.find(
    (a) => a.userId === userId && a.status === 'approved' && absenceStart(a) <= day && day <= absenceEnd(a),
  );
}

// « 3 déc. » / « du 3 au 5 déc. »
export function absencePeriodLabel(a: Pick<Absence, 'startDate' | 'endDate'>): string {
  const start = a.startDate.slice(0, 10);
  const end = a.endDate.slice(0, 10);
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(`${d}T12:00:00`).toLocaleDateString('fr-BE', opts);
  if (start === end) return fmt(start, { weekday: 'short', day: 'numeric', month: 'short' });
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  return `du ${fmt(start, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} au ${fmt(end, {
    day: 'numeric',
    month: 'short',
  })}`;
}

export function absenceDays(a: Pick<Absence, 'startDate' | 'endDate'>): number {
  return Math.round((Date.parse(a.endDate) - Date.parse(a.startDate)) / 86_400_000) + 1;
}
