import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { ChevronLeft, ChevronRight, Pencil, Plus, RotateCcw, Save, X } from 'lucide-react';
import { colors, spacing, radius, typography, shadows, shiftPalette } from '@horaires/ui-tokens';
import type { ResolvedStaffingDay, SiteStaffingNeeds, StaffingNeedLine } from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { queryKeys, useResolvedStaffingNeeds } from '../lib/queries';
import { addDays, addMonths, durationMinutesFromTimeRange, formatDurationLabel, startOfMonth, startOfWeek } from '../lib/date';
import {
  loadShiftTemplates,
  nextAvailablePaletteIndex,
  saveShiftTemplates,
  type ShiftTemplate,
} from '../lib/shiftTemplates';
import { ShiftTemplateCard } from './ShiftTemplateCard';
import { mergeNeedLines } from '../lib/needs';

// Modifications pas encore enregistrées, par date : les besoins de
// l'exception, ou null pour revenir à la semaine type.
export type NeedDrafts = Map<string, StaffingNeedLine[] | null>;

type Props = {
  siteId: string;
  needs: SiteStaffingNeeds;
  drafts: NeedDrafts;
  onDraftsChange: (drafts: NeedDrafts) => void;
  // Ouvre l'éditeur complet d'une date (nombre de personnes, rôle…).
  onEditDate: (date: string, lines: StaffingNeedLine[], isException: boolean) => void;
};

type DraggedTemplate = { templateId: string; startTime: string; endTime: string; roleNeeded?: string };

const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function sameSlot(a: StaffingNeedLine, b: { startTime: string; endTime: string; roleNeeded: string | null }) {
  return a.startTime === b.startTime && a.endTime === b.endTime && (a.roleNeeded || null) === (b.roleNeeded || null);
}

function sameLines(a: StaffingNeedLine[], b: StaffingNeedLine[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Exceptions des besoins sous forme de calendrier mensuel (décision #40) :
// chaque jour affiche ses besoins effectifs — la semaine type par défaut —
// et on y glisse une carte de shift (même bibliothèque de modèles que le
// planning) pour ajouter un besoin exceptionnel à cette date. Le premier
// changement d'un jour crée son exception à partir de la semaine type.
// Les changements restent en brouillon (affichés tout de suite) jusqu'au
// bouton « Enregistrer », comme les jours de la semaine type.
export function NeedsCalendar({ siteId, needs, drafts, onDraftsChange, onEditDate }: Props) {
  const queryClient = useQueryClient();
  const [monthAnchor, setMonthAnchor] = useState(() => startOfMonth(new Date()));
  const [templates, setTemplates] = useState<ShiftTemplate[]>(() => loadShiftTemplates());
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [role, setRole] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [activeDrag, setActiveDrag] = useState<DraggedTemplate | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const gridStart = startOfWeek(monthAnchor);
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)), [gridStart.getTime()]);
  const from = isoDate(days[0]);
  const to = isoDate(days[41]);
  const resolvedQuery = useResolvedStaffingNeeds(siteId, from, to, true);
  const byDate = useMemo(
    () => new Map((resolvedQuery.data ?? []).map((d) => [d.date, d])),
    [resolvedQuery.data],
  );
  const today = isoDate(new Date());

  const weeklyFor = (date: string) => {
    const [y, m, d] = date.split('-').map(Number);
    const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7;
    return needs.weekly.find((w) => w.dayOfWeek === weekday)?.needs ?? [];
  };

  // Ce que la date affiche : le brouillon s'il y en a un, sinon le serveur.
  const effectiveDay = (date: string): ResolvedStaffingDay | undefined => {
    if (drafts.has(date)) {
      const draft = drafts.get(date);
      return draft === null || draft === undefined
        ? { date, source: 'weekly', needs: weeklyFor(date) }
        : { date, source: 'date', needs: draft };
    }
    return byDate.get(date);
  };
  const sortedTemplates = useMemo(
    () => [...templates].sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [templates],
  );

  const createTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (startTime === endTime) {
      setError('Le début et la fin ne peuvent pas être identiques.');
      return;
    }
    setError(null);
    const next = [
      ...templates,
      {
        id: crypto.randomUUID(),
        startTime,
        endTime,
        roleNeeded: role.trim() || undefined,
        paletteIndex: nextAvailablePaletteIndex(templates),
      },
    ];
    setTemplates(next);
    saveShiftTemplates(next);
    setRole('');
  };

  const deleteTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    saveShiftTemplates(next);
  };

  // Change le brouillon d'une date ; revenir exactement à l'état enregistré
  // retire le brouillon.
  const setDraft = (date: string, lines: StaffingNeedLine[] | null) => {
    const next = new Map(drafts);
    const saved = byDate.get(date);
    const unchanged =
      saved !== undefined &&
      (lines === null ? saved.source === 'weekly' : saved.source === 'date' && sameLines(saved.needs, lines));
    if (unchanged) next.delete(date);
    else next.set(date, lines);
    onDraftsChange(next);
  };

  const saveDrafts = async () => {
    setError(null);
    setIsSaving(true);
    const remaining: NeedDrafts = new Map(drafts);
    try {
      for (const [date, lines] of drafts) {
        if (lines === null) await apiClient.clearDateStaffingNeeds(siteId, date);
        else await apiClient.setDateStaffingNeeds(siteId, date, lines);
        remaining.delete(date);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'enregistrement");
    } finally {
      // Ce qui est passé est enregistré ; le reste reste en brouillon.
      onDraftsChange(remaining);
      setIsSaving(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.staffingNeeds });
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDrag((event.active.data.current as DraggedTemplate | undefined) ?? null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDrag(null);
    const data = event.active.data.current as DraggedTemplate | undefined;
    const date = event.over?.data.current?.date as string | undefined;
    if (!data || !date || date < today) return;
    const day = effectiveDay(date);
    if (!day) return;
    // Même créneau déjà demandé ce jour-là : une personne de plus.
    const slot = { startTime: data.startTime, endTime: data.endTime, roleNeeded: data.roleNeeded ?? null, count: 1 };
    setDraft(date, mergeNeedLines([...day.needs, slot]));
  };

  const removeLine = (date: string, index: number) => {
    const day = effectiveDay(date);
    if (day) setDraft(date, day.needs.filter((_, i) => i !== index));
  };

  const pendingCount = drafts.size;

  const draggedPalette = activeDrag
    ? shiftPalette[(templates.find((t) => t.id === activeDrag.templateId)?.paletteIndex ?? 0) % shiftPalette.length]
    : null;

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => setActiveDrag(null)}>
      <div style={styles.tray}>
        <form style={styles.form} onSubmit={createTemplate}>
          <label style={styles.label}>
            Début
            <input style={styles.input} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
          </label>
          <label style={styles.label}>
            Fin
            <input style={styles.input} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
          </label>
          <label style={styles.label}>
            Rôle (optionnel)
            <input style={styles.input} placeholder="ex: Caissier" value={role} onChange={(e) => setRole(e.target.value)} />
          </label>
          <button className="btn btn-gradient" style={styles.createButton} type="submit">
            <Plus size={15} strokeWidth={2.5} />
            Créer la carte
          </button>
        </form>
        {templates.length === 0 ? (
          <p style={styles.emptyTemplates}>Créez une carte d'horaire, puis glissez-la sur une date du calendrier.</p>
        ) : (
          <div style={styles.templateRow}>
            {sortedTemplates.map((t) => (
              <ShiftTemplateCard
                key={t.id}
                template={t}
                onDelete={deleteTemplate}
                hint="Glisser sur une date pour y ajouter ce besoin"
              />
            ))}
          </div>
        )}
        {pendingCount > 0 ? (
          <div style={styles.saveBar}>
            <span style={styles.saveText}>
              {pendingCount} date{pendingCount > 1 ? 's' : ''} modifiée{pendingCount > 1 ? 's' : ''}, pas encore
              enregistrée{pendingCount > 1 ? 's' : ''}
            </span>
            <button className="btn" style={styles.cancelButton} disabled={isSaving} onClick={() => onDraftsChange(new Map())}>
              Annuler
            </button>
            <button className="btn btn-gradient" style={styles.createButton} disabled={isSaving} onClick={() => void saveDrafts()}>
              <Save size={14} strokeWidth={2.25} />
              {isSaving ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        ) : null}
        {error ? <p style={styles.error}>{error}</p> : null}
      </div>

      <div style={styles.monthNav}>
        <button className="btn btn-icon" style={styles.navButton} onClick={() => setMonthAnchor(addMonths(monthAnchor, -1))}>
          <ChevronLeft size={16} strokeWidth={2.5} />
        </button>
        <span style={styles.monthLabel}>
          {monthAnchor.toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' })}
        </span>
        <button className="btn btn-icon" style={styles.navButton} onClick={() => setMonthAnchor(addMonths(monthAnchor, 1))}>
          <ChevronRight size={16} strokeWidth={2.5} />
        </button>
        <span style={styles.legend}>
          <span style={{ ...styles.legendDot, backgroundColor: colors.background, border: `1px solid ${colors.border}` }} />
          Semaine type
          <span style={{ ...styles.legendDot, backgroundColor: colors.primaryTint, border: `1px solid ${colors.primary}` }} />
          Exceptionnel
        </span>
      </div>

      <div style={styles.calendar}>
        {WEEKDAY_LABELS.map((label) => (
          <div key={label} style={styles.weekdayLabel}>
            {label}
          </div>
        ))}
        {days.map((d) => {
          const date = isoDate(d);
          return (
            <DayCell
              key={date}
              date={date}
              dayNumber={d.getDate()}
              inMonth={d.getMonth() === monthAnchor.getMonth()}
              isToday={date === today}
              isPast={date < today}
              day={effectiveDay(date)}
              unsaved={drafts.has(date)}
              weeklyLines={weeklyFor(date)}
              onRemoveLine={(i) => removeLine(date, i)}
              onReset={() => setDraft(date, null)}
              onEdit={() => {
                const day = effectiveDay(date);
                onEditDate(date, day?.needs ?? [], day?.source === 'date');
              }}
            />
          );
        })}
      </div>

      <DragOverlay>
        {activeDrag && draggedPalette ? (
          <div style={{ ...styles.overlayChip, backgroundColor: draggedPalette.bg, color: draggedPalette.text }}>
            <strong>
              {activeDrag.startTime} - {activeDrag.endTime}
            </strong>
            <span>{formatDurationLabel(durationMinutesFromTimeRange(activeDrag.startTime, activeDrag.endTime))}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function DayCell({
  date,
  dayNumber,
  inMonth,
  isToday,
  isPast,
  day,
  unsaved,
  weeklyLines,
  onRemoveLine,
  onReset,
  onEdit,
}: {
  date: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  day: ResolvedStaffingDay | undefined;
  unsaved: boolean;
  weeklyLines: StaffingNeedLine[];
  onRemoveLine: (index: number) => void;
  onReset: () => void;
  onEdit: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `need-day-${date}`, data: { date }, disabled: isPast });
  const isException = day?.source === 'date';
  const editable = !isPast && Boolean(day);

  return (
    <div
      ref={setNodeRef}
      style={{
        ...styles.cell,
        opacity: inMonth ? 1 : 0.45,
        backgroundColor: isPast ? colors.background : isOver ? colors.primaryTint : colors.surface,
        outline: isOver ? `2px solid ${colors.primary}` : unsaved ? `2px dashed ${colors.warning}` : undefined,
        outlineOffset: -2,
      }}
    >
      <div style={styles.cellHeader}>
        <span
          style={{
            ...styles.dayNumber,
            ...(isToday ? { backgroundColor: colors.primary, color: colors.onPrimary } : {}),
          }}
        >
          {dayNumber}
        </span>
        {isException ? <span style={styles.exceptionTag}>Exception</span> : null}
        {unsaved ? (
          <span style={styles.unsavedDot} title="Modifié, pas encore enregistré" aria-label="Non enregistré" />
        ) : null}
        <div style={{ flex: 1 }} />
        {editable ? (
          <button className="btn btn-icon" style={styles.cellButton} title="Modifier les besoins de cette date" onClick={onEdit}>
            <Pencil size={11} />
          </button>
        ) : null}
        {editable && isException ? (
          <button className="btn btn-icon" style={styles.cellButton} title="Revenir à la semaine type" onClick={onReset}>
            <RotateCcw size={11} />
          </button>
        ) : null}
      </div>

      {!day ? null : day.needs.length === 0 ? (
        <span style={styles.closed}>{isException ? 'Fermé' : ''}</span>
      ) : (
        day.needs.map((line, i) => {
          // Ligne identique à la semaine type : affichée en discret ; le
          // reste (ajouté ou modifié pour cette date) ressort.
          const fromWeekly = !isException || weeklyLines.some((w) => sameSlot(w, line) && w.count === line.count);
          return (
            <div key={i} style={{ ...styles.line, ...(fromWeekly ? styles.lineWeekly : styles.lineException) }}>
              <span style={styles.lineText}>
                {line.count > 1 ? <strong>{line.count}× </strong> : null}
                {line.startTime}–{line.endTime}
                {line.roleNeeded ? ` · ${line.roleNeeded}` : ''}
              </span>
              {editable ? (
                <button
                  className="btn btn-icon"
                  style={styles.lineRemove}
                  title="Retirer ce besoin pour cette date"
                  onClick={() => onRemoveLine(i)}
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  tray: {
    position: 'sticky',
    top: 0,
    zIndex: 5,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.md,
    boxShadow: shadows.sm,
  },
  form: { display: 'flex', alignItems: 'flex-end', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.sm },
  label: { display: 'flex', flexDirection: 'column', gap: 2, fontSize: typography.sizes.xs, color: colors.textSecondary, fontWeight: 600 },
  input: {
    padding: `6px ${spacing.sm}px`,
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
  },
  createButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: `7px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    color: colors.onPrimary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
  },
  templateRow: { display: 'flex', gap: spacing.sm, flexWrap: 'nowrap', overflowX: 'auto', overflowY: 'hidden', paddingBottom: spacing.xs },
  emptyTemplates: { fontSize: typography.sizes.xs, color: colors.textSecondary, fontStyle: 'italic', margin: 0 },
  error: { color: colors.danger, fontSize: typography.sizes.sm, margin: `${spacing.xs}px 0 0` },
  monthNav: { display: 'flex', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm, flexWrap: 'wrap' },
  navButton: {
    width: 30,
    height: 30,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    cursor: 'pointer',
  },
  monthLabel: { fontWeight: 700, color: colors.textPrimary, textTransform: 'capitalize', minWidth: 140, textAlign: 'center' },
  legend: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: typography.sizes.xs, color: colors.textSecondary },
  legendDot: { width: 10, height: 10, borderRadius: 3, display: 'inline-block', marginLeft: spacing.sm },
  calendar: {
    display: 'grid',
    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.border,
    gap: 1,
  },
  weekdayLabel: {
    backgroundColor: colors.background,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  cell: { minHeight: 110, padding: 6, display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
  cellHeader: { display: 'flex', alignItems: 'center', gap: 4, minHeight: 22 },
  dayNumber: {
    width: 22,
    height: 22,
    borderRadius: radius.full,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textPrimary,
  },
  exceptionTag: {
    fontSize: 10,
    fontWeight: 700,
    color: colors.primary,
    backgroundColor: colors.primaryTint,
    borderRadius: radius.full,
    padding: '1px 6px',
  },
  cellButton: {
    border: 'none',
    background: 'transparent',
    color: colors.textSecondary,
    cursor: 'pointer',
    padding: 2,
    display: 'flex',
  },
  unsavedDot: { width: 7, height: 7, borderRadius: radius.full, backgroundColor: colors.warning, flexShrink: 0 },
  saveBar: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    padding: `${spacing.xs}px ${spacing.sm}px`,
    borderRadius: radius.md,
    backgroundColor: colors.warningTint,
    flexWrap: 'wrap',
  },
  saveText: { flex: 1, fontSize: typography.sizes.sm, fontWeight: 600, color: colors.textPrimary },
  cancelButton: {
    padding: `7px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
  },
  closed: { fontSize: typography.sizes.xs, color: colors.textSecondary, fontStyle: 'italic' },
  line: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    borderRadius: radius.sm,
    padding: '2px 4px 2px 6px',
    fontSize: 11,
    lineHeight: 1.3,
    minWidth: 0,
  },
  lineWeekly: { backgroundColor: colors.background, color: colors.textSecondary, border: `1px solid ${colors.border}` },
  lineException: { backgroundColor: colors.primaryTint, color: colors.primary, border: `1px solid ${colors.primary}`, fontWeight: 600 },
  lineText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  lineRemove: {
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    padding: 1,
    display: 'flex',
    opacity: 0.7,
    flexShrink: 0,
  },
  overlayChip: {
    display: 'flex',
    flexDirection: 'column',
    padding: spacing.sm,
    borderRadius: radius.md,
    fontSize: typography.sizes.sm,
    boxShadow: shadows.md,
    width: 132,
    cursor: 'grabbing',
  },
};
