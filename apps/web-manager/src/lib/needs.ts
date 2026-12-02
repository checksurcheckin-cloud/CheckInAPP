import type { StaffingNeedLine } from '@horaires/shared-types';

export const MAX_NEED_COUNT = 50;

// Même créneau (heures et rôle, vide = sans rôle) ajouté plusieurs fois le
// même jour = une seule ligne dont on additionne les personnes
// (« 2 × 09:00–17:00 »), triée par heure de début. Miroir de mergeLines
// côté backend (staffing-needs.service.ts), qui fait foi.
export function mergeNeedLines(lines: StaffingNeedLine[]): StaffingNeedLine[] {
  const merged: StaffingNeedLine[] = [];
  for (const line of lines) {
    const roleNeeded = line.roleNeeded?.trim() || null;
    const same = merged.find(
      (m) => m.startTime === line.startTime && m.endTime === line.endTime && m.roleNeeded === roleNeeded,
    );
    if (same) same.count = Math.min(MAX_NEED_COUNT, same.count + line.count);
    else merged.push({ ...line, roleNeeded });
  }
  return merged.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime));
}
