// Types partagés entre backend, checkin-mobile, checkin-pos et web-manager.
// Reflètent le schéma Prisma — à garder synchronisé manuellement pour l'instant
// (on pourra générer ce fichier automatiquement depuis Prisma plus tard si besoin).

export type UserRole = 'admin' | 'manager' | 'employee';
export type UserStatus = 'active' | 'invited' | 'disabled';
export type ShiftStatus = 'draft' | 'published' | 'cancelled';

// Public d'un créneau libre sur le marché : 'site' = employés du magasin du
// shift (défaut), sinon choisi par le manager.
export type MarketScope = 'site' | 'all_sites' | 'sites' | 'employees';

export interface ProposeShiftOnMarketPayload {
  scope: MarketScope;
  siteIds?: string[]; // requis pour 'sites'
  userIds?: string[]; // requis pour 'employees'
}
export type AssignmentStatus =
  | 'assigned'
  | 'offered'
  | 'swap_pending'
  | 'confirmed'
  | 'cancelled';
export type OfferStatus = 'open' | 'accepted' | 'approved' | 'rejected' | 'expired';
export type TimeEntryType = 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
export type TimeEntrySource =
  | 'qr_scan_own_phone'
  | 'badge_scan'
  | 'pin_code'
  | 'gps'
  | 'manual_by_manager';

export interface Company {
  id: string;
  name: string;
  plan: string;
  gpsClockInEnabled: boolean;
  // Pointage depuis l'app mobile (QR rotatif + GPS) — désactivé, l'onglet
  // Pointage disparaît de checkin-mobile.
  mobileClockInEnabled: boolean;
  // Commission paritaire ("302", "201"…) : règles de conformité du planning.
  jointCommittee?: string | null;
  // Création des horaires : libre, ou seulement d'après les besoins de l'admin.
  planningMode?: PlanningMode;
  // Collègues de shift affichés dans l'app mobile.
  coworkersVisible: boolean;
  createdAt: string;
}

export type PlanningMode = 'free' | 'needs';

// ---- Collègues de shift (checkin-mobile, Planning) ----
export interface ShiftCoworker {
  userId: string;
  firstName: string;
  lastName: string;
  roleNeeded: string | null;
  startsAt: string;
  endsAt: string;
}

export interface MyCoworkers {
  // false : l'entreprise a coupé l'affichage des collègues.
  enabled: boolean;
  shifts: { shiftId: string; coworkers: ShiftCoworker[] }[];
}

// ---- Besoins journaliers en personnel (page Besoins, admin) ----
// Heures locales du site ; fin avant début = shift de nuit.
export interface StaffingNeedLine {
  startTime: string; // "HH:mm"
  endTime: string;
  roleNeeded: string | null;
  count: number;
}

export interface SiteStaffingNeeds {
  // Semaine type, lundi = 0.
  weekly: { dayOfWeek: number; needs: StaffingNeedLine[] }[];
  // Exceptions par date (liste vide = jour fermé).
  dates: { date: string; needs: StaffingNeedLine[] }[];
}

// Absences (décision #42) : maladie/accident encodés par un manager,
// congés demandés par l'employé puis validés. Journées entières, dates
// locales incluses ("YYYY-MM-DD" côté API).
export type AbsenceType =
  | 'sick'
  | 'work_accident'
  | 'annual_leave'
  | 'family_leave'
  | 'unpaid_leave'
  | 'training'
  | 'other';

export type AbsenceStatus = 'requested' | 'approved' | 'rejected' | 'cancelled';

export interface Absence {
  id: string;
  userId: string;
  type: AbsenceType;
  status: AbsenceStatus;
  startDate: string; // ISO, minuit UTC de la date locale
  endDate: string;
  note: string | null;
  certificateReceived: boolean;
  requestedBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  user?: { id: string; firstName: string; lastName: string; siteId: string | null };
}

export interface CreateAbsencePayload {
  userId?: string;
  type: AbsenceType;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  note?: string;
}

export interface UpdateAbsencePayload {
  type?: AbsenceType;
  startDate?: string;
  endDate?: string;
  note?: string;
  certificateReceived?: boolean;
}

// Shift déjà planifié pendant une absence : à couvrir.
export interface AbsenceAffectedShift {
  id: string;
  siteId: string;
  siteName: string;
  startsAt: string;
  endsAt: string;
  status: ShiftStatus;
  roleNeeded: string | null;
}

// Codes de paie (décision #43) : codes de prestation CheckIn et leur
// correspondance chez le secrétariat social de l'entreprise.
export type PayCodeFamily = 'worked' | 'supplement' | 'absence';

export type PayCodeUnit = 'hours' | 'days' | 'hours_or_days';
// 'all' = toutes les catégories ; sinon surcharge pour une catégorie.
export type PayCodeStatus = 'all' | 'blue_collar' | 'white_collar' | 'student' | 'flexi_job';
export type PayCodeExportUnit = 'hours_decimal' | 'hours_hhmm' | 'days';

export interface PayCodeDefinition {
  code: string;
  family: PayCodeFamily;
  label: string;
  unit: PayCodeUnit;
  source: string;
  // Rubrique à chercher chez le secrétariat social.
  mappingHint: string;
  proof?: string;
  requiresReason?: boolean;
  jointCommittee?: string;
  absenceType?: AbsenceType;
}

export interface PayCodeMapping {
  code: string;
  status: PayCodeStatus;
  externalCode: string;
  externalLabel: string | null;
  exportUnit: PayCodeExportUnit;
  updatedAt: string;
}

export interface PayCodesSettings {
  catalog: PayCodeDefinition[];
  mappings: PayCodeMapping[];
  // Import par IA disponible sur ce serveur (clé configurée).
  aiAvailable: boolean;
}

export interface SavePayCodesPayload {
  mappings: {
    code: string;
    status?: PayCodeStatus;
    externalCode: string;
    externalLabel?: string | null;
    exportUnit?: PayCodeExportUnit;
  }[];
  aiVerified?: boolean;
}

export type PayCodeConfidence = 'high' | 'medium' | 'low' | 'none';

export interface PayCodeSuggestionResult {
  suggestions: {
    code: string;
    externalCode: string | null;
    externalLabel: string | null;
    confidence: PayCodeConfidence;
    reason: string;
  }[];
  unusedExternalCodes: { code: string; label: string | null }[];
}

// Prestations (décision #44) : heures (ou jours) par code de paie et par
// jour, calculées depuis le pointage, corrigées et validées par le manager.
export type WorkEntryStatus = 'draft' | 'validated' | 'dismissed';

export interface WorkEntry {
  id: string;
  userId: string;
  siteId: string | null;
  date: string; // ISO, minuit UTC de la date locale
  code: string;
  quantity: number;
  unit: 'hours' | 'days';
  reason: string | null;
  origin: 'computed' | 'manual';
  status: WorkEntryStatus;
  sourceKey: string | null;
  meta: { workedMinutes?: number; plannedMinutes?: number; overtimeMinutes?: number; noShift?: boolean; fromAbsence?: boolean } | null;
  validatedBy: string | null;
  validatedAt: string | null;
  user?: {
    id: string;
    firstName: string;
    lastName: string;
    siteId: string | null;
    contractType: ContractType | null;
    payrollStatus: PayrollStatus | null;
  };
}

export type WorkEntryAnomalyKind =
  | 'missing_clock_out'
  | 'shift_without_clock_in'
  | 'clock_in_without_shift'
  | 'overtime_possible';

export interface WorkEntryAnomaly {
  key: string;
  kind: WorkEntryAnomalyKind;
  userId: string;
  name: string;
  siteId: string;
  siteName: string;
  date: string;
  detail: string;
  shiftId?: string;
  workedMinutes?: number;
  plannedMinutes?: number;
  // Horaire prévu (HH:mm, heure du site) et arrivée pointée : pré-remplissent
  // la régularisation.
  plannedStart?: string;
  plannedEnd?: string;
  clockInAt?: string;
  // Marquée « traitée » par un manager : ne bloque plus la clôture.
  acknowledged?: { comment: string; by: string; at: string };
}

// Période de paie (décision #45) : un mois par entreprise.
export type PayPeriodStatus = 'open' | 'in_review' | 'closed' | 'reopened';

// Période de paie d'UN magasin (la clôture se fait par magasin).
export interface PayPeriod {
  month: string; // "2026-11"
  siteId: string;
  siteName: string;
  from: string;
  to: string;
  status: PayPeriodStatus;
  ended: boolean;
  closedBy: string | null;
  closedAt: string | null;
  reopenedBy: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  // Ce qui empêche la clôture de ce magasin (null pour un mois clôturé ou à
  // venir).
  checklist: {
    drafts: number;
    notComputed: number;
    openAnomalies: number;
    // Prestations sans magasin ce mois-là : elles bloquent tous les magasins.
    unassigned: { count: number; employees: string[] } | null;
  } | null;
}

export interface WorkEntryAudit {
  id: string;
  workEntryId: string;
  action: 'create' | 'update' | 'validate' | 'unvalidate' | 'dismiss' | 'delete';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  by: string;
  at: string;
  comment: string | null;
}

export interface CreateWorkEntryPayload {
  userId: string;
  siteId?: string;
  date: string;
  code: string;
  quantity: number;
  unit: 'hours' | 'days';
  reason?: string;
  comment: string;
}

export interface UpdateWorkEntryPayload {
  code?: string;
  quantity?: number;
  unit?: 'hours' | 'days';
  reason?: string;
  comment: string;
}

// Export vers le secrétariat social (décision #46).
export interface PayrollExportSummary {
  id: string;
  siteId: string | null;
  month: string;
  format: string;
  fileName: string;
  fileHash: string;
  rowCount: number;
  isCorrection: boolean;
  createdBy: string;
  createdAt: string;
}

export interface PayrollExportPreview {
  month: string;
  siteId: string;
  siteName: string;
  periodStatus: PayPeriodStatus;
  rowCount: number;
  // Premières lignes, colonnes de la spec (matricule … motif).
  rows: string[][];
  issues: {
    unmappedCodes: { code: string; status: string; employees: string[] }[];
    missingPayrollIds: { userId: string; name: string }[];
    unitMismatches: { code: string; entryUnit: string; exportUnit: string }[];
  };
  blocking: boolean;
  exports: PayrollExportSummary[];
}

// Tableau de bord d'accueil de web-manager (GET /dashboard).
export interface DashboardPerson {
  userId: string;
  name: string;
}

export interface ManagerDashboard {
  generatedAt: string;
  // workSource 'schedule' = magasin sans pointage : pas de retards suivis.
  sites: { id: string; name: string; workSource: WorkSource }[];
  planningMode: PlanningMode;
  today: {
    date: string; // YYYY-MM-DD
    present: number;
    onBreak: number;
    expectedLater: number;
    late: (DashboardPerson & { shiftId: string; siteName: string; startsAt: string; endsAt: string; minutesLate: number })[];
    missingClockOut: (DashboardPerson & { siteName: string; since: string })[];
    absent: (DashboardPerson & { type: AbsenceType; until: string })[];
    openShifts: { date: string; shiftId: string; siteName: string; startsAt: string; endsAt: string; roleNeeded: string | null }[];
    openShiftsToday: number;
    openShiftsTomorrow: number;
    // Mode « selon les besoins » seulement.
    needs: { today: { wanted: number; covered: number }; tomorrow: { wanted: number; covered: number } } | null;
    // Tablettes de pointage muettes depuis plus de 10 min (décision #54).
    devicesOffline: { deviceId: string; label: string; siteName: string; lastSeenAt: string }[];
  };
  toHandle: {
    approvals: number;
    swapsWithoutCandidate: number;
    draftsThisWeek: number;
    draftsNextWeek: number;
    compliance: {
      errors: number;
      warnings: number;
      items: (DashboardPerson & { severity: 'error' | 'warning'; date: string; message: string })[];
    };
    urgentOpenShifts: number;
    absenceRequests: number;
    shiftsToCover: { shiftId: string; userId: string; name: string; siteName: string; startsAt: string; endsAt: string }[];
  };
  week: {
    weekStart: string;
    days: { date: string; plannedMinutes: number; workedMinutes: number; openShifts: number; missingNeeds: number | null }[];
    employees: (DashboardPerson & {
      contractType: ContractType | null;
      contractMinutes: number | null;
      plannedMinutes: number;
      workedMinutes: number;
      overContract: boolean;
    })[];
    unavailabilities: { date: string; people: (DashboardPerson & { label: string })[] }[];
  };
}

export interface ResolvedStaffingDay {
  date: string; // YYYY-MM-DD
  source: 'weekly' | 'date';
  needs: StaffingNeedLine[];
}

// Périmètre magasins de l'utilisateur connecté (manager limité à certains
// magasins, ou tous).
export interface SiteScope {
  allSites: boolean;
  siteIds: string[];
}

// Réglages de pointage résolus pour l'utilisateur connecté (surcharge
// individuelle > réglage entreprise ; GPS jamais actif sans pointage mobile).
export interface ClockInSettings {
  mobileClockInEnabled: boolean;
  gpsClockInEnabled: boolean;
}

export interface Site {
  id: string;
  companyId: string;
  name: string;
  address?: string;
  geoLat?: number;
  geoLng?: number;
  timezone: string;
  // Commission paritaire propre au site — null = celle de l'entreprise.
  jointCommittee?: string | null;
  // Source des prestations : pointage (défaut) ou horaire publié.
  workSource?: WorkSource;
}

export type WorkSource = 'clock' | 'schedule';

export interface User {
  id: string;
  companyId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  status: UserStatus;
  // null = suit le réglage entreprise par défaut (Company.gpsClockInEnabled),
  // true/false = surcharge individuelle explicite.
  gpsClockInEnabled?: boolean | null;
  // Même principe pour le pointage depuis l'app mobile.
  mobileClockInEnabled?: boolean | null;
  // Magasins gérés par un manager — vide = tous les magasins.
  managedSites?: { siteId: string }[];
  // Site de rattachement, optionnel — null = pas encore assigné, reste
  // visible sur tous les sites de la grille planning (voir CLAUDE.md
  // décision #25).
  siteId?: string | null;
  // Contrat — contrôles de conformité du planning (null = non renseigné).
  contractType?: ContractType | null;
  // Codes de paie (décision #43) : ouvrier / employé, matricule chez le
  // secrétariat social.
  payrollStatus?: PayrollStatus | null;
  externalPayrollId?: string | null;
  weeklyContractHours?: number | null;
  birthDate?: string | null; // "YYYY-MM-DD…"
  // pas de pinCodeHash exposé côté client par défaut
}

export type ContractType = 'full_time' | 'part_time' | 'student' | 'flexi_job';
export type PayrollStatus = 'blue_collar' | 'white_collar';

// ---- Conformité du planning au droit du travail belge (GET /compliance) ----
// Avertissements, jamais bloquants. `error` = interdit sans dérogation
// spécifique, `warning` = à vérifier, `info` = rappel.
export type ComplianceSeverity = 'error' | 'warning' | 'info';

export interface ComplianceViolation {
  ruleId: string;
  severity: ComplianceSeverity;
  userId: string;
  shiftIds: string[];
  date: string; // jour local (YYYY-MM-DD), ou lundi de la semaine
  message: string;
  legalRef: string;
  // La valeur sectorielle utilisée reste à faire valider.
  toValidate?: boolean;
}

export interface ComplianceReport {
  violations: ComplianceViolation[];
  // Employés planifiés sans contrat renseigné (contrôlés comme temps plein majeur).
  missingContract: string[];
}

export interface JointCommittee {
  code: string;
  label: string;
  toValidate: string[];
  sources: string[];
}

export interface TimeEntry {
  id: string;
  userId: string;
  siteId: string;
  deviceId?: string;
  type: TimeEntryType;
  timestamp: string;
  source: TimeEntrySource;
  isEdited: boolean;
  editReason?: string;
  // Pointage saisi par un manager pour en corriger un autre (décision #52).
  isCorrection?: boolean;
  // Fait sur la tablette hors connexion, envoyé plus tard (décision #53).
  capturedOffline?: boolean;
}

// Une journée de pointages d'un employé, avec la couche de corrections
// (GET /time-entries/day, managers).
export interface TimeEntryDayItem {
  id: string;
  type: TimeEntryType;
  timestamp: string;
  source: TimeEntrySource;
  // Pointage du lendemain (départ d'un shift de nuit).
  nextDay: boolean;
  deviceLabel: string | null;
  createdByName: string | null;
  creationReason: string | null;
  recordedAt: string;
  // Fait sur la tablette hors connexion : recordedAt = réception, plus tard
  // que l'heure du pointage (décision #53).
  capturedOffline: boolean;
  // Ce pointage corrige celui-ci.
  replacesEntryId: string | null;
  // Ce pointage ne compte plus : écarté, ou remplacé par replacementEntryId.
  correction: {
    kind: 'void' | 'replace';
    reason: string;
    replacementEntryId: string | null;
    byName: string | null;
    at: string;
  } | null;
}

export interface TimeEntryDay {
  timezone: string;
  date: string;
  entries: TimeEntryDayItem[];
}

export interface Shift {
  id: string;
  siteId: string;
  startsAt: string;
  endsAt: string;
  roleNeeded?: string;
  status: ShiftStatus;
  marketScope?: MarketScope;
  marketSiteIds?: string[];
  marketUserIds?: string[];
  assignments?: ShiftAssignment[];
}

export interface ShiftAssignment {
  id: string;
  shiftId: string;
  userId: string;
  status: AssignmentStatus;
  // Obtenu sur le Shift market (créneau libre publié ou échange validé).
  fromMarket?: boolean;
  offers?: ShiftOffer[];
}

export interface ShiftOffer {
  id: string;
  shiftAssignmentId: string;
  offeredBy: string;
  acceptedBy?: string;
  status: OfferStatus;
  requiresManagerApproval: boolean;
}

// Un collègue candidat sur une offre encore ouverte — plusieurs candidatures
// possibles par offre, le manager choisit laquelle approuver.
export interface ShiftOfferCandidate {
  id: string;
  offerId: string;
  userId: string;
  createdAt: string;
}

// ---- GET /shift-offers : Marché de shifts ----
// Deux sortes d'entrées :
// - 'swap' : un collègue cède son shift assigné (ShiftOffer) ;
// - 'open_shift' : un shift publié resté sans titulaire (ligne « Shifts
//   disponibles » du planning), du magasin de l'appelant.
// Les deux se candidatent et se valident de la même façon côté écran ; le
// client API choisit la bonne route selon `kind` (applyToMarketEntry, etc.).
export type MarketEntryKind = 'swap' | 'open_shift';

export interface OpenShiftOffer {
  kind: MarketEntryKind;
  id: string; // 'swap' : id de l'offre ; 'open_shift' : id du shift
  shiftId: string;
  shift: Shift;
  offeredBy: string | null; // employé qui cède le shift — null pour 'open_shift'
  createdAt: string | null; // date de l'offre — null pour 'open_shift'
  hasApplied: boolean; // l'appelant a déjà candidaté sur cette entrée
}

// ---- GET /shift-offers/pending : page "Échanges à valider" (web-manager) ----
// 'swap' : toutes les offres ouvertes, même sans candidat ; 'open_shift' :
// seulement les créneaux libres qui ont au moins un candidat.
export interface PendingShiftOffer {
  kind: MarketEntryKind;
  id: string;
  shiftId: string;
  shift: Shift;
  offeredBy: string | null;
  // Échange : date de l'offre ; créneau libre : première candidature (null
  // s'il n'y en a pas encore).
  createdAt: string | null;
  candidates: ShiftOfferCandidate[];
}

export interface Availability {
  id: string;
  userId: string;
  dayOfWeek?: number;
  specificDate?: string;
  startTime: string;
  endTime: string;
  isAvailable: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends AuthTokens {
  user: User;
}

// ---- checkin-pos : le device s'authentifie lui-même, pas un utilisateur ----

export interface DeviceAuthResponse {
  deviceToken: string;
  siteId: string;
  deviceLabel: string;
}

// ---- Tablettes de pointage, vues du web-manager (GET /site-devices) ----
// Jamais de qrSecret dans la liste.
export interface SiteDevice {
  id: string;
  siteId: string;
  deviceLabel: string;
  qrRotatedAt: string;
  lastSeenAt: string | null;
}

// POST /site-devices et POST /site-devices/:id/rotate-secret : seul moment où
// le secret est renvoyé, pour afficher le QR d'appairage
// (JSON `{ deviceId, qrSecret }`, lu par checkin-pos).
export interface SiteDeviceWithSecret extends SiteDevice {
  qrSecret: string;
}

// ---- checkin-pos : annuaire du kiosk (GET /site-devices/employees) — l'employé
// choisit son nom puis tape son PIN, comme un login classique ----
export interface KioskEmployee {
  id: string;
  firstName: string;
  lastName: string;
}

// GET /users/:id/pin, GET /users/me/pin, POST /users/:id/pin/regenerate —
// null = compte sans PIN consultable (à régénérer).
export interface UserPin {
  pin: string | null;
}

export interface DeviceTimeEntryResult extends TimeEntry {
  employee: { firstName: string; lastName: string };
}

// Pointage de la tablette mis en file pendant une coupure réseau, envoyé à
// son retour (POST /time-entries/device/offline, décision #53). Les heures
// sont celles de la tablette : le serveur n'en garde que l'écart.
export type OfflineTimeEntryPayload = {
  clientEntryId: string;
  capturedAt: string;
  sentAt: string;
} & ({ method: 'qr'; payload: string } | { method: 'pin'; userId: string; pin: string });

// Un refus (PIN faux, QR expiré…) n'est pas une erreur HTTP : le pointage
// sort de la file dans les deux cas, l'employé est prévenu par notification.
export type OfflineSyncResult =
  | { status: 'accepted'; entry: DeviceTimeEntryResult }
  | { status: 'rejected'; reason: string };

// ---- checkin-mobile : QR rotatif (TOTP) affiché par le téléphone de
// l'employé et scanné par checkin-pos — voir RotatingQrService côté backend ----

export interface RotatingQrCode {
  payload: string; // à passer tel quel dans le QR ; encode { userId, code }
  validUntil: string;
}

// ---- GET /geocoding/search, GET /geocoding/reverse (managers/admins) ----

export interface GeocodeCandidate {
  label: string;
  lat: number;
  lng: number;
}

// ---- GET /sites/:id/presence (managers/admins uniquement) ----

// 'left' = a pointé aujourd'hui mais est reparti (dernier pointage clock_out).
export type PresenceStatus = 'present' | 'on_break' | 'left';

export interface PresenceTimeEntry {
  type: TimeEntryType;
  timestamp: string;
  source: TimeEntrySource;
}

export interface PresentEmployee {
  id: string;
  firstName: string;
  lastName: string;
  status: PresenceStatus;
  // Dernier clock_in (début de la session en cours, ou de la dernière).
  since: string;
  // Début de la pause en cours, null si status !== 'on_break'.
  breakSince: string | null;
  // Arrivée restée ouverte trop longtemps (départ oublié) : status 'left',
  // à corriger par un pointage manuel.
  missingClockOut?: boolean;
  // Pointages de la journée (jour civil du site), ordre chronologique — inclut
  // l'arrivée de la veille si la session était encore ouverte à minuit.
  entries: PresenceTimeEntry[];
  source: TimeEntrySource;
  geoLat: number | null;
  geoLng: number | null;
  // null si source !== 'gps', ou si le site n'a pas de coordonnées déclarées.
  distanceFromSiteMeters: number | null;
}

// Notification de la cloche (checkin-mobile). Titre et texte sont rédigés
// par le backend à l'envoi, en français, prêts à afficher.
export type NotificationType =
  | 'shift_assigned'
  | 'application_accepted'
  | 'shift_available'
  | 'absence_approved'
  | 'absence_rejected'
  | 'offline_clock_rejected'
  | 'device_offline'
  | 'device_online';

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  shiftId: string | null;
  // « Nouveaux shifts » regroupés par semaine ISO ("2026-W47") : nombre de
  // shifts que résume la notification (1 pour les autres types).
  groupKey: string | null;
  groupCount: number;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  // Les 50 plus récentes.
  items: AppNotification[];
  unreadCount: number;
}
