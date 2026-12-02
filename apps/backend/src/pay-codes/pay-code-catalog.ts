import { AbsenceType } from '@prisma/client';

// Codes de prestation CheckIn (décision #43, spec « Codes de prestation &
// modèle de données paie ») : codes internes STABLES. Chaque employeur les
// fait correspondre aux codes de SON secrétariat social (PayCodeMapping) —
// jamais de code de secrétariat écrit en dur ici : ils varient d'un
// secrétariat et même d'un dossier à l'autre.
//
// Trois familles : une heure prestée a UN code `worked`, plus autant de
// `supplement` que nécessaire (2 h un dimanche de nuit = PREST_NORM 2 h +
// SUPP_DIM 2 h + SUPP_NUIT 2 h — le secrétariat décide du cumul selon la
// CP) ; les `absence` couvrent le non presté.
export type PayCodeFamily = 'worked' | 'supplement' | 'absence';
export type PayCodeUnit = 'hours' | 'days' | 'hours_or_days';

export interface PayCodeDefinition {
  code: string;
  family: PayCodeFamily;
  label: string;
  unit: PayCodeUnit;
  // D'où vient la prestation dans CheckIn.
  source: string;
  // Rubrique à chercher chez le secrétariat social (aide à la saisie et
  // contexte donné à l'IA) — les numéros exacts diffèrent par secrétariat.
  mappingHint: string;
  // Justificatif attendu (absences).
  proof?: string;
  // Le motif fait partie de la prestation (exportable en sous-code).
  requiresReason?: boolean;
  // Réservé à une commission paritaire.
  jointCommittee?: string;
  // Absence CheckIn exportée sous ce code (décision #42).
  absenceType?: AbsenceType;
}

export const PAY_CODE_CATALOG: PayCodeDefinition[] = [
  // ---- Heures prestées (une seule par heure) ----
  {
    code: 'PREST_NORM',
    family: 'worked',
    label: 'Heures normales',
    unit: 'hours',
    source: 'Pointage',
    mappingHint: 'Heures prestées / salaire de base',
  },
  {
    code: 'PREST_FORM',
    family: 'worked',
    label: 'Formation pendant le temps de travail',
    unit: 'hours',
    source: 'Manager',
    mappingHint: 'Heures prestées (rémunérées comme du travail) ; à isoler pour le droit individuel à la formation',
    absenceType: 'training',
  },
  {
    code: 'HCOMP',
    family: 'worked',
    label: 'Heures complémentaires (temps partiel, au-delà de l\'horaire contractuel)',
    unit: 'hours',
    source: 'Pointage + règle',
    mappingHint: 'Heures complémentaires temps partiel (sursalaire au-delà d\'un crédit d\'heures)',
  },
  {
    code: 'HS',
    family: 'worked',
    label: 'Heures supplémentaires (au-delà des limites légales ou de l\'horaire temps plein)',
    unit: 'hours',
    source: 'Pointage + validation manager',
    mappingHint: 'Heures sup. avec sursalaire ; le secrétariat applique 50 % ou 100 % selon la date',
  },
  {
    code: 'HS_VOL',
    family: 'worked',
    label: 'Heures sup. volontaires (quota annuel, sans sursalaire ni repos compensatoire)',
    unit: 'hours',
    source: 'Manager + accord écrit du travailleur',
    mappingHint: 'Heures supplémentaires volontaires (régime fiscal et social spécifique)',
  },
  {
    code: 'HS_HORECA',
    family: 'worked',
    label: 'Heures sup. Horeca « nettes »',
    unit: 'hours',
    source: 'Manager',
    mappingHint: 'Heures supplémentaires Horeca exonérées',
    jointCommittee: '302',
  },
  // ---- Suppléments (en plus des heures prestées) ----
  {
    code: 'SUPP_NUIT',
    family: 'supplement',
    label: 'Heures prestées la nuit (20 h – 6 h par défaut)',
    unit: 'hours',
    source: 'Calculé depuis le pointage',
    mappingHint: 'Prime ou sursalaire de nuit (taux selon CP ou règlement)',
  },
  {
    code: 'SUPP_DIM',
    family: 'supplement',
    label: 'Heures prestées le dimanche',
    unit: 'hours',
    source: 'Calculé depuis le pointage',
    mappingHint: 'Sursalaire dimanche ; ouvre souvent un droit à repos compensatoire',
  },
  {
    code: 'SUPP_FERIE',
    family: 'supplement',
    label: 'Heures prestées un jour férié',
    unit: 'hours',
    source: 'Calculé depuis le pointage + calendrier',
    mappingHint: 'Sursalaire jour férié + jour de remplacement à accorder',
  },
  {
    code: 'SUPP_SAM',
    family: 'supplement',
    label: 'Heures prestées le samedi',
    unit: 'hours',
    source: 'Calculé depuis le pointage',
    mappingHint: 'Prime samedi, uniquement si la CP ou l\'entreprise en prévoit une',
  },
  // ---- Absences ----
  {
    code: 'CONGE_LEGAL',
    family: 'absence',
    label: 'Vacances annuelles légales',
    unit: 'hours_or_days',
    source: 'Demande salarié + validation',
    mappingHint: 'Vacances légales (employé : simple pécule ; ouvrier : caisse de vacances)',
    absenceType: 'annual_leave',
  },
  {
    code: 'CONGE_EXTRA',
    family: 'absence',
    label: 'Congés extralégaux ou sectoriels',
    unit: 'hours_or_days',
    source: 'Demande + validation',
    mappingHint: 'Congé conventionnel / extralégal',
  },
  {
    code: 'FERIE',
    family: 'absence',
    label: 'Jour férié non presté (ou jour de remplacement)',
    unit: 'days',
    source: 'Calendrier',
    mappingHint: 'Jour férié rémunéré',
  },
  {
    code: 'REPOS_COMP',
    family: 'absence',
    label: 'Repos compensatoire (récupération d\'heures sup., dimanche, férié)',
    unit: 'hours',
    source: 'Demande + validation',
    mappingHint: 'Repos compensatoire rémunéré',
  },
  {
    code: 'MALADIE',
    family: 'absence',
    label: 'Incapacité de travail (maladie, accident privé)',
    unit: 'days',
    source: 'Manager / RH',
    mappingHint: 'Maladie : le secrétariat détermine salaire garanti ou mutuelle selon la date de début et le statut',
    proof: 'Certificat médical (selon règles en vigueur)',
    absenceType: 'sick',
  },
  {
    code: 'ACC_TRAV',
    family: 'absence',
    label: 'Accident du travail ou sur le chemin du travail',
    unit: 'days',
    source: 'RH',
    mappingHint: 'Accident du travail (assureur-loi)',
    proof: 'Déclaration d\'accident',
    absenceType: 'work_accident',
  },
  {
    code: 'PETIT_CHOM',
    family: 'absence',
    label: 'Petit chômage (mariage, décès, déménagement…) + motif',
    unit: 'days',
    source: 'Demande + validation',
    mappingHint: 'Congé de circonstance rémunéré',
    proof: 'Selon le motif',
    requiresReason: true,
    absenceType: 'family_leave',
  },
  {
    code: 'CONGE_NAISS',
    family: 'absence',
    label: 'Congé de naissance',
    unit: 'days',
    source: 'RH',
    mappingHint: 'Congé de naissance (rémunéré par l\'employeur puis par la mutuelle)',
    proof: 'Acte de naissance',
  },
  {
    code: 'CHOM_TEMP',
    family: 'absence',
    label: 'Chômage temporaire + motif (économique, force majeure, intempéries)',
    unit: 'days',
    source: 'RH',
    mappingHint: 'Chômage temporaire (le secrétariat fait souvent la déclaration ONEM)',
    proof: 'Notification ONEM',
    requiresReason: true,
  },
  {
    code: 'ABS_NON_REM',
    family: 'absence',
    label: 'Absence justifiée non rémunérée + motif (raison impérieuse, congé sans solde…)',
    unit: 'hours_or_days',
    source: 'Manager',
    mappingHint: 'Absence autorisée non payée (impact sur assimilations vacances)',
    proof: 'Selon le motif',
    requiresReason: true,
    absenceType: 'unpaid_leave',
  },
  {
    code: 'ABS_INJ',
    family: 'absence',
    label: 'Absence injustifiée',
    unit: 'hours_or_days',
    source: 'Manager',
    mappingHint: 'Absence injustifiée non payée',
  },
];

export const PAY_CODES = new Set(PAY_CODE_CATALOG.map((c) => c.code));

// Un même code CheckIn peut viser une rubrique différente selon le statut du
// travailleur (spec, « Règles de mapping ») : `all` = toutes les catégories,
// sinon une surcharge pour une catégorie précise.
export const PAY_CODE_STATUSES = ['all', 'blue_collar', 'white_collar', 'student', 'flexi_job'] as const;
export type PayCodeStatus = (typeof PAY_CODE_STATUSES)[number];

// Unité attendue dans le fichier d'import du secrétariat : 7,50 h, 7:30 ou
// des jours selon les secrétariats.
export const PAY_CODE_EXPORT_UNITS = ['hours_decimal', 'hours_hhmm', 'days'] as const;
export type PayCodeExportUnit = (typeof PAY_CODE_EXPORT_UNITS)[number];

export function defaultExportUnit(unit: PayCodeUnit): PayCodeExportUnit {
  return unit === 'days' ? 'days' : 'hours_decimal';
}
