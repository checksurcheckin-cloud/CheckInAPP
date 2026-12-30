import type {
  SiteScope,
  ClockInSettings,
  MyCoworkers,
  AuthResponse,
  Availability,
  Company,
  DeviceAuthResponse,
  DeviceTimeEntryResult,
  OfflineSyncResult,
  OfflineTimeEntryPayload,
  KioskEmployee,
  NotificationList,
  UserPin,
  GeocodeCandidate,
  OpenShiftOffer,
  PendingShiftOffer,
  PresentEmployee,
  RotatingQrCode,
  Shift,
  ProposeShiftOnMarketPayload,
  ShiftAssignment,
  ShiftOffer,
  ShiftOfferCandidate,
  Site,
  TimeEntry,
  TimeEntryDay,
  TimeEntryType,
  User,
  ComplianceReport,
  ComplianceViolation,
  ContractType,
  JointCommittee,
  PlanningMode,
  ResolvedStaffingDay,
  ManagerDashboard,
  PayrollExportPreview,
  PayrollExportSummary,
  PayPeriod,
  WorkEntry,
  WorkEntryAnomaly,
  WorkEntryAudit,
  CreateWorkEntryPayload,
  UpdateWorkEntryPayload,
  PayCodeDefinition,
  PayrollStatus,
  PayCodesSettings,
  PayCodeSuggestionResult,
  SavePayCodesPayload,
  Absence,
  AbsenceAffectedShift,
  AbsenceStatus,
  CreateAbsencePayload,
  UpdateAbsencePayload,
  ShiftStatus,
  SiteStaffingNeeds,
  StaffingNeedLine,
  SiteDevice,
  SiteDeviceWithSecret,
} from '@horaires/shared-types';

export { connectRealtime } from './realtime';
export type { Socket } from './realtime';

// Client HTTP typé partagé par checkin-mobile, checkin-pos et web-manager.
// But : écrire la logique d'appel API (gestion du token, des erreurs) une
// seule fois plutôt que de la dupliquer dans les 3 apps.

// Porte le status HTTP pour que les appelants distinguent un vrai rejet
// (401/403 → identifiants invalides) d'un souci réseau (à réessayer).
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// React Native n'a pas toujours URLSearchParams disponible selon la version —
// on construit la query string à la main plutôt que d'en dépendre.
function toQueryString(params?: Record<string, string | undefined>): string {
  if (!params) return '';
  const pairs = Object.entries(params)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

interface ApiClientOptions {
  baseUrl: string;
  getAccessToken?: () => string | null;
  onUnauthorized?: () => void; // ex: rediriger vers le login si le token a expiré
  // Abandonne une requête restée sans réponse (réseau qui ne répond plus) :
  // la tablette met alors le pointage en file au lieu d'attendre.
  timeoutMs?: number;
}

// Pas de réponse du serveur (réseau coupé, délai dépassé) — à distinguer
// d'ApiError, où le serveur a répondu.
export function isNetworkError(err: unknown): boolean {
  return !(err instanceof ApiError);
}

export class ApiClient {
  private baseUrl: string;
  private getAccessToken?: () => string | null;
  private onUnauthorized?: () => void;
  private timeoutMs?: number;

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl;
    this.getAccessToken = options.getAccessToken;
    this.onUnauthorized = options.onUnauthorized;
    this.timeoutMs = options.timeoutMs;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = this.getAccessToken?.();
    // Envoi de fichier : le navigateur pose lui-même le Content-Type
    // multipart (avec sa frontière).
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;

    const controller = this.timeoutMs ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(isForm ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: isForm ? (body as FormData) : body ? JSON.stringify(body) : undefined,
        signal: controller?.signal,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (res.status === 401) {
      this.onUnauthorized?.();
    }

    if (!res.ok) {
      const errorBody = await res.json().catch(() => ({}));
      throw new ApiError(errorBody.message ?? `Erreur API (${res.status})`, res.status);
    }

    // 204 (ex: DELETE /shifts/:id) n'a pas de corps — res.json() lèverait une
    // erreur de parsing sur une réponse vide et empêcherait tout code après
    // l'appel de s'exécuter (ex: le rechargement de la liste après suppression).
    if (res.status === 204) {
      return undefined as T;
    }

    return res.json() as Promise<T>;
  }

  // ---- Auth ----
  login(email: string, password: string) {
    return this.request<AuthResponse>('POST', '/auth/login', { email, password });
  }

  register(payload: {
    companyName: string;
    email: string;
    password: string;
    firstName: string;
    lastName: string;
  }) {
    return this.request<AuthResponse>('POST', '/auth/register', payload);
  }

  refresh(refreshToken: string) {
    return this.request<AuthResponse>('POST', '/auth/refresh', { refreshToken });
  }

  // Envoie un lien pour choisir un nouveau mot de passe (ou renvoie
  // l'invitation d'un compte jamais activé). Même réponse que l'adresse
  // existe ou non.
  requestPasswordReset(email: string) {
    return this.request<{ ok: true }>('POST', '/auth/forgot-password', { email });
  }

  // ---- Device (checkin-pos) — pas d'utilisateur connecté, le device
  // s'authentifie lui-même avec son qrSecret ----
  authenticateDevice(deviceId: string, qrSecret: string) {
    return this.request<DeviceAuthResponse>('POST', '/site-devices/authenticate', {
      deviceId,
      qrSecret,
    });
  }

  // L'employé choisit son nom (getKioskEmployees) puis tape son PIN, comme au
  // pointage par PIN.
  enrollBadge(userId: string, pin: string, badgeCode: string) {
    return this.request<{ id: string; firstName: string; lastName: string; badgeCode: string }>(
      'POST',
      '/site-devices/enroll-badge',
      { userId, pin, badgeCode },
    );
  }

  // Pas de `type` à fournir : le serveur bascule automatiquement
  // clock_in/clock_out selon le dernier pointage de l'employé sur ce site.
  clockInWithBadge(badgeCode: string) {
    return this.request<DeviceTimeEntryResult>('POST', '/time-entries/device', {
      source: 'badge_scan',
      badgeCode,
    });
  }

  // Annuaire du kiosk : l'employé choisit son nom avant de taper son PIN.
  // Signal de vie de la tablette (401 = code d'appairage changé).
  pingDevice() {
    return this.request<{ deviceId: string; siteId: string }>('GET', '/site-devices/me');
  }

  getKioskEmployees() {
    return this.request<KioskEmployee[]>('GET', '/site-devices/employees');
  }

  // ---- Tablettes de pointage (web-manager, admin/manager) ----
  getSiteDevices(siteId?: string) {
    const query = siteId ? `?siteId=${encodeURIComponent(siteId)}` : '';
    return this.request<SiteDevice[]>('GET', `/site-devices${query}`);
  }

  createSiteDevice(siteId: string, deviceLabel: string) {
    return this.request<SiteDeviceWithSecret>('POST', '/site-devices', { siteId, deviceLabel });
  }

  rotateSiteDeviceSecret(id: string) {
    return this.request<SiteDeviceWithSecret>('POST', `/site-devices/${id}/rotate-secret`);
  }

  // clientEntryId : identifiant choisi par la tablette, pour qu'un renvoi du
  // même pointage ne l'enregistre jamais deux fois (décision #53).
  clockInWithPin(userId: string, pin: string, clientEntryId?: string) {
    return this.request<DeviceTimeEntryResult>('POST', '/time-entries/device', {
      source: 'pin_code',
      userId,
      pin,
      clientEntryId,
    });
  }

  // Pointage fait hors connexion, envoyé au retour du réseau (décision #53).
  syncOfflineTimeEntry(entry: OfflineTimeEntryPayload) {
    return this.request<OfflineSyncResult>('POST', '/time-entries/device/offline', entry);
  }

  // QR rotatif (TOTP) affiché par le téléphone de l'employé, scanné par la
  // tablette — `payload` est la chaîne brute lue par la caméra, transmise
  // telle quelle (décodée et vérifiée côté serveur).
  scanRotatingQr(payload: string, clientEntryId?: string) {
    return this.request<DeviceTimeEntryResult>('POST', '/time-entries/scan-rotating-qr', {
      payload,
      clientEntryId,
    });
  }

  // ---- Entreprise ----
  getMyCompany() {
    return this.request<Company>('GET', '/companies/me');
  }

  // Réglages de pointage par défaut de l'entreprise (admin uniquement) — un
  // champ omis reste inchangé.
  updateCompanySettings(payload: {
    gpsClockInEnabled?: boolean;
    mobileClockInEnabled?: boolean;
    jointCommittee?: string | null;
    planningMode?: PlanningMode;
    coworkersVisible?: boolean;
  }) {
    return this.request<Company>('PATCH', '/companies/me/settings', payload);
  }

  // ---- Sites ----
  getSites() {
    return this.request<Site[]>('GET', '/sites');
  }

  createSite(payload: {
    name: string;
    address?: string;
    geoLat?: number;
    geoLng?: number;
    timezone?: string;
    jointCommittee?: string | null;
    workSource?: 'clock' | 'schedule';
  }) {
    return this.request<Site>('POST', '/sites', payload);
  }

  updateSite(
    siteId: string,
    payload: Partial<{
      name: string;
      address: string;
      geoLat: number;
      geoLng: number;
      timezone: string;
      jointCommittee: string | null;
      workSource: 'clock' | 'schedule';
    }>,
  ) {
    return this.request<Site>('PATCH', `/sites/${siteId}`, payload);
  }

  deleteSite(siteId: string) {
    return this.request<void>('DELETE', `/sites/${siteId}`);
  }

  // ---- Géocodage (managers/admins) ----
  // Adresse -> liste de coordonnées candidates, pour remplir la fiche d'un site.
  geocodeSearch(query: string) {
    return this.request<GeocodeCandidate[]>('GET', `/geocoding/search${toQueryString({ query })}`);
  }

  // Coordonnées -> adresse lisible, pour l'écran Présence quand le site n'a
  // pas de coordonnées enregistrées (fallback : coordonnées brutes affichées
  // telles quelles si le géocodage échoue).
  geocodeReverse(lat: number, lng: number) {
    return this.request<{ label: string | null }>(
      'GET',
      `/geocoding/reverse${toQueryString({ lat: String(lat), lng: String(lng) })}`,
    );
  }

  // ---- Utilisateurs (annuaire de l'entreprise — noms des collègues) ----
  // `siteId` optionnel : ne renvoie que les employés de ce site (plus ceux
  // sans site assigné, plus les managers/admins) — voir CLAUDE.md décision
  // #25. Omis, renvoie toute l'entreprise comme avant.
  getUsers(siteId?: string) {
    return this.request<User[]>('GET', `/users${toQueryString({ siteId })}`);
  }

  // Contrat facultatif, enregistré avec le compte (fenêtre « Ajouter un
  // employé » de web-manager).
  inviteUser(payload: {
    email: string;
    firstName: string;
    lastName: string;
    role?: string;
    siteId?: string;
    contractType?: ContractType;
    weeklyContractHours?: number;
    birthDate?: string;
    payrollStatus?: PayrollStatus;
    externalPayrollId?: string;
  }) {
    return this.request<User & { invitationEmailSent: boolean }>('POST', '/users/invite', payload);
  }

  // Nouveau lien d'invitation par email (l'ancien ne marche plus).
  resendInvitation(userId: string) {
    return this.request<{ emailSent: boolean }>('POST', `/users/${userId}/resend-invitation`);
  }

  // Lien d'invitation à transmettre soi-même (aucun email) ; l'ancien lien
  // ne marche plus.
  getInvitationLink(userId: string) {
    return this.request<{ link: string; expiresAt: string }>('POST', `/users/${userId}/invitation-link`);
  }

  updateUserRole(userId: string, role: string) {
    return this.request<User>('PATCH', `/users/${userId}/role`, { role });
  }

  // Pas encore de flow "accepter l'invitation" — en attendant, un manager
  // peut faire passer un compte `invited` à `active` (ou `disabled`)
  // directement depuis la page Équipe.
  updateUserStatus(userId: string, status: string) {
    return this.request<User>('PATCH', `/users/${userId}/status`, { status });
  }

  regenerateBadge(userId: string) {
    return this.request<User>('POST', `/users/${userId}/badge/regenerate`);
  }

  setUserPin(userId: string, pin: string) {
    return this.request<{ ok: true }>('POST', `/users/${userId}/pin`, { pin });
  }

  // PIN tablette relisible (managers/admins pour leur équipe, l'employé
  // pour lui-même via getMyPin).
  getUserPin(userId: string) {
    return this.request<UserPin>('GET', `/users/${userId}/pin`);
  }

  regenerateUserPin(userId: string) {
    return this.request<UserPin>('POST', `/users/${userId}/pin/regenerate`);
  }

  getMyPin() {
    return this.request<UserPin>('GET', '/users/me/pin');
  }

  // Surcharge individuelle du réglage GPS et/ou site de rattachement —
  // `gpsClockInEnabled: null` remet l'employé sur le réglage entreprise par
  // défaut, `siteId: null` le désassigne de tout site (redevient visible
  // partout, voir décision #25). Un champ omis reste inchangé côté backend.
  updateUserSettings(
    userId: string,
    payload: { gpsClockInEnabled?: boolean | null; mobileClockInEnabled?: boolean | null; siteId?: string | null },
  ) {
    return this.request<User>('PATCH', `/users/${userId}/settings`, payload);
  }

  // Managers/admins uniquement — inclut désormais le mode de pointage et,
  // pour un pointage GPS, la distance par rapport au site.
  getPresence(siteId: string) {
    return this.request<PresentEmployee[]>('GET', `/sites/${siteId}/presence`);
  }

  // ---- Pointage (checkin-mobile — l'employé pointe pour lui-même) ----
  // Sans siteId, le backend déduit le site (dernier pointage, shift en cours,
  // site de rattachement, puis site le plus proche) — plus de choix à faire.
  clockInWithGps(type: string, geoLat: number, geoLng: number, siteId?: string) {
    return this.request<TimeEntry>('POST', '/time-entries/self', {
      source: 'gps',
      ...(siteId ? { siteId } : {}),
      type,
      geoLat,
      geoLng,
    });
  }

  // Magasins que l'utilisateur connecté gère (tous pour un admin ou un
  // manager sans restriction).
  getMyScope() {
    return this.request<SiteScope>('GET', '/users/me/scope');
  }

  // Admin : magasins gérés par un manager ([] = tous les magasins).
  setManagedSites(userId: string, siteIds: string[]) {
    return this.request<User>('PATCH', `/users/${userId}/managed-sites`, { siteIds });
  }

  // Contrat (conformité du planning, codes de paie) ; null efface la valeur.
  updateUserContract(
    userId: string,
    payload: {
      contractType?: ContractType | null;
      weeklyContractHours?: number | null;
      birthDate?: string | null;
      payrollStatus?: PayrollStatus | null;
      externalPayrollId?: string | null;
    },
  ) {
    return this.request<User>('PATCH', `/users/${userId}/contract`, payload);
  }

  // ---- Prestations (admin/manager, décision #44) ----
  getWorkEntryCodes() {
    return this.request<PayCodeDefinition[]>('GET', '/work-entries/codes');
  }

  getWorkEntries(params: { from: string; to: string; siteId?: string; userId?: string }) {
    return this.request<WorkEntry[]>('GET', `/work-entries${toQueryString(params)}`);
  }

  getWorkEntryAnomalies(params: { from: string; to: string; siteId?: string }) {
    return this.request<WorkEntryAnomaly[]>('GET', `/work-entries/anomalies${toQueryString(params)}`);
  }

  // Recalcule les brouillons depuis le pointage et les absences.
  recomputeWorkEntries(range: { from: string; to: string; siteId?: string }) {
    // skippedSites : magasins dont le mois est clôturé, laissés tels quels.
    return this.request<{ created: number; updated: number; removed: number; skippedSites: string[] }>('POST', '/work-entries/recompute', range);
  }

  createWorkEntry(payload: CreateWorkEntryPayload) {
    return this.request<WorkEntry>('POST', '/work-entries', payload);
  }

  updateWorkEntry(id: string, payload: UpdateWorkEntryPayload) {
    return this.request<WorkEntry>('PATCH', `/work-entries/${id}`, payload);
  }

  dismissWorkEntry(id: string, comment: string) {
    return this.request<WorkEntry>('POST', `/work-entries/${id}/dismiss`, { comment });
  }

  validateWorkEntries(ids: string[]) {
    return this.request<{ validated: number }>('POST', '/work-entries/validate', { ids });
  }

  unvalidateWorkEntry(id: string, comment: string) {
    return this.request<WorkEntry>('POST', `/work-entries/${id}/unvalidate`, { comment });
  }

  // Corriger une anomalie de pointage : départ oublié, shift sans pointage
  // (travaillé ou absence injustifiée). Ajoute des pointages manuels tracés,
  // jamais ne modifie l'original, puis recalcule le jour.
  regularizeWorkAnomaly(payload: {
    userId: string;
    siteId: string;
    date: string;
    action: 'clock_out' | 'worked' | 'unjustified';
    clockIn?: string;
    clockOut?: string;
    hours?: number;
    comment: string;
  }) {
    return this.request<{ created: number; updated: number; removed: number }>('POST', '/work-entries/regularize', payload);
  }

  acknowledgeWorkAnomaly(key: string, comment: string, siteId?: string) {
    return this.request<{ key: string }>('POST', '/work-entries/anomalies/ack', { key, comment, ...(siteId ? { siteId } : {}) });
  }

  // ---- Export vers le secrétariat social (admin, décision #46) ----
  getPayrollExportPreview(month: string, siteId: string) {
    return this.request<PayrollExportPreview>('GET', `/payroll-exports/month/${month}/sites/${siteId}`);
  }

  createPayrollExport(month: string, siteId: string) {
    return this.request<PayrollExportSummary & { content: string }>('POST', `/payroll-exports/month/${month}/sites/${siteId}`);
  }

  downloadPayrollExport(id: string) {
    return this.request<{ fileName: string; content: string; fileHash: string }>('GET', `/payroll-exports/${id}/download`);
  }

  // ---- Périodes de paie, par magasin (décision #45) ----
  getPayPeriods(month: string) {
    return this.request<PayPeriod[]>('GET', `/pay-periods/${month}`);
  }

  reviewPayPeriod(month: string, siteId: string) {
    return this.request<PayPeriod>('POST', `/pay-periods/${month}/sites/${siteId}/review`);
  }

  closePayPeriod(month: string, siteId: string) {
    return this.request<PayPeriod>('POST', `/pay-periods/${month}/sites/${siteId}/close`);
  }

  reopenPayPeriod(month: string, siteId: string, comment: string) {
    return this.request<PayPeriod>('POST', `/pay-periods/${month}/sites/${siteId}/reopen`, { comment });
  }

  getWorkEntryHistory(id: string) {
    return this.request<WorkEntryAudit[]>('GET', `/work-entries/${id}/history`);
  }

  // ---- Codes de paie (admin, décision #43) ----
  getPayCodes() {
    return this.request<PayCodesSettings>('GET', '/pay-codes');
  }

  savePayCodes(payload: SavePayCodesPayload) {
    return this.request<PayCodesSettings>('PUT', '/pay-codes', payload);
  }

  // Document du secrétariat social -> propositions de l'IA (rien n'est
  // enregistré).
  suggestPayCodes(file: File | Blob, fileName: string) {
    const form = new FormData();
    form.append('file', file, fileName);
    return this.request<PayCodeSuggestionResult>('POST', '/pay-codes/suggest', form);
  }

  // ---- Absences (décision #42) ----
  // Manager : toute l'entreprise ; employé : les siennes.
  getAbsences(params: { from?: string; to?: string; userId?: string; status?: AbsenceStatus } = {}) {
    return this.request<Absence[]>('GET', `/absences${toQueryString(params)}`);
  }

  // Employé : demande ; manager : encodée et acceptée tout de suite.
  createAbsence(payload: CreateAbsencePayload) {
    return this.request<Absence>('POST', '/absences', payload);
  }

  updateAbsence(id: string, payload: UpdateAbsencePayload) {
    return this.request<Absence>('PATCH', `/absences/${id}`, payload);
  }

  approveAbsence(id: string) {
    return this.request<Absence>('POST', `/absences/${id}/approve`);
  }

  rejectAbsence(id: string) {
    return this.request<Absence>('POST', `/absences/${id}/reject`);
  }

  cancelAbsence(id: string) {
    return this.request<Absence>('POST', `/absences/${id}/cancel`);
  }

  getAbsenceShifts(id: string) {
    return this.request<AbsenceAffectedShift[]>('GET', `/absences/${id}/shifts`);
  }

  // « Tout remettre sur le Shift market ».
  releaseAbsenceShifts(id: string) {
    return this.request<{ released: number; failed: { shiftId: string; reason: string }[] }>(
      'POST',
      `/absences/${id}/release-shifts`,
    );
  }

  // ---- Tableau de bord (web-manager, admin/manager) ----
  // Sans siteId : tous les magasins du périmètre de l'utilisateur.
  getDashboard(siteId?: string | null) {
    return this.request<ManagerDashboard>('GET', `/dashboard${toQueryString(siteId ? { siteId } : {})}`);
  }

  // ---- Besoins journaliers (admin ; lecture des besoins effectifs pour les managers) ----
  getStaffingNeeds(siteId: string) {
    return this.request<SiteStaffingNeeds>('GET', `/staffing-needs${toQueryString({ siteId })}`);
  }

  getResolvedStaffingNeeds(params: { siteId: string; from: string; to: string }) {
    return this.request<ResolvedStaffingDay[]>('GET', `/staffing-needs/resolved${toQueryString(params)}`);
  }

  setWeeklyStaffingNeeds(siteId: string, dayOfWeek: number, needs: StaffingNeedLine[]) {
    return this.request<void>('PUT', '/staffing-needs/weekly', { siteId, dayOfWeek, needs });
  }

  // `needs` vide = jour fermé (exception sans besoin).
  setDateStaffingNeeds(siteId: string, date: string, needs: StaffingNeedLine[]) {
    return this.request<void>('PUT', `/staffing-needs/dates/${date}`, { siteId, needs });
  }

  clearDateStaffingNeeds(siteId: string, date: string) {
    return this.request<void>('DELETE', `/staffing-needs/dates/${date}${toQueryString({ siteId })}`);
  }

  // ---- Conformité du planning (droit du travail belge) ----
  getCompliance(params: { siteId?: string; from: string; to: string }) {
    return this.request<ComplianceReport>('GET', `/compliance${toQueryString(params)}`);
  }

  getJointCommittees() {
    return this.request<JointCommittee[]>('GET', '/compliance/joint-committees');
  }

  // Publication malgré des alertes : tracé dans l'AuditLog.
  // Shift market : alertes que créerait ce shift pour chaque candidat
  // (userId -> alertes), rien n'est enregistré.
  previewCompliance(shiftId: string, userIds: string[]) {
    return this.request<Record<string, ComplianceViolation[]>>('POST', '/compliance/preview', { shiftId, userIds });
  }

  acknowledgeCompliance(payload: {
    shiftIds: string[];
    violations: ComplianceViolation[];
    context?: 'publish' | 'market_approval';
  }) {
    return this.request<void>('POST', '/compliance/acknowledge', payload);
  }

  // Réglages de pointage résolus de l'utilisateur connecté — checkin-mobile
  // masque l'onglet Pointage / le GPS en conséquence.
  getMyClockInSettings() {
    return this.request<ClockInSettings>('GET', '/users/me/clock-in-settings');
  }

  // Génère le QR rotatif de l'employé connecté (nouveau modèle : c'est la
  // tablette qui scanne, voir scanRotatingQr côté device).
  getMyRotatingQr() {
    return this.request<RotatingQrCode>('GET', '/users/me/rotating-qr');
  }

  getMyTimeEntries(params?: { userId?: string; from?: string; to?: string }) {
    return this.request<TimeEntry[]>('GET', `/time-entries${toQueryString(params)}`);
  }

  // ---- Corrections du pointage (managers) : le pointage brut n'est jamais
  // modifié, une correction l'écarte ou le remplace (décision #52).
  getTimeEntryDay(params: { userId: string; siteId: string; date: string }) {
    return this.request<TimeEntryDay>('GET', `/time-entries/day${toQueryString(params)}`);
  }

  correctTimeEntry(id: string, payload: { time: string; nextDay?: boolean; type?: TimeEntryType; reason: string }) {
    return this.request<TimeEntry>('POST', `/time-entries/${id}/correct`, payload);
  }

  voidTimeEntry(id: string, reason: string) {
    return this.request<{ ok: true }>('POST', `/time-entries/${id}/void`, { reason });
  }

  restoreTimeEntry(id: string, reason: string) {
    return this.request<{ ok: true }>('POST', `/time-entries/${id}/restore`, { reason });
  }

  // ---- Shifts ----
  // `mine: true` : uniquement mes shifts publiés, même pour un manager —
  // utilisé par checkin-mobile, identique pour tous les rôles (décision #31).
  getShifts(params?: { siteId?: string; from?: string; to?: string; mine?: boolean }) {
    const { mine, ...rest } = params ?? {};
    return this.request<Shift[]>('GET', `/shifts${toQueryString({ ...rest, mine: mine ? 'true' : undefined })}`);
  }

  // Collègues qui travaillent en même temps que l'appelant, par shift.
  getMyCoworkers(params: { from: string; to: string }) {
    return this.request<MyCoworkers>('GET', `/shifts/coworkers${toQueryString(params)}`);
  }

  // Écriture réservée en pratique à web-manager (choix produit — un manager
  // reste autorisé par son rôle quel que soit le client, voir CLAUDE.md).
  createShift(payload: {
    siteId: string;
    startsAt: string;
    endsAt: string;
    roleNeeded?: string;
    status?: string;
  }) {
    return this.request<Shift>('POST', '/shifts', payload);
  }

  updateShift(
    shiftId: string,
    payload: Partial<{
      siteId: string;
      startsAt: string;
      endsAt: string;
      roleNeeded: string;
      status: string;
    }>,
  ) {
    return this.request<Shift>('PATCH', `/shifts/${shiftId}`, payload);
  }

  deleteShift(shiftId: string) {
    return this.request<void>('DELETE', `/shifts/${shiftId}`);
  }

  // Retire le titulaire. Shift publié : keepOnMarket = retour sur le Shift
  // market (créneau libre), sinon il repasse en brouillon.
  unassignShift(shiftId: string, keepOnMarket: boolean) {
    return this.request<{ status: ShiftStatus; onMarket: boolean }>('POST', `/shifts/${shiftId}/unassign`, {
      keepOnMarket,
    });
  }

  assignShift(shiftId: string, userId: string) {
    return this.request<ShiftAssignment>('POST', `/shifts/${shiftId}/assign`, { userId });
  }

  // Choisit à qui un créneau libre est proposé sur le marché (publie le
  // shift s'il était encore brouillon).
  proposeShiftOnMarket(shiftId: string, payload: ProposeShiftOnMarketPayload) {
    return this.request<Shift>('POST', `/shifts/${shiftId}/market`, payload);
  }

  // Marché de shifts : offres d'échange ouvertes des collègues (jamais les
  // siennes). Séparé de getShifts, qui ne renvoie que les shifts de l'employé.
  getOpenShiftOffers() {
    return this.request<OpenShiftOffer[]>('GET', '/shift-offers');
  }

  offerShiftAssignment(assignmentId: string) {
    return this.request<ShiftOffer>('POST', `/shift-assignments/${assignmentId}/offer`);
  }

  // Candidater sur une offre ouverte — plusieurs collègues peuvent le faire
  // pour la même offre, le manager choisit ensuite lequel approuver.
  applyToShiftOffer(offerId: string) {
    return this.request<ShiftOfferCandidate>('POST', `/shift-offers/${offerId}/accept`);
  }

  // Page "Échanges à valider" (managers/admins) : offres ouvertes de
  // l'entreprise, candidatures comprises (même vides).
  getPendingShiftOffers() {
    return this.request<PendingShiftOffer[]>('GET', '/shift-offers/pending');
  }

  approveShiftOffer(offerId: string, userId: string) {
    return this.request<ShiftAssignment>('POST', `/shift-offers/${offerId}/approve`, { userId });
  }

  rejectShiftOffer(offerId: string) {
    return this.request<ShiftAssignment>('POST', `/shift-offers/${offerId}/reject`);
  }

  // Marché de shifts, toutes entrées confondues : un échange ('swap') passe
  // par /shift-offers/:id, un créneau libre ('open_shift') par /shifts/:id.
  applyToMarketEntry(entry: Pick<OpenShiftOffer, 'kind' | 'id'>) {
    return entry.kind === 'swap'
      ? this.applyToShiftOffer(entry.id)
      : this.request<ShiftOfferCandidate>('POST', `/shifts/${entry.id}/apply`);
  }

  approveMarketEntry(entry: Pick<PendingShiftOffer, 'kind' | 'id'>, userId: string) {
    return entry.kind === 'swap'
      ? this.approveShiftOffer(entry.id, userId)
      : this.request<ShiftAssignment>('POST', `/shifts/${entry.id}/applications/approve`, { userId });
  }

  // 'swap' : retire l'offre du marché (le shift revient à son propriétaire) ;
  // 'open_shift' : refuse les candidatures, le créneau reste sur le marché.
  rejectMarketEntry(entry: Pick<PendingShiftOffer, 'kind' | 'id'>) {
    return entry.kind === 'swap'
      ? this.rejectShiftOffer(entry.id)
      : this.request<void>('POST', `/shifts/${entry.id}/applications/reject`);
  }

  // ---- Disponibilités ----
  getAvailabilities(userId?: string) {
    return this.request<Availability[]>('GET', `/availabilities${toQueryString({ userId })}`);
  }

  createAvailability(payload: {
    dayOfWeek?: number;
    specificDate?: string;
    startTime: string;
    endTime: string;
    isAvailable?: boolean;
  }) {
    return this.request<Availability>('POST', '/availabilities', payload);
  }

  updateAvailability(
    id: string,
    payload: Partial<{
      dayOfWeek: number;
      specificDate: string;
      startTime: string;
      endTime: string;
      isAvailable: boolean;
    }>,
  ) {
    return this.request<Availability>('PATCH', `/availabilities/${id}`, payload);
  }

  deleteAvailability(id: string) {
    return this.request<void>('DELETE', `/availabilities/${id}`);
  }

  // ---- Notifications (toujours celles de l'utilisateur connecté) ----
  getNotifications() {
    return this.request<NotificationList>('GET', '/notifications');
  }

  markNotificationRead(id: string) {
    return this.request<void>('POST', `/notifications/${id}/read`);
  }

  markAllNotificationsRead() {
    return this.request<void>('POST', '/notifications/read-all');
  }

  // Token Expo du téléphone, pour les notifications push (checkin-mobile).
  registerPushToken(token: string, platform: 'ios' | 'android') {
    return this.request<void>('POST', '/notifications/push-tokens', { token, platform });
  }

  unregisterPushToken(token: string) {
    return this.request<void>('POST', '/notifications/push-tokens/unregister', { token });
  }
}
