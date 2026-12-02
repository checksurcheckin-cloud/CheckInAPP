// Fichier d'export vers le secrétariat social (décision #46), fonctions
// pures. Format générique de la spec : une ligne par salarié, par jour et par
// code, déjà traduite via les correspondances de l'entreprise (décision #43).
// Chaque secrétariat aura plus tard son adaptateur de format.

export const EXPORT_FORMAT = 'checkin-csv-v1';
export const HEADER = ['matricule_externe', 'nom', 'statut', 'date', 'code_checkin', 'code_externe', 'quantite', 'unite', 'motif'];

export interface ExportEntry {
  userId: string;
  date: Date;
  code: string;
  quantity: number;
  unit: string; // hours | days
  reason: string | null;
}

export interface ExportEmployee {
  id: string;
  firstName: string;
  lastName: string;
  contractType: string | null;
  payrollStatus: string | null;
  externalPayrollId: string | null;
}

export interface ExportMapping {
  code: string;
  status: string; // all | blue_collar | white_collar | student | flexi_job
  externalCode: string;
  exportUnit: string; // hours_decimal | hours_hhmm | days
}

export interface ExportIssues {
  // Codes utilisés sans correspondance pour la catégorie de l'employé.
  unmappedCodes: { code: string; status: string; employees: string[] }[];
  missingPayrollIds: { userId: string; name: string }[];
  // Unité de la prestation incompatible avec l'unité d'export choisie.
  unitMismatches: { code: string; entryUnit: string; exportUnit: string }[];
}

export interface BuiltExport {
  rows: string[][];
  issues: ExportIssues;
}

// Catégorie de paie : étudiant et flexi viennent du contrat, sinon ouvrier /
// employé.
export function payrollCategory(e: Pick<ExportEmployee, 'contractType' | 'payrollStatus'>): string | null {
  if (e.contractType === 'student') return 'student';
  if (e.contractType === 'flexi_job') return 'flexi_job';
  return e.payrollStatus;
}

const STATUS_LABEL: Record<string, string> = {
  student: 'etudiant',
  flexi_job: 'flexi',
  blue_collar: 'ouvrier',
  white_collar: 'employe',
};

function formatQuantity(quantity: number, exportUnit: string): string {
  if (exportUnit === 'hours_hhmm') {
    const minutes = Math.round(quantity * 60);
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  }
  if (exportUnit === 'days') return Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(2);
  return quantity.toFixed(2);
}

export function buildExport(entries: ExportEntry[], employees: ExportEmployee[], mappings: ExportMapping[]): BuiltExport {
  const byUser = new Map(employees.map((e) => [e.id, e]));
  const mapping = new Map(mappings.map((m) => [`${m.code}|${m.status}`, m]));
  const unmapped = new Map<string, { code: string; status: string; employees: Set<string> }>();
  const missingIds = new Map<string, string>();
  const mismatches = new Map<string, { code: string; entryUnit: string; exportUnit: string }>();
  const rows: { sort: string; row: string[] }[] = [];

  for (const entry of entries) {
    const employee = byUser.get(entry.userId);
    if (!employee) continue;
    const name = `${employee.lastName} ${employee.firstName}`;
    const category = payrollCategory(employee);
    const m = (category ? mapping.get(`${entry.code}|${category}`) : undefined) ?? mapping.get(`${entry.code}|all`);
    if (!m) {
      const key = `${entry.code}|${category ?? 'all'}`;
      const u = unmapped.get(key) ?? { code: entry.code, status: category ?? 'all', employees: new Set<string>() };
      u.employees.add(name);
      unmapped.set(key, u);
      continue;
    }
    if (!employee.externalPayrollId) missingIds.set(employee.id, name);
    // CheckIn ne convertit jamais heures <-> jours (la durée d'un jour
    // dépend du régime) : incompatibilité = à corriger, pas à deviner.
    const exportsDays = m.exportUnit === 'days';
    if ((entry.unit === 'days') !== exportsDays) {
      mismatches.set(`${entry.code}|${entry.unit}|${m.exportUnit}`, { code: entry.code, entryUnit: entry.unit, exportUnit: m.exportUnit });
      continue;
    }
    const date = entry.date.toISOString().slice(0, 10);
    rows.push({
      sort: `${name}|${date}|${entry.code}`,
      row: [
        employee.externalPayrollId ?? '',
        name,
        category ? STATUS_LABEL[category] ?? '' : '',
        date,
        entry.code,
        m.externalCode,
        formatQuantity(entry.quantity, m.exportUnit),
        exportsDays ? 'jours' : 'heures',
        entry.reason ?? '',
      ],
    });
  }

  rows.sort((a, b) => a.sort.localeCompare(b.sort));
  return {
    rows: rows.map((r) => r.row),
    issues: {
      unmappedCodes: [...unmapped.values()].map((u) => ({ code: u.code, status: u.status, employees: [...u.employees].sort() })),
      missingPayrollIds: [...missingIds].map(([userId, name]) => ({ userId, name })).sort((a, b) => a.name.localeCompare(b.name)),
      unitMismatches: [...mismatches.values()],
    },
  };
}

export function hasBlockingIssues(issues: ExportIssues) {
  return issues.unmappedCodes.length > 0 || issues.missingPayrollIds.length > 0 || issues.unitMismatches.length > 0;
}

function csvCell(value: string) {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// CSV UTF-8 (avec BOM pour qu'Excel lise les accents), séparateur virgule,
// décimales avec un point — le format d'exemple de la spec.
export function toCsv(rows: string[][]): string {
  return '﻿' + [HEADER, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
