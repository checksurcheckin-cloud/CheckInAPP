import { AbsenceType } from '@prisma/client';
import { localDate } from '../dashboard/dashboard-time';

export const ABSENCE_LABELS: Record<AbsenceType, string> = {
  sick: 'Maladie',
  work_accident: 'Accident de travail',
  annual_leave: 'Congé annuel',
  family_leave: 'Petit chômage',
  unpaid_leave: 'Congé sans solde',
  training: 'Formation',
  other: 'Autre absence',
};

// Encodés par un manager seulement (décision #42) : on ne « demande » pas
// une maladie, et l'employé ne la déclare pas lui-même dans l'app.
export const MANAGER_ONLY_TYPES: AbsenceType[] = ['sick', 'work_accident'];

// Date locale "YYYY-MM-DD" -> minuit UTC, comme Availability.specificDate.
export function dateKeyToUtc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function utcToDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Une absence couvre un shift si le jour local de son début (fuseau du
// site) tombe dans la période — un shift de nuit appartient au jour où il
// commence.
export function shiftDateKey(startsAt: Date, timeZone: string | null | undefined): string {
  return localDate(startsAt, timeZone ?? 'Europe/Brussels');
}

export function covers(absence: { startDate: Date; endDate: Date }, dateKey: string): boolean {
  return utcToDateKey(absence.startDate) <= dateKey && dateKey <= utcToDateKey(absence.endDate);
}

// « du 3 au 5 déc. » / « le 3 déc. »
export function periodLabel(absence: { startDate: Date; endDate: Date }): string {
  const fmt = (d: Date, withMonth: boolean) =>
    new Intl.DateTimeFormat('fr-BE', { timeZone: 'UTC', day: 'numeric', ...(withMonth ? { month: 'short' } : {}) }).format(d);
  const start = utcToDateKey(absence.startDate);
  const end = utcToDateKey(absence.endDate);
  if (start === end) return `le ${fmt(absence.startDate, true)}`;
  return `du ${fmt(absence.startDate, start.slice(0, 7) !== end.slice(0, 7))} au ${fmt(absence.endDate, true)}`;
}
