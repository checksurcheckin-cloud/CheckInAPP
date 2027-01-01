import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { AlertTriangle, ChevronLeft, ChevronRight, Plus, Scale, Send } from 'lucide-react';
import { colors, spacing, radius, typography, shadows, shiftPalette } from '@horaires/ui-tokens';
import type { Absence, Availability, ProposeShiftOnMarketPayload, Shift, Site, User } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { canManageSite } from '../lib/siteScope';
import {
  useAbsences,
  queryKeys,
  useAvailabilities,
  useCompany,
  useCompliance,
  useResolvedStaffingNeeds,
  useShifts,
  useSiteScope,
  useUsers,
} from '../lib/queries';
import { NeedCard } from '../components/NeedCard';
import { indexCompliance } from '../lib/compliance';
import { CompliancePanel } from '../components/CompliancePanel';
import { SiteSelect } from '../components/SiteSelect';
import { PlanningGridCell } from '../components/PlanningGridCell';
import { absenceOn, dateKey as absenceDateKey } from '../lib/absences';
import { EmployeeRowHeader } from '../components/EmployeeRowHeader';
import { ShiftTemplateCard } from '../components/ShiftTemplateCard';
import { Dialog } from '../components/Dialog';
import { MonthCalendar } from '../components/MonthCalendar';
import { EditShiftDialog } from '../components/EditShiftDialog';
import { MarketProposalDialog, marketScopeLabel } from '../components/MarketProposalDialog';
import {
  startOfWeek,
  addDays,
  startOfMonth,
  addMonths,
  durationMinutes,
  durationMinutesFromTimeRange,
  combineDateAndTime,
  formatDurationLabel,
  toHHmm,
  isEnded,
  WEEKDAY_LABELS_FR,
} from '../lib/date';
import { assignInheritedShiftColor, resolveShiftColors } from '../lib/shiftColor';
import { getUnavailabilityInfo } from '../lib/availability';
import {
  loadShiftTemplates,
  saveShiftTemplates,
  nextAvailablePaletteIndex,
  type ShiftTemplate,
} from '../lib/shiftTemplates';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorDialog, ErrorNotice, loadError } from '../components/ErrorNotice';

type ViewMode = 'week' | 'month';
type WeekScope = 'week' | 'day';

type DragPayload =
  | { type: 'shift'; shiftId: string; startsAt: string; endsAt: string }
  // `needDate` : carte de besoin (mode « selon les besoins »), déposable
  // seulement à cette date (YYYY-MM-DD).
  | { type: 'template'; templateId: string; startTime: string; endTime: string; roleNeeded?: string; needDate?: string };
type DropPayload = { type: 'cell'; date: string; employeeId: string | null };

// "YYYY-MM-DD" en heure locale.
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const NO_SITES: Site[] = [];
const NO_ABSENCES: Absence[] = [];
const NO_USERS: User[] = [];
const NO_AVAILABILITIES: Availability[] = [];
const NO_SHIFTS: Shift[] = [];

// SEUL endroit de tout le produit où on peut créer/éditer des horaires
// (voir CLAUDE.md — choix produit, pas une restriction API).
export function PlanningPage() {
  const queryClient = useQueryClient();
  const scopeQuery = useSiteScope();
  const sites = scopeQuery.data?.sites ?? NO_SITES;
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);
  // Manager limité (décision #36) : il consulte tous les magasins mais ne
  // modifie que les siens — un autre magasin s'affiche en lecture seule.
  const scope = scopeQuery.data?.scope ?? null;
  const users = useUsers().data ?? NO_USERS;
  const availabilities = useAvailabilities().data ?? NO_AVAILABILITIES;
  const [viewMode, setViewMode] = useState<ViewMode>('week');
  const [weekScope, setWeekScope] = useState<WeekScope>('week');
  const [selectedDay, setSelectedDay] = useState(() => new Date());
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  // Date dont la barre de besoins affiche les créneaux (mode besoins) : on
  // clique sur l'en-tête d'un jour pour en changer.
  const [needsDate, setNeedsDate] = useState(() => new Date());
  const [monthAnchor, setMonthAnchor] = useState(() => startOfMonth(new Date()));

  // Modèles de shift réutilisables ("16h-20h") — pas de date, voir
  // lib/shiftTemplates. Persistés en local, indépendamment du site affiché.
  const [templates, setTemplates] = useState<ShiftTemplate[]>(() => loadShiftTemplates());
  const [templateStartTime, setTemplateStartTime] = useState('09:00');
  const [templateEndTime, setTemplateEndTime] = useState('17:00');
  const [templateRole, setTemplateRole] = useState('');
  const [error, setError] = useState<ErrorState>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<DragPayload | null>(null);
  // Échec d'une action du planning (conflit, absence, réseau…), en fenêtre.
  const [planningError, setPlanningError] = useState<Exclude<ErrorState, string>>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  // Shift venu du Shift market dont on a cliqué le X : le remettre sur le
  // marché ou le supprimer (choix du manager).
  const [unassignTarget, setUnassignTarget] = useState<Shift | null>(null);
  const [editingShift, setEditingShift] = useState<Shift | null>(null);
  const [marketTarget, setMarketTarget] = useState<Shift | null>(null);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  // Conformité au droit du travail (avertissements) : panneau récapitulatif,
  // et alerte affichée juste après avoir déposé un shift qui en déclenche.
  const [compliancePanelOpen, setCompliancePanelOpen] = useState(false);
  const [lastPlacedShiftId, setLastPlacedShiftId] = useState<string | null>(null);
  const [complianceNotice, setComplianceNotice] = useState<string[] | null>(null);

  // La première colonne reste figée pendant le défilement horizontal : les
  // jours passés dessous ne doivent pas recevoir de dépose. On ne garde donc
  // de chaque cellule que sa partie visible, à droite de la colonne figée.
  const cornerCellRef = useRef<HTMLDivElement>(null);
  const visibleCellIntersection = useCallback<CollisionDetection>((args) => {
    const edge = cornerCellRef.current?.getBoundingClientRect().right;
    if (edge === undefined) return rectIntersection(args);
    const droppableRects: typeof args.droppableRects = new Map();
    args.droppableRects.forEach((rect, id) => {
      if (rect.right <= edge) return;
      const left = Math.max(rect.left, edge);
      droppableRects.set(id, { ...rect, left, width: rect.right - left });
    });
    return rectIntersection({ ...args, droppableRects });
  }, []);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const templateSentinelRef = useRef<HTMLDivElement>(null);
  const [isTemplateTrayStuck, setIsTemplateTrayStuck] = useState(false);
  // Mode « selon les besoins » (Réglages, décision #40) : la barre affiche
  // les besoins de la date choisie au lieu des modèles libres.
  // Tant que les réglages ne sont pas chargés, le mode est inconnu : on
  // n'affiche ni le formulaire libre ni la barre de besoins (sinon le
  // formulaire « Nouveau shift » clignote au rechargement en mode besoins).
  const companyQuery = useCompany();
  const planningModeKnown = !companyQuery.isPending;
  const needsMode = companyQuery.data?.planningMode === 'needs';
  const hasTemplates = needsMode || templates.length > 0;

  useEffect(() => {
    const sentinel = templateSentinelRef.current;
    if (!sentinel) {
      setIsTemplateTrayStuck(false);
      return;
    }
    // `main` (AppShell) est le conteneur qui défile, pas la fenêtre.
    const observer = new IntersectionObserver(
      ([entry]) => setIsTemplateTrayStuck(!entry.isIntersecting),
      { root: sentinel.closest('main') },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasTemplates]);

  useEffect(() => {
    // Tous les magasins dans la liste, mais on arrive sur le sien
    // (décision #36).
    const data = scopeQuery.data;
    if (selectedSiteId || !data) return;
    setSelectedSiteId(data.managedSites[0]?.id ?? data.sites[0]?.id ?? null);
  }, [scopeQuery.data, selectedSiteId]);

  // On charge toute la semaine même en scope "Jour" (juste un filtrage
  // d'affichage) — pas de refetch au moment de basculer le sélecteur. La
  // grille mois couvre les 6 semaines visibles, padding inclus.
  const { rangeFrom, rangeTo } = useMemo(() => {
    const rangeStart = viewMode === 'week' ? weekStart : startOfWeek(monthAnchor);
    const rangeEnd = viewMode === 'week' ? addDays(weekStart, 7) : addDays(rangeStart, 42);
    return { rangeFrom: rangeStart.toISOString(), rangeTo: rangeEnd.toISOString() };
  }, [viewMode, weekStart, monthAnchor]);

  // Une semaine déjà vue s'affiche tout de suite depuis le cache. Les
  // rechargements (après une action, ou quand un autre manager / un employé
  // modifie un shift : signal `shifts:changed`) se font en arrière-plan, sans
  // « Chargement… » qui démonterait la grille et ferait perdre le défilement.
  const shiftsQuery = useShifts(selectedSiteId, rangeFrom, rangeTo);
  // Absences acceptées sur la période affichée (décision #42) : bande dans
  // les cases, dépose refusée, shifts « à couvrir ».
  const absences =
    useAbsences({ from: absenceDateKey(new Date(rangeFrom)), to: absenceDateKey(addDays(new Date(rangeTo), -1)), status: 'approved' }).data ??
    NO_ABSENCES;
  const shifts = shiftsQuery.data ?? NO_SHIFTS;
  const isLoading = shiftsQuery.isPending;

  // Contrôle du planning affiché par le backend (droit du travail belge,
  // selon la commission paritaire) — jamais bloquant.
  const complianceQuery = useCompliance(selectedSiteId, rangeFrom, rangeTo);
  const compliance = useMemo(() => indexCompliance(complianceQuery.data), [complianceQuery.data]);
  const getComplianceIssues = useCallback((shiftId: string) => compliance.byShift.get(shiftId) ?? [], [compliance]);

  // Le shift qu'on vient de déposer déclenche des alertes : on les montre
  // tout de suite, sans attendre qu'on ouvre le panneau.
  useEffect(() => {
    if (!lastPlacedShiftId || complianceQuery.isFetching) return;
    const issues = compliance.byShift.get(lastPlacedShiftId) ?? [];
    setLastPlacedShiftId(null);
    if (issues.length > 0) setComplianceNotice([...new Set(issues.map((v) => v.message))]);
  }, [lastPlacedShiftId, compliance, complianceQuery.isFetching]);

  useEffect(() => {
    if (!complianceNotice) return;
    const timer = setTimeout(() => setComplianceNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [complianceNotice]);

  // Après une action sur la grille : recharge les shifts (toutes les
  // périodes en cache) et les échanges, qui en dépendent.
  const refreshShifts = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.shifts }),
      queryClient.invalidateQueries({ queryKey: queryKeys.pendingOffers }),
      queryClient.invalidateQueries({ queryKey: queryKeys.compliance }),
    ]);

  const createTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateStartTime || !templateEndTime) return;
    if (templateStartTime === templateEndTime) {
      setError('Les heures de début et de fin ne peuvent pas être identiques');
      return;
    }
    setError(null);
    const next = [
      ...templates,
      {
        id: crypto.randomUUID(),
        startTime: templateStartTime,
        endTime: templateEndTime,
        roleNeeded: templateRole || undefined,
        paletteIndex: nextAvailablePaletteIndex(templates),
      },
    ];
    setTemplates(next);
    saveShiftTemplates(next);
    setTemplateRole('');
  };

  const deleteTemplate = (templateId: string) => {
    const next = templates.filter((t) => t.id !== templateId);
    setTemplates(next);
    saveShiftTemplates(next);
  };

  // X d'une carte. Un shift publié dont le titulaire l'a obtenu sur le
  // Shift market (fromMarket) : on propose d'abord de l'y remettre plutôt
  // que de le supprimer. Sinon, simple confirmation de suppression.
  const deleteShift = (shiftId: string) => {
    const shift = shifts.find((s) => s.id === shiftId);
    if (shift?.status === 'published' && shift.assignments?.some((a) => a.fromMarket && a.status !== 'cancelled')) {
      setUnassignTarget(shift);
      return;
    }
    setDeleteTarget(shiftId);
  };

  const confirmDeleteShift = async (shiftId: string) => {
    setDeleteTarget(null);
    setBusyId(shiftId);
    try {
      await apiClient.deleteShift(shiftId);
      await refreshShifts();
    } catch (err) {
      setPlanningError(failure(err, 'deleteShift', () => confirmDeleteShift(shiftId)));
    } finally {
      setBusyId(null);
    }
  };

  const duplicateShift = async (shift: Shift) => {
    // Copie non assignée, même créneau/site/rôle — pratique pour ouvrir un
    // second poste sur le même horaire, ou comme point de départ avant de
    // glisser la copie vers un autre jour/employé. Toujours en brouillon, même
    // si l'original est publié : sinon la copie partirait aussitôt sur le
    // Shift market, notification comprise.
    setBusyId(shift.id);
    try {
      await apiClient.createShift({
        siteId: shift.siteId,
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
        roleNeeded: shift.roleNeeded,
        status: 'draft',
      });
      await refreshShifts();
    } catch (err) {
      // Ex. mode « selon les besoins » : la copie dépasserait le besoin.
      setPlanningError(failure(err, 'createShift', () => duplicateShift(shift)));
    } finally {
      setBusyId(null);
    }
  };

  const updateShiftDetails = async (
    shiftId: string,
    payload: { siteId: string; startsAt: string; endsAt: string; roleNeeded?: string; status: Shift['status'] },
  ) => {
    await apiClient.updateShift(shiftId, payload);
    await refreshShifts();
  };

  // Public d'un créneau libre sur le marché (décision #33) — l'erreur
  // éventuelle s'affiche dans le dialog, qui reste ouvert.
  const proposeOnMarket = async (shiftId: string, payload: ProposeShiftOnMarketPayload) => {
    await apiClient.proposeShiftOnMarket(shiftId, payload);
    await refreshShifts();
  };

  // Dépose d'un shift existant sur une cellule (employé x jour) : déplace le
  // jour si besoin, assigne l'employé si la cellule en porte un et que le
  // shift n'a pas déjà un titulaire différent (PlanningGridCell désactive ce
  // cas côté zone de dépôt, mais on retombe ici aussi par le menu déroulant).
  const moveShift = async (
    shiftId: string,
    oldStartsAt: string,
    oldEndsAt: string,
    targetDateISO: string,
    targetEmployeeId: string | null,
  ) => {
    const shift = shifts.find((s) => s.id === shiftId);
    const currentAssigneeId = shift?.assignments?.[0]?.userId ?? null;

    const oldStart = new Date(oldStartsAt);
    const oldEnd = new Date(oldEndsAt);
    const targetDate = new Date(targetDateISO);
    const oldDay = new Date(oldStart.getFullYear(), oldStart.getMonth(), oldStart.getDate());
    const newDay = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
    const dayDiff = Math.round((newDay.getTime() - oldDay.getTime()) / 86400000);

    if (dayDiff === 0 && (targetEmployeeId === null || targetEmployeeId === currentAssigneeId)) return;

    setBusyId(shiftId);
    try {
      if (dayDiff !== 0) {
        await apiClient.updateShift(shiftId, {
          startsAt: addDays(oldStart, dayDiff).toISOString(),
          endsAt: addDays(oldEnd, dayDiff).toISOString(),
        });
      }
      if (targetEmployeeId && targetEmployeeId !== currentAssigneeId) {
        await apiClient.assignShift(shiftId, targetEmployeeId);
      }
      await refreshShifts();
      setLastPlacedShiftId(shiftId);
    } catch (err) {
      setPlanningError(
        failure(err, 'saveShift', () => moveShift(shiftId, oldStartsAt, oldEndsAt, targetDateISO, targetEmployeeId)),
      );
    } finally {
      setBusyId(null);
    }
  };

  // Retire le titulaire ; le shift publié redevient un créneau libre du
  // Shift market, avec son public d'avant.
  const unassign = async (shiftId: string, keepOnMarket: boolean) => {
    setUnassignTarget(null);
    setBusyId(shiftId);
    try {
      await apiClient.unassignShift(shiftId, keepOnMarket);
      await refreshShifts();
    } catch (err) {
      setPlanningError(failure(err, 'unassignShift', () => unassign(shiftId, keepOnMarket)));
    } finally {
      setBusyId(null);
    }
  };

  const unassignHolderName = (() => {
    const holderId = unassignTarget?.assignments?.[0]?.userId;
    const holder = users.find((u) => u.id === holderId);
    return holder ? `${holder.firstName} ${holder.lastName}` : "l'employé";
  })();

  // Dépose d'un modèle (sans date) sur une cellule : crée le vrai shift daté
  // à ce jour-là, et l'assigne dans le même geste si déposé sur la ligne
  // d'un employé.
  const placeTemplate = async (
    template: { templateId: string; startTime: string; endTime: string; roleNeeded?: string },
    targetDateISO: string,
    targetEmployeeId: string | null,
  ) => {
    if (!selectedSiteId) return;
    const targetDate = new Date(targetDateISO);
    const startsAt = combineDateAndTime(targetDate, template.startTime);
    const minutes = durationMinutesFromTimeRange(template.startTime, template.endTime);
    const endsAt = new Date(startsAt.getTime() + minutes * 60000);

    setError(null);
    try {
      // Brouillon par défaut : le manager travaille et assigne le shift
      // avant de le publier explicitement (voir publishShift/publishAllDrafts)
      // — invisible pour l'employé tant qu'il ne l'est pas (ShiftsService.findAll).
      const created = await apiClient.createShift({
        siteId: selectedSiteId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        roleNeeded: template.roleNeeded,
        status: 'draft',
      });
      // Le shift déposé garde la couleur du modèle dont il vient, plutôt
      // que de s'en voir attribuer une autre au prochain calcul de
      // resolveShiftColors (voir lib/shiftColor.ts).
      const sourceTemplate = templates.find((t) => t.id === template.templateId);
      if (sourceTemplate) assignInheritedShiftColor(created.id, sourceTemplate.paletteIndex);
      // Déposé sur « Shifts disponibles » : affiché tout de suite, sans
      // attendre le refetch silencieux. Pas pour une ligne employé — il
      // apparaîtrait un instant dans la ligne libre avant l'assignation.
      if (!targetEmployeeId) {
        queryClient.setQueryData<Shift[]>(
          queryKeys.shiftsRange(selectedSiteId, rangeFrom, rangeTo),
          (current) => [...(current ?? []), created],
        );
      }
      if (targetEmployeeId) {
        try {
          await apiClient.assignShift(created.id, targetEmployeeId);
        } catch (err) {
          // Le shift existe déjà : réessayer ne refait que l'assignation.
          setPlanningError(failure(err, 'assignShift', () => assign(created.id, targetEmployeeId)));
        }
      }
      await refreshShifts();
      setLastPlacedShiftId(created.id);
    } catch (err) {
      setPlanningError(failure(err, 'createShift', () => placeTemplate(template, targetDateISO, targetEmployeeId)));
    }
  };

  const assign = async (shiftId: string, employeeId: string) => {
    setBusyId(shiftId);
    try {
      await apiClient.assignShift(shiftId, employeeId);
      await refreshShifts();
    } catch (err) {
      setPlanningError(failure(err, 'assignShift', () => assign(shiftId, employeeId)));
    } finally {
      setBusyId(null);
    }
  };

  const publishShift = async (shiftId: string) => {
    setBusyId(shiftId);
    try {
      await apiClient.updateShift(shiftId, { status: 'published' });
      await refreshShifts();
    } catch (err) {
      setPlanningError(failure(err, 'publishShift', () => publishShift(shiftId)));
    } finally {
      setBusyId(null);
    }
  };

  // Publie en une fois tous les brouillons de la semaine chargée (pas
  // seulement ceux du jour affiché en scope "Jour") — le workflow visé est
  // "on construit toute la semaine en brouillon, puis on publie le tout".
  const publishAllDrafts = async () => {
    // Un brouillon déjà terminé ne se publie plus (décision #32) : il est exclu
    // du lot plutôt que de faire échouer toute la publication.
    const draftIds = shifts.filter((s) => s.status === 'draft' && !isEnded(s.endsAt)).map((s) => s.id);
    setPublishConfirmOpen(false);
    if (draftIds.length === 0) return;
    setIsPublishing(true);
    try {
      // Publié malgré des alertes : tracé dans l'AuditLog (au mieux — une
      // trace ratée n'empêche pas de publier).
      if (draftAlerts.length > 0) {
        await apiClient.acknowledgeCompliance({ shiftIds: draftIds, violations: draftAlerts }).catch(() => {});
      }
      await Promise.all(draftIds.map((id) => apiClient.updateShift(id, { status: 'published' })));
      await refreshShifts();
    } catch (err) {
      // Une partie a pu être publiée : on montre l'état réel.
      await refreshShifts();
      setPlanningError(failure(err, 'publishShift'));
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDrag(event.active.data.current as DragPayload);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDrag(null);
    if (readOnly) return;
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current as DragPayload;
    const overData = over.data.current as DropPayload;
    if (overData.type !== 'cell') return;

    if (activeData.type === 'template' && activeData.needDate && dayKey(new Date(overData.date)) !== activeData.needDate) {
      setPlanningError({
        title: 'Assignation impossible',
        message: `Ce besoin est prévu le ${new Date(`${activeData.needDate}T12:00:00`).toLocaleDateString('fr-BE', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })} : déposez-le dans la colonne de ce jour.`,
        canRetry: false,
      });
      return;
    }

    if (activeData.type === 'shift') {
      void moveShift(activeData.shiftId, activeData.startsAt, activeData.endsAt, overData.date, overData.employeeId);
    } else if (activeData.type === 'template') {
      void placeTemplate(activeData, overData.date, overData.employeeId);
    }
  };

  // Vue mois = aperçu ; cliquer un shift bascule sur la semaine correspondante,
  // qui reste le seul écran interactif (créer/assigner/déplacer/supprimer).
  const jumpToShiftWeek = (shift: Shift) => {
    setWeekStart(startOfWeek(new Date(shift.startsAt)));
    setViewMode('week');
    setWeekScope('week');
  };

  // Couleur mémorisée par shift (lib/shiftColor.ts) — un shift garde
  // toujours la même couleur, jamais un hash recalculé à chaque rendu.
  const shiftColors = useMemo(() => resolveShiftColors(shifts), [shifts]);
  const getShiftPalette = useCallback(
    (shiftId: string) => shiftColors.get(shiftId) ?? shiftPalette[0],
    [shiftColors],
  );

  // Un employé sans site assigné (siteId: null) reste visible sur TOUS les
  // sites plutôt que de disparaître partout tant qu'il n'a pas été rattaché
  // via la page Équipe — voir CLAUDE.md décision #25.
  //
  // Un employé d'un autre site qui a un shift sur ce site cette semaine (un
  // renfort — l'assignation entre sites est permise) a aussi sa ligne, après
  // les autres : sinon son shift et ses alertes seraient là sans être visibles.
  const homeEmployees = users.filter(
    (u) => u.role === 'employee' && (u.siteId == null || u.siteId === selectedSiteId),
  );
  const assignedHere = new Set(
    shifts.flatMap((s) => (s.assignments ?? []).filter((a) => a.status !== 'cancelled').map((a) => a.userId)),
  );
  const reinforcements = users.filter(
    (u) => !homeEmployees.includes(u) && assignedHere.has(u.id),
  );
  const employees = [...homeEmployees, ...reinforcements];
  const siteNameOf = (id: string | null | undefined) => sites.find((site) => site.id === id)?.name ?? 'autre site';
  // Triés par heure de début pour la bibliothèque de modèles — "HH:mm" se
  // compare correctement en chaîne (zero-padded), pas besoin de parser.
  // N'affecte ni l'ordre stocké (saveShiftTemplates garde l'ordre de
  // création) ni l'attribution des couleurs (nextAvailablePaletteIndex ne
  // dépend pas de l'ordre), uniquement l'affichage.
  const sortedTemplates = [...templates].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const allDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  // La date des besoins suit la navigation : jour affiché en vue « Jour »,
  // sinon aujourd'hui (s'il est dans la semaine) ou le lundi.
  useEffect(() => {
    if (weekScope === 'day') {
      setNeedsDate(selectedDay);
      return;
    }
    setNeedsDate((current) => {
      const end = addDays(weekStart, 7);
      if (current >= weekStart && current < end) return current;
      const today = new Date();
      return today >= weekStart && today < end ? today : weekStart;
    });
  }, [weekStart, weekScope, selectedDay]);

  // Besoins de la semaine affichée, et ce qu'il en reste à planifier pour la
  // date choisie (shifts du même jour, même horaire et même rôle — heure
  // locale, comme le backend qui fait foi).
  const needsWeekFrom = dayKey(startOfWeek(needsDate));
  const needsWeekTo = dayKey(addDays(startOfWeek(needsDate), 6));
  const resolvedNeeds = useResolvedStaffingNeeds(selectedSiteId, needsWeekFrom, needsWeekTo, needsMode).data;
  const needsDateKey = dayKey(needsDate);
  const needsOfDay = resolvedNeeds?.find((d) => d.date === needsDateKey);
  const takenForNeed = (need: { startTime: string; endTime: string; roleNeeded: string | null }) =>
    shifts.filter(
      (s) =>
        s.status !== 'cancelled' &&
        dayKey(new Date(s.startsAt)) === needsDateKey &&
        toHHmm(s.startsAt) === need.startTime &&
        toHHmm(s.endsAt) === need.endTime &&
        (s.roleNeeded || null) === (need.roleNeeded || null),
    ).length;

  const days = weekScope === 'day' ? [selectedDay] : allDays;

  // Seul un shift déjà assigné restreint la cellule cible (pas de
  // ré-assignation par glisser-déposer, le backend ne l'expose pas) — un
  // modèle ou un shift encore libre peut toujours être déposé.
  const blockedAssigneeId =
    activeDrag?.type === 'shift'
      ? shifts.find((s) => s.id === activeDrag.shiftId)?.assignments?.[0]?.userId ?? null
      : null;

  // Horaire (HH:mm, sans date) de l'élément en cours de glisser-déposer —
  // recombiné avec la date de chaque cellule (voir PlanningGridCell) pour
  // savoir si l'employé de la ligne est disponible pour CE créneau précis,
  // pas juste "ce jour-là" (une indisponibilité partielle ne bloque pas
  // toute la journée).
  const draggedTimeRange =
    activeDrag?.type === 'shift'
      ? { startTime: toHHmm(activeDrag.startsAt), endTime: toHHmm(activeDrag.endsAt) }
      : activeDrag?.type === 'template'
      ? { startTime: activeDrag.startTime, endTime: activeDrag.endTime }
      : null;

  const shiftsForDay = (date: Date) =>
    shifts
      .filter((s) => new Date(s.startsAt).toDateString() === date.toDateString())
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  const totalMinutesForEmployee = (userId: string) =>
    allDays.reduce((total, date) => {
      const dayTotal = shiftsForDay(date)
        .filter((s) => (s.assignments ?? []).some((a) => a.userId === userId))
        .reduce((sum, s) => sum + durationMinutes(s.startsAt, s.endsAt), 0);
      return total + dayTotal;
    }, 0);

  const readOnly = !canManageSite(scope, selectedSiteId);
  const draftCount = shifts.filter((s) => s.status === 'draft' && !isEnded(s.endsAt)).length;
  const draftIdSet = new Set(shifts.filter((s) => s.status === 'draft' && !isEnded(s.endsAt)).map((s) => s.id));
  const draftAlerts = compliance.alerts.filter((v) => v.shiftIds.some((id) => draftIdSet.has(id)));
  const alertCount = compliance.alerts.length;

  return (
    <DndContext sensors={sensors} collisionDetection={visibleCellIntersection} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div style={styles.header}>
        <h1 style={styles.title}>Planning</h1>
        <div style={styles.headerRight}>
          <div style={styles.viewToggle}>
            <button
              className="btn"
              style={{ ...styles.viewToggleButton, ...(viewMode === 'week' ? styles.viewToggleButtonActive : {}) }}
              onClick={() => setViewMode('week')}
            >
              Semaine
            </button>
            <button
              className="btn"
              style={{ ...styles.viewToggleButton, ...(viewMode === 'month' ? styles.viewToggleButtonActive : {}) }}
              onClick={() => setViewMode('month')}
            >
              Mois
            </button>
          </div>
          <SiteSelect sites={sites} value={selectedSiteId} onChange={setSelectedSiteId} />
          <button
            className="btn"
            style={{
              ...styles.complianceButton,
              ...(alertCount > 0 ? styles.complianceButtonAlert : {}),
            }}
            onClick={() => setCompliancePanelOpen(true)}
            title="Conformité du planning au droit du travail belge"
          >
            {alertCount > 0 ? <AlertTriangle size={14} strokeWidth={2.5} /> : <Scale size={14} strokeWidth={2.25} />}
            {alertCount > 0 ? `${alertCount} alerte${alertCount > 1 ? 's' : ''}` : 'Conformité'}
          </button>
        </div>
      </div>

      {complianceNotice ? (
        <div style={styles.complianceNotice} role="status">
          <AlertTriangle size={16} color={colors.warning} strokeWidth={2.5} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ flex: 1 }}>
            <strong>Ce placement déclenche {complianceNotice.length > 1 ? 'des alertes' : 'une alerte'} de conformité</strong>
            {complianceNotice.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </div>
          <button className="btn" style={styles.noticeLink} onClick={() => setCompliancePanelOpen(true)}>
            Détails
          </button>
          <button className="btn" style={styles.noticeLink} onClick={() => setComplianceNotice(null)} aria-label="Fermer">
            ✕
          </button>
        </div>
      ) : null}

      {viewMode === 'week' ? (
        <div style={styles.weekNav}>
          <button className="btn btn-icon" style={styles.navButton} onClick={() => setWeekStart(addDays(weekStart, -7))}>
            <ChevronLeft size={16} strokeWidth={2.5} />
          </button>
          <span style={styles.weekLabel}>
            {weekStart.toLocaleDateString('fr-BE', { day: '2-digit', month: 'short' })} —{' '}
            {addDays(weekStart, 6).toLocaleDateString('fr-BE', { day: '2-digit', month: 'short' })}
          </span>
          <button className="btn btn-icon" style={styles.navButton} onClick={() => setWeekStart(addDays(weekStart, 7))}>
            <ChevronRight size={16} strokeWidth={2.5} />
          </button>
          {readOnly ? null : (
          <button
            className="btn btn-gradient"
            style={styles.publishButton}
            disabled={draftCount === 0 || isPublishing}
            onClick={() => setPublishConfirmOpen(true)}
            title={draftCount === 0 ? 'Aucun brouillon à publier cette semaine' : undefined}
          >
            <Send size={14} strokeWidth={2.5} />
            {isPublishing ? 'Publication…' : draftCount > 0 ? `Publier ${draftCount} brouillon${draftCount > 1 ? 's' : ''}` : 'Publier'}
          </button>
          )}
        </div>
      ) : (
        <div style={styles.weekNav}>
          <button className="btn btn-icon" style={styles.navButton} onClick={() => setMonthAnchor(addMonths(monthAnchor, -1))}>
            <ChevronLeft size={16} strokeWidth={2.5} />
          </button>
          <span style={styles.weekLabel}>
            {monthAnchor.toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' })}
          </span>
          <button className="btn btn-icon" style={styles.navButton} onClick={() => setMonthAnchor(addMonths(monthAnchor, 1))}>
            <ChevronRight size={16} strokeWidth={2.5} />
          </button>
        </div>
      )}

      {readOnly ? (
        <div style={styles.readOnlyNotice}>
          Lecture seule : ce magasin ne fait pas partie des vôtres. Vous pouvez consulter son planning, mais pas le
          modifier.
        </div>
      ) : needsMode || !planningModeKnown ? null : (
      <div style={styles.createForm}>
        <h2 style={styles.sectionTitle}>Nouveau shift</h2>
        <p style={styles.hint}>
          Définissez juste un horaire (ex: 16h-20h) — sans date. Il apparaît ci-dessous comme une carte
          réutilisable : glissez-la sur le planning pour créer le shift à une date précise, et l'assigner si
          vous la déposez sur la ligne d'un employé.
        </p>
        <form className="create-shift-row" style={styles.createRow} onSubmit={createTemplate}>
          <label style={styles.label}>
            Début
            <input
              style={styles.input}
              type="time"
              value={templateStartTime}
              onChange={(e) => setTemplateStartTime(e.target.value)}
              required
            />
          </label>
          <label style={styles.label}>
            Fin
            <input
              style={styles.input}
              type="time"
              value={templateEndTime}
              onChange={(e) => setTemplateEndTime(e.target.value)}
              required
            />
          </label>
          <label style={styles.label}>
            Rôle (optionnel)
            <input
              style={styles.input}
              placeholder="ex: Caissier"
              value={templateRole}
              onChange={(e) => setTemplateRole(e.target.value)}
            />
          </label>
          <button className="btn btn-gradient" style={styles.button} type="submit">
            <Plus size={16} strokeWidth={2.5} />
            Créer le modèle
          </button>
        </form>
        <ErrorNotice error={error} />

        {templates.length === 0 ? (
          <p style={styles.emptyTemplates}>Aucun modèle pour l'instant — créez-en un ci-dessus.</p>
        ) : null}
      </div>
      )}

      {/* Bibliothèque de modèles collée en haut de `main` pendant le défilement,
          pour pouvoir glisser une carte sur n'importe quelle ligne de la grille
          sans remonter. La sentinelle (hauteur 0) sort de l'écran au moment
          où la barre se colle, ce qui active l'ombre. */}
      {needsMode && !readOnly && viewMode === 'week' ? (
        <>
          <div ref={templateSentinelRef} aria-hidden style={styles.templateSentinel} />
          <div style={{ ...styles.templateTray, ...(isTemplateTrayStuck ? styles.templateTrayStuck : {}) }}>
            <div style={styles.needsHeader}>
              <strong>
                Besoins du{' '}
                {needsDate.toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' })}
              </strong>
              <span style={styles.needsHint}>
                {needsOfDay?.source === 'date' ? 'Exception pour cette date · ' : ''}
                Cliquez sur un jour du planning pour voir ses besoins, puis glissez-les sur les employés.
              </span>
            </div>
            {!needsOfDay ? (
              <p style={styles.emptyTemplates}>Chargement des besoins…</p>
            ) : needsOfDay.needs.length === 0 ? (
              <p style={styles.emptyTemplates}>
                {needsOfDay.source === 'date'
                  ? 'Magasin fermé ce jour-là : aucun besoin.'
                  : "Aucun besoin défini pour ce jour — l'admin les définit dans la page Besoins."}
              </p>
            ) : (
              <div style={styles.templateRow}>
                {needsOfDay.needs.map((need, i) => (
                  <NeedCard key={`${needsDateKey}-${i}`} date={needsDateKey} index={i} need={need} taken={takenForNeed(need)} />
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}

      {templates.length > 0 && !readOnly && !needsMode && planningModeKnown ? (
        <>
          <div ref={templateSentinelRef} aria-hidden style={styles.templateSentinel} />
          <div style={{ ...styles.templateTray, ...(isTemplateTrayStuck ? styles.templateTrayStuck : {}) }}>
            <div style={styles.templateRow}>
              {sortedTemplates.map((template) => (
                <ShiftTemplateCard key={template.id} template={template} onDelete={deleteTemplate} />
              ))}
            </div>
          </div>
        </>
      ) : null}

      {loadError('loadPlanning', scopeQuery, shiftsQuery) ?? (viewMode === 'week' ? (
        isLoading ? (
          <p style={styles.muted}>Chargement…</p>
        ) : (
          <div className="planning-grid-wrapper" style={styles.gridWrapper}>
            <div
              className="planning-grid"
              style={{ ...styles.grid, gridTemplateColumns: `clamp(150px, 40vw, 220px) repeat(${days.length}, minmax(160px, 1fr))` }}
            >
              {/* Ligne d'en-tête : sélecteur Semaine/Jour + un en-tête par jour affiché */}
              <div ref={cornerCellRef} style={styles.cornerCell}>
                <select
                  style={styles.scopeSelect}
                  value={weekScope}
                  onChange={(e) => {
                    const next = e.target.value as WeekScope;
                    if (next === 'day') setSelectedDay((d) => (allDays.some((day) => day.toDateString() === d.toDateString()) ? d : weekStart));
                    setWeekScope(next);
                  }}
                >
                  <option value="week">Semaine</option>
                  <option value="day">Jour</option>
                </select>
                {weekScope === 'day' ? (
                  <div style={styles.dayNav}>
                    <button className="btn btn-icon" style={styles.dayNavButton} onClick={() => setSelectedDay((d) => addDays(d, -1))}>
                      <ChevronLeft size={13} strokeWidth={2.5} />
                    </button>
                    <button className="btn btn-icon" style={styles.dayNavButton} onClick={() => setSelectedDay((d) => addDays(d, 1))}>
                      <ChevronRight size={13} strokeWidth={2.5} />
                    </button>
                  </div>
                ) : null}
              </div>
              {days.map((date) => {
                const isToday = new Date().toDateString() === date.toDateString();
                const weekdayIndex = weekScope === 'day' ? (date.getDay() + 6) % 7 : days.indexOf(date);
                const isNeedsDate = needsMode && date.toDateString() === needsDate.toDateString();
                return (
                  <div
                    key={`head-${date.toISOString()}`}
                    style={{
                      ...styles.dayHeaderCell,
                      ...(isToday ? styles.dayHeaderCellToday : {}),
                      ...(needsMode ? { cursor: 'pointer' } : {}),
                      ...(isNeedsDate ? styles.dayHeaderCellNeeds : {}),
                    }}
                    onClick={needsMode ? () => setNeedsDate(date) : undefined}
                    title={needsMode ? 'Afficher les besoins de ce jour' : undefined}
                  >
                    <span style={styles.weekday}>{WEEKDAY_LABELS_FR[weekdayIndex]}</span>
                    <span style={styles.dayNumber}>{date.getDate()}</span>
                  </div>
                );
              })}

              {/* Ligne "Shifts disponibles" : pool non assigné, vert menthe très pâle */}
              <div style={styles.poolLabelCell}>Shifts disponibles</div>
              {days.map((date) => (
                <PlanningGridCell
                  key={`pool-${date.toISOString()}`}
                  date={date}
                  employeeId={null}
                  mint
                  shifts={shiftsForDay(date).filter((s) => (s.assignments ?? []).length === 0)}
                  availabilities={availabilities}
                  getShiftPalette={getShiftPalette}
                  onDeleteShift={deleteShift}
                  onDuplicateShift={duplicateShift}
                  onProposeOnMarket={setMarketTarget}
                  onEditShift={setEditingShift}
                  onPublishShift={publishShift}
                  busyId={busyId}
                  readOnly={readOnly}
                  blockedAssigneeId={blockedAssigneeId}
                  draggedTimeRange={draggedTimeRange}
                  getComplianceIssues={getComplianceIssues}
                />
              ))}

              {/* Une ligne par employé */}
              {employees.map((user) => (
                <React.Fragment key={user.id}>
                  <EmployeeRowHeader
                    user={user}
                    reinforcementFrom={reinforcements.includes(user) ? siteNameOf(user.siteId) : undefined}
                    totalMinutes={totalMinutesForEmployee(user.id)}
                    complianceIssues={compliance.byUser.get(user.id)}
                    missingContract={compliance.missingContract.has(user.id)}
                  />
                  {days.map((date) => (
                    <PlanningGridCell
                      key={`${user.id}-${date.toISOString()}`}
                      date={date}
                      employeeId={user.id}
                      shifts={shiftsForDay(date).filter((s) => (s.assignments ?? []).some((a) => a.userId === user.id))}
                      availabilities={availabilities}
                      getShiftPalette={getShiftPalette}
                      onDeleteShift={deleteShift}
                      onDuplicateShift={duplicateShift}
                      onProposeOnMarket={setMarketTarget}
                      onEditShift={setEditingShift}
                      onPublishShift={publishShift}
                      busyId={busyId}
                      readOnly={readOnly}
                      blockedAssigneeId={blockedAssigneeId}
                      draggedTimeRange={draggedTimeRange}
                      unavailabilityInfo={getUnavailabilityInfo(availabilities, user.id, date)}
                      absence={absenceOn(absences, user.id, absenceDateKey(date))}
                      getComplianceIssues={getComplianceIssues}
                    />
                  ))}
                </React.Fragment>
              ))}
            </div>
          </div>
        )
      ) : isLoading ? (
        <p style={styles.muted}>Chargement…</p>
      ) : (
        <MonthCalendar monthAnchor={monthAnchor} shifts={shifts} onSelectShift={jumpToShiftWeek} />
      ))}

      <DragOverlay>
        {activeDrag?.type === 'shift' ? (
          <div style={{ ...styles.overlayChip, ...paletteStyle(getShiftPalette(activeDrag.shiftId)) }}>
            <strong>
              {new Date(activeDrag.startsAt).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })}
              {' - '}
              {new Date(activeDrag.endsAt).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })}
            </strong>
            <span>{formatDurationLabel(durationMinutes(activeDrag.startsAt, activeDrag.endsAt))}</span>
          </div>
        ) : activeDrag?.type === 'template' ? (
          <div
            style={{
              ...styles.overlayChip,
              // Même couleur que la carte statique (paletteIndex stocké sur
              // le modèle), pas un hash de son id — sinon l'aperçu en train
              // d'être glissé changerait de teinte par rapport à sa carte.
              ...paletteStyle(
                shiftPalette[
                  (templates.find((t) => t.id === activeDrag.templateId)?.paletteIndex ?? 0) % shiftPalette.length
                ],
              ),
            }}
          >
            <strong>
              {activeDrag.startTime} - {activeDrag.endTime}
            </strong>
            <span>{formatDurationLabel(durationMinutesFromTimeRange(activeDrag.startTime, activeDrag.endTime))}</span>
          </div>
        ) : null}
      </DragOverlay>

      <ErrorDialog error={planningError} onClose={() => setPlanningError(null)} />

      <Dialog
        open={deleteTarget !== null}
        variant="danger"
        title="Supprimer ce shift ?"
        message="Cette action est définitive et retire aussi toute assignation liée à ce shift."
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
        onConfirm={() => deleteTarget && void confirmDeleteShift(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
      />

      <Dialog
        open={unassignTarget !== null}
        variant="info"
        title="Remettre ce shift sur le Shift market ?"
        message={
          unassignTarget
            ? `${unassignHolderName} a obtenu ce shift sur le Shift market. Il peut y retourner pour que quelqu'un d'autre le prenne (proposé à : ${marketScopeLabel(unassignTarget).toLowerCase()}), ou être supprimé.`
            : ''
        }
        confirmLabel="Remettre sur le Shift market"
        cancelLabel="Annuler"
        onConfirm={() => unassignTarget && void unassign(unassignTarget.id, true)}
        onClose={() => setUnassignTarget(null)}
      >
        <button
          className="btn"
          style={styles.unassignDraftButton}
          onClick={() => {
            if (!unassignTarget) return;
            setDeleteTarget(unassignTarget.id);
            setUnassignTarget(null);
          }}
        >
          Non, supprimer le shift
        </button>
      </Dialog>

      <Dialog
        open={publishConfirmOpen}
        variant={draftAlerts.length > 0 ? 'warning' : 'info'}
        title="Publier les brouillons ?"
        message={`${draftCount} shift${draftCount > 1 ? 's' : ''} en brouillon deviendront visibles pour les employés assignés.`}
        confirmLabel={draftAlerts.length > 0 ? 'Publier quand même' : 'Publier'}
        cancelLabel="Annuler"
        onConfirm={publishAllDrafts}
        onClose={() => setPublishConfirmOpen(false)}
      >
        {draftAlerts.length > 0 ? (
          <div style={styles.publishAlerts}>
            <strong>
              {draftAlerts.length} alerte{draftAlerts.length > 1 ? 's' : ''} de conformité sur ces brouillons
            </strong>
            <ul style={styles.publishAlertList}>
              {[...new Set(draftAlerts.map((v) => v.message))].slice(0, 6).map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <span style={styles.publishAlertHint}>
              Publier quand même sera tracé dans le journal d'audit.
            </span>
          </div>
        ) : null}
      </Dialog>

      <CompliancePanel
        open={compliancePanelOpen}
        index={compliance}
        users={users}
        onClose={() => setCompliancePanelOpen(false)}
      />

      <EditShiftDialog
        shift={editingShift}
        sites={sites}
        onClose={() => setEditingShift(null)}
        onSave={updateShiftDetails}
      />

      <MarketProposalDialog
        shift={marketTarget}
        sites={sites}
        users={users}
        onClose={() => setMarketTarget(null)}
        onSave={proposeOnMarket}
      />
    </DndContext>
  );
}

// Une teinte de shiftPalette ({ bg, text }) en style CSS.
function paletteStyle(palette: { bg: string; text: string }): React.CSSProperties {
  return { backgroundColor: palette.bg, color: palette.text };
}

const styles: Record<string, React.CSSProperties> = {
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0, fontFamily: typography.fontFamilyDisplay },
  headerRight: { display: 'flex', alignItems: 'center', gap: spacing.md },
  viewToggle: {
    display: 'flex',
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: 2,
    border: `1px solid ${colors.border}`,
  },
  viewToggleButton: {
    padding: `${spacing.xs}px ${spacing.md}px`,
    borderRadius: radius.sm,
    border: 'none',
    backgroundColor: 'transparent',
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    cursor: 'pointer',
  },
  viewToggleButtonActive: { backgroundColor: colors.surface, color: colors.primary, boxShadow: shadows.sm },
  weekNav: { display: 'flex', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg },
  navButton: {
    width: 32,
    height: 32,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    cursor: 'pointer',
  },
  weekLabel: { fontWeight: 600, color: colors.textPrimary },
  publishButton: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    color: colors.onPrimary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
  },
  sectionTitle: { fontSize: typography.sizes.md, fontWeight: 700, color: colors.textPrimary, margin: 0, marginBottom: spacing.sm },
  createForm: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    border: `1px solid ${colors.border}`,
    marginBottom: spacing.xl,
  },
  hint: { fontSize: typography.sizes.xs, color: colors.textSecondary, marginTop: 0, marginBottom: spacing.md },
  createRow: { display: 'flex', gap: spacing.md, flexWrap: 'wrap', alignItems: 'flex-end' },
  label: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: typography.sizes.xs, color: colors.textSecondary },
  input: {
    padding: spacing.sm,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
  button: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.lg}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.primary,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  muted: { color: colors.textSecondary },
  // Défile horizontalement au lieu de s'empiler sur plusieurs lignes passé
  // un certain nombre de modèles — la bibliothèque reste sur une seule
  // ligne compacte quelle que soit sa taille (padding du bas pour laisser
  // de la place à la scrollbar sans qu'elle chevauche les cartes).
  templateRow: {
    display: 'flex',
    gap: spacing.sm,
    flexWrap: 'nowrap',
    overflowX: 'auto',
    overflowY: 'hidden',
    paddingBottom: spacing.xs,
  },
  templateSentinel: { height: 0 },
  unassignDraftButton: {
    display: 'block',
    margin: `0 auto ${spacing.md}px`,
    border: 'none',
    background: 'transparent',
    color: colors.textSecondary,
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    textDecoration: 'underline',
    cursor: 'pointer',
  },
  // zIndex au-dessus des cellules sticky de la grille (zIndex 2).
  complianceButton: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
  },
  complianceButtonAlert: { borderColor: colors.warning, color: colors.warning, backgroundColor: colors.warningTint },
  complianceNotice: {
    display: 'flex',
    gap: spacing.sm,
    alignItems: 'flex-start',
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningTint,
    border: `1px solid ${colors.warning}`,
    color: colors.warning,
    fontSize: typography.sizes.sm,
    lineHeight: 1.5,
  },
  noticeLink: {
    border: 'none',
    background: 'transparent',
    color: colors.warning,
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: typography.sizes.sm,
  },
  publishAlerts: {
    textAlign: 'left',
    padding: spacing.sm,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningTint,
    color: colors.warning,
    fontSize: typography.sizes.sm,
  },
  publishAlertList: { margin: `${spacing.xs}px 0`, paddingLeft: spacing.lg },
  publishAlertHint: { fontSize: typography.sizes.xs },
  readOnlyNotice: {
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningTint,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
  },
  templateTray: {
    position: 'sticky',
    top: 0,
    zIndex: 5,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.xl,
    transition: 'box-shadow 150ms ease, border-radius 150ms ease',
  },
  templateTrayStuck: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    borderTopColor: 'transparent',
    boxShadow: shadows.md,
  },
  emptyTemplates: { fontSize: typography.sizes.xs, color: colors.textSecondary, fontStyle: 'italic', marginTop: spacing.md, marginBottom: 0 },
  gridWrapper: {
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    overflow: 'auto',
    backgroundColor: colors.surface,
  },
  // minWidth : la grille prend la largeur de toutes ses colonnes, sinon la
  // première colonne (sticky) décroche avant la fin du défilement.
  grid: { display: 'grid', minWidth: 'min-content' },
  cornerCell: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRight: `1px solid ${colors.border}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.background,
    position: 'sticky',
    left: 0,
    zIndex: 2,
  },
  scopeSelect: {
    fontSize: typography.sizes.xs,
    fontWeight: 600,
    color: colors.textPrimary,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    padding: '4px 6px',
    backgroundColor: colors.surface,
  },
  dayNav: { display: 'flex', gap: 2 },
  dayNavButton: {
    width: 22,
    height: 22,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    cursor: 'pointer',
    padding: 0,
  },
  dayHeaderCell: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.sm,
    borderRight: `1px solid ${colors.border}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.background,
  },
  dayHeaderCellToday: { backgroundColor: colors.primaryTint },
  dayHeaderCellNeeds: { boxShadow: `inset 0 -3px 0 ${colors.primary}` },
  needsHeader: {
    display: 'flex',
    alignItems: 'baseline',
    gap: spacing.sm,
    flexWrap: 'wrap',
    marginBottom: spacing.sm,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    textTransform: 'none',
  },
  needsHint: { fontSize: typography.sizes.xs, color: colors.textSecondary },
  weekday: { fontSize: typography.sizes.xs, color: colors.textSecondary, textTransform: 'uppercase' },
  dayNumber: { fontSize: typography.sizes.md, fontWeight: 700, color: colors.textPrimary, fontFamily: typography.fontFamilyDisplay },
  poolLabelCell: {
    display: 'flex',
    alignItems: 'center',
    padding: `${spacing.sm}px ${spacing.md}px`,
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.accent,
    borderRight: `1px solid ${colors.border}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.accentTint,
    position: 'sticky',
    left: 0,
    zIndex: 2,
  },
  overlayChip: {
    borderRadius: radius.md,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    display: 'flex',
    flexDirection: 'column',
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    boxShadow: shadows.lg,
  },

};
