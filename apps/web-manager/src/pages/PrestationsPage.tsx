import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, FileDown, History, Lock, Pencil, Plus, RefreshCw, RotateCcw, X, Clock } from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type {
  PayCodeDefinition,
  PayPeriod,
  User,
  WorkEntry,
  WorkEntryAnomaly,
  WorkEntryAnomalyKind,
} from '@horaires/shared-types';
import { apiClient } from '../services/AuthService';
import { queryKeys, useSiteScope, useUsers } from '../lib/queries';
import { useAuth } from '../services/AuthService';
import { SiteSelect } from '../components/SiteSelect';
import { dialogStyles } from '../components/ContractDialog';
import { PayrollExportDialog } from '../components/PayrollExportDialog';
import { RegularizeDialog } from '../components/RegularizeDialog';
import { TimeEntriesDialog } from '../components/TimeEntriesDialog';
import { type ErrorContext } from '@horaires/api-client';
import { failure, type ErrorState } from '../lib/errors';
import { ErrorNotice, loadError } from '../components/ErrorNotice';

const NO_ENTRIES: WorkEntry[] = [];
const NO_ANOMALIES: WorkEntryAnomaly[] = [];
const NO_CODES: PayCodeDefinition[] = [];
const NO_USERS: User[] = [];
const NO_PERIODS: PayPeriod[] = [];

const ANOMALY_LABELS: Record<WorkEntryAnomalyKind, string> = {
  missing_clock_out: 'Départ non pointé',
  shift_without_clock_in: 'Shift sans pointage',
  clock_in_without_shift: 'Pointage sans shift',
  overtime_possible: 'Heures sup possibles',
};

const OVERTIME_CODES = ['HS', 'HS_VOL', 'HS_HORECA'];

function monthRange(anchor: Date) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const key = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: key(first), to: key(last) };
}

function dayLabel(date: string) {
  return new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' });
}

function qty(e: { quantity: number; unit: string }) {
  return e.unit === 'days' ? `${e.quantity} j` : `${e.quantity.toFixed(2).replace('.', ',')} h`;
}

// Prestations (décision #44) : les heures par code de paie, calculées depuis
// le pointage et les absences, que le manager corrige (motif obligatoire) et
// valide avant l'export vers le secrétariat social. Le pointage brut n'est
// jamais modifié ici.
export function PrestationsPage() {
  const queryClient = useQueryClient();
  const scopeQuery = useSiteScope();
  const managedSites = scopeQuery.data?.managedSites ?? [];
  const users = useUsers().data ?? NO_USERS;
  const [anchor, setAnchor] = useState(() => new Date());
  const [siteId, setSiteId] = useState<string | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [showHandled, setShowHandled] = useState(false);
  const { from, to } = monthRange(anchor);
  const params = { from, to, ...(siteId ? { siteId } : {}) };

  const codesQuery = useQuery({ queryKey: [...queryKeys.workEntries, 'codes'], queryFn: () => apiClient.getWorkEntryCodes(), staleTime: Infinity });
  const entriesQuery = useQuery({ queryKey: [...queryKeys.workEntries, 'list', params], queryFn: () => apiClient.getWorkEntries(params) });
  const anomaliesQuery = useQuery({ queryKey: [...queryKeys.workEntries, 'anomalies', params], queryFn: () => apiClient.getWorkEntryAnomalies(params) });
  const codes = codesQuery.data ?? NO_CODES;
  const codeById = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);
  const entries = entriesQuery.data ?? NO_ENTRIES;
  const anomalies = anomaliesQuery.data ?? NO_ANOMALIES;

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ErrorState>(null);
  const [busy, setBusy] = useState(false);
  const [entryDialog, setEntryDialog] = useState<{ entry: WorkEntry | null; userId?: string; date?: string } | null>(null);
  const [commentDialog, setCommentDialog] = useState<
    | { action: 'dismiss' | 'unvalidate'; entry: WorkEntry }
    | { action: 'ack'; anomaly: WorkEntryAnomaly }
    | { action: 'reopen'; period: PayPeriod }
    | null
  >(null);
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const month = from.slice(0, 7);
  const periodsQuery = useQuery({ queryKey: [...queryKeys.workEntries, 'periods', month], queryFn: () => apiClient.getPayPeriods(month) });
  const periods = periodsQuery.data ?? NO_PERIODS;
  const shownPeriods = siteId ? periods.filter((p) => p.siteId === siteId) : periods;
  // Clôture par magasin (décision #45) : une ligne d'un magasin clôturé ne
  // se modifie plus (le serveur le refuserait de toute façon) ; une ligne
  // sans magasin est figée dès qu'un magasin a clôturé.
  const closedSites = useMemo(() => new Set(periods.filter((p) => p.status === 'closed').map((p) => p.siteId)), [periods]);
  const lockedFor = (lineSiteId: string | null) => (lineSiteId ? closedSites.has(lineSiteId) : closedSites.size > 0);
  const allLocked = shownPeriods.length > 0 && shownPeriods.every((p) => p.status === 'closed');
  const [overtime, setOvertime] = useState<{ anomaly: WorkEntryAnomaly; entry: WorkEntry } | null>(null);
  const [historyOf, setHistoryOf] = useState<WorkEntry | null>(null);
  const [exportFor, setExportFor] = useState<PayPeriod | null>(null);
  const [regularizing, setRegularizing] = useState<WorkEntryAnomaly | null>(null);
  // Fenêtre « Pointages » : les pointages bruts d'un jour et leurs
  // corrections (décision #52).
  const [entriesOf, setEntriesOf] = useState<{ userId: string; siteId: string; date: string; name: string } | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.workEntries });

  // Source des prestations des magasins affichés (décision #47) : pointage
  // ou horaire publié.
  const allSites = scopeQuery.data?.sites ?? managedSites;
  const sourceOf = (id: string) => allSites.find((site) => site.id === id)?.workSource ?? 'clock';
  const shownSources = new Set((siteId ? [siteId] : managedSites.map((site) => site.id)).map(sourceOf));
  const computeLabel =
    shownSources.size > 1 ? 'Calculer les prestations' : shownSources.has('schedule') ? 'Calculer depuis l’horaire' : 'Calculer depuis le pointage';

  const run = async (action: () => Promise<unknown>, context: ErrorContext, success?: string) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await action();
      if (success) setNotice(success);
      await refresh();
    } catch (err) {
      setError(failure(err, context, () => run(action, context, success)));
    } finally {
      setBusy(false);
    }
  };

  const recompute = () =>
    run(async () => {
      const r = await apiClient.recomputeWorkEntries(params);
      setNotice(
        r.created + r.updated + r.removed === 0
          ? 'Tout est à jour : rien à recalculer.'
          : `Calcul terminé : ${r.created} ligne(s) ajoutée(s), ${r.updated} mise(s) à jour, ${r.removed} retirée(s). Les lignes validées ou corrigées n'ont pas été touchées.`,
      );
      if (r.skippedSites.length > 0) {
        setNotice((n) => `${n ?? ''} Mois clôturé, non recalculé : ${r.skippedSites.join(', ')}.`.trim());
      }
    }, 'computeWorkEntries');

  const visible = entries.filter((e) => showDismissed || e.status !== 'dismissed');
  // Une anomalie marquée traitée n'est plus « à vérifier » : rangée à part.
  const openAnomalies = anomalies.filter((a) => !a.acknowledged);
  const handledAnomalies = anomalies.filter((a) => a.acknowledged);
  const drafts = entries.filter((e) => e.status === 'draft' && !lockedFor(e.siteId));
  const validated = entries.filter((e) => e.status === 'validated');

  // Par employé, puis par jour.
  const byEmployee = useMemo(() => {
    const map = new Map<string, { name: string; entries: WorkEntry[] }>();
    for (const e of visible) {
      const name = e.user ? `${e.user.lastName} ${e.user.firstName}` : 'Employé';
      const group = map.get(e.userId) ?? { name, entries: [] };
      group.entries.push(e);
      map.set(e.userId, group);
    }
    return [...map.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [visible]);

  // Jours où des heures sup sont déjà reconnues : plus de signal « +X min ».
  const overtimeRecognized = useMemo(
    () =>
      new Set(
        entries
          .filter((e) => OVERTIME_CODES.includes(e.code) && e.status !== 'dismissed')
          .map((e) => `${e.userId}|${e.date.slice(0, 10)}`),
      ),
    [entries],
  );

  const prestNormFor = (a: WorkEntryAnomaly) =>
    entries.find((e) => e.userId === a.userId && e.date.slice(0, 10) === a.date && e.code === 'PREST_NORM' && e.status === 'draft');

  // Une ligne d'anomalie, avec ses actions (sauf si traitée ou magasin clôturé).
  const renderAnomaly = (a: WorkEntryAnomaly) => {
    const locked = lockedFor(a.siteId);
    const prest = a.kind === 'overtime_possible' && !locked ? prestNormFor(a) : undefined;
    const handled = a.acknowledged;
    return (
      <div key={a.key} style={{ ...styles.anomalyRow, ...(handled ? { opacity: 0.55 } : {}) }}>
        <span style={styles.anomalyKind}>{ANOMALY_LABELS[a.kind]}</span>
        <span style={styles.anomalyWho}>
          {a.name} · {dayLabel(a.date)}
        </span>
        <span style={styles.anomalyDetail}>
          {a.detail}
          {handled ? <em> — Traitée : « {handled.comment} »</em> : null}
        </span>
        {!handled && !locked ? (
          <button className="btn" style={styles.linkButton} onClick={() => setCommentDialog({ action: 'ack', anomaly: a })}>
            Marquer traitée
          </button>
        ) : null}
        {!handled && prest ? (
          <button className="btn" style={styles.linkButton} onClick={() => setOvertime({ anomaly: a, entry: prest })}>
            Reconnaître des heures sup
          </button>
        ) : null}
        {a.siteId && a.kind !== 'shift_without_clock_in' ? (
          <button
            className="btn"
            style={styles.linkButton}
            onClick={() => setEntriesOf({ userId: a.userId, siteId: a.siteId, date: a.date, name: a.name })}
          >
            Voir les pointages
          </button>
        ) : null}
        {(a.kind === 'shift_without_clock_in' || a.kind === 'missing_clock_out') && !handled && !locked ? (
          <button className="btn" style={styles.linkButton} onClick={() => setRegularizing(a)}>
            {a.kind === 'missing_clock_out' ? "Saisir l'heure de départ" : 'Régulariser'}
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <div>
      <div style={styles.headerRow}>
        <div>
          <h1 style={styles.title}>Prestations</h1>
          <p style={styles.intro}>
            Les heures par code de paie, calculées depuis le pointage (ou l'horaire publié, selon le réglage du
            magasin dans Sites) et les absences. Corrigez ce qui doit l'être
            (motif obligatoire, tout est tracé), puis validez : seules les prestations validées partiront vers le
            secrétariat social. Le pointage brut n'est jamais modifié.
          </p>
        </div>
      </div>

      <div style={styles.toolbar}>
        <button className="btn btn-icon" style={styles.navButton} onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1))}>
          <ChevronLeft size={16} />
        </button>
        <span style={styles.month}>{anchor.toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' })}</span>
        <button className="btn btn-icon" style={styles.navButton} onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))}>
          <ChevronRight size={16} />
        </button>
        <SiteSelect
          sites={managedSites}
          value={siteId}
          onChange={(id) => setSiteId(id || null)}
          allOptionLabel={scopeQuery.data?.scope.allSites === false ? 'Tous mes magasins' : 'Tous les magasins'}
        />
        <div style={{ flex: 1 }} />
        <button className="btn" style={styles.secondaryButton} disabled={busy || allLocked} onClick={() => setEntryDialog({ entry: null })}>
          <Plus size={15} /> Ajouter une prestation
        </button>
        <button className="btn btn-gradient" style={styles.primaryButton} disabled={busy || allLocked} onClick={() => void recompute()}>
          <RefreshCw size={15} /> {computeLabel}
        </button>
      </div>

      <div style={styles.summary}>
        <span style={styles.chip}>{drafts.length} en brouillon</span>
        <span style={{ ...styles.chip, color: colors.success, backgroundColor: colors.successTint }}>{validated.length} validées</span>
        <span style={{ ...styles.chip, ...(openAnomalies.length > 0 ? { color: colors.warning, backgroundColor: colors.warningTint } : {}) }}>
          {openAnomalies.length} anomalie{openAnomalies.length > 1 ? 's' : ''} à vérifier
        </span>
        <label style={styles.toggle}>
          <input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} />
          Afficher les lignes écartées
        </label>
        <div style={{ flex: 1 }} />
        {drafts.length > 0 ? (
          <button
            className="btn"
            style={styles.validateButton}
            disabled={busy}
            onClick={() =>
              void run(() => apiClient.validateWorkEntries(drafts.map((e) => e.id)), 'saveWorkEntry', `${drafts.length} prestation(s) validée(s).`)
            }
          >
            <Check size={15} /> Valider tous les brouillons ({drafts.length})
          </button>
        ) : null}
      </div>

      {shownPeriods.map((p) => (
        <PeriodBanner
          key={p.siteId}
          period={p}
          fromSchedule={sourceOf(p.siteId) === 'schedule'}
          isAdmin={isAdmin}
          busy={busy}
          onReview={() =>
            void run(
              () => apiClient.reviewPayPeriod(month, p.siteId),
              'closePeriod',
              `${p.siteName} : période mise en revue, terminez les validations avant la clôture.`,
            )
          }
          onClose={() =>
            void run(
              () => apiClient.closePayPeriod(month, p.siteId),
              'closePeriod',
              `${p.siteName} : mois clôturé, plus aucune prestation de ce magasin ne peut être modifiée pour ce mois.`,
            )
          }
          onReopen={() => setCommentDialog({ action: 'reopen', period: p })}
          onExport={() => setExportFor(p)}
          onCompute={() =>
            void run(async () => {
              const r = await apiClient.recomputeWorkEntries({ from, to, siteId: p.siteId });
              setNotice(
                `${p.siteName} : ${r.created} ligne(s) ajoutée(s), ${r.updated} mise(s) à jour, ${r.removed} retirée(s). Vérifiez-les puis validez-les.`,
              );
            }, 'computeWorkEntries')
          }
        />
      ))}

      {notice ? <p style={styles.notice}>{notice}</p> : null}
      <ErrorNotice error={error} />

      {openAnomalies.length > 0 ? (
        <section style={styles.anomalies}>
          <h2 style={styles.sectionTitle}>
            <AlertTriangle size={17} color={colors.warning} /> À vérifier
          </h2>
          {openAnomalies.map((a) => renderAnomaly(a))}
        </section>
      ) : null}
      {handledAnomalies.length > 0 ? (
        <div style={{ marginBottom: spacing.md }}>
          <button className="btn" style={styles.linkButton} onClick={() => setShowHandled((v) => !v)}>
            {showHandled ? 'Masquer' : 'Afficher'} {handledAnomalies.length} anomalie{handledAnomalies.length > 1 ? 's' : ''} déjà traitée
            {handledAnomalies.length > 1 ? 's' : ''}
          </button>
          {showHandled ? handledAnomalies.map((a) => renderAnomaly(a)) : null}
        </div>
      ) : null}

      {loadError('loadWorkEntries', entriesQuery, codesQuery, anomaliesQuery, periodsQuery) ?? (entriesQuery.isPending ? (
        <p style={styles.muted}>Chargement…</p>
      ) : byEmployee.length === 0 ? (
        <p style={styles.muted}>
          Aucune prestation pour cette période. Cliquez sur « {computeLabel} » pour les générer.
        </p>
      ) : (
        byEmployee.map(([userId, group]) => {
          const groupDrafts = group.entries.filter((e) => e.status === 'draft' && !lockedFor(e.siteId));
          const hours = group.entries
            .filter((e) => e.status !== 'dismissed' && e.unit === 'hours' && codeById.get(e.code)?.family === 'worked')
            .reduce((n, e) => n + e.quantity, 0);
          const days = group.entries.filter((e) => e.status !== 'dismissed' && e.unit === 'days').reduce((n, e) => n + e.quantity, 0);
          return (
            <section key={userId} style={styles.employee}>
              <div style={styles.employeeHeader}>
                <strong style={styles.employeeName}>{group.name}</strong>
                <span style={styles.muted}>
                  {hours.toFixed(2).replace('.', ',')} h prestées{days > 0 ? ` · ${days} j d'absence` : ''}
                </span>
                <div style={{ flex: 1 }} />
                {groupDrafts.length > 0 ? (
                  <button
                    className="btn"
                    style={styles.linkButton}
                    disabled={busy}
                    onClick={() => void run(() => apiClient.validateWorkEntries(groupDrafts.map((e) => e.id)), 'saveWorkEntry')}
                  >
                    {groupDrafts.length > 1 ? `Valider ses ${groupDrafts.length} brouillons` : 'Valider son brouillon'}
                  </button>
                ) : null}
              </div>
              <table style={styles.table}>
                <tbody>
                  {group.entries.map((e) => {
                    const def = codeById.get(e.code);
                    const overtimeMinutes = e.meta?.overtimeMinutes;
                    return (
                      <tr key={e.id} style={{ ...(e.status === 'dismissed' ? { opacity: 0.45 } : {}) }}>
                        <td style={{ ...styles.td, width: 110, textTransform: 'capitalize' }}>{dayLabel(e.date)}</td>
                        <td style={styles.td}>
                          <code style={styles.code}>{e.code}</code> <span style={styles.codeLabel}>{def?.label ?? ''}</span>
                          {e.reason ? <span style={styles.reason}> · {e.reason}</span> : null}
                          {overtimeMinutes && e.status === 'draft' && !overtimeRecognized.has(`${e.userId}|${e.date.slice(0, 10)}`) ? (
                            <span style={styles.flag}>+{Math.round(overtimeMinutes)} min vs prévu</span>
                          ) : null}
                        </td>
                        <td style={{ ...styles.td, width: 80, textAlign: 'right', fontWeight: 700 }}>{qty(e)}</td>
                        <td style={{ ...styles.td, width: 90 }}>
                          <span style={styles.origin}>{e.origin === 'computed' ? 'calculé' : 'corrigé'}</span>
                        </td>
                        <td style={{ ...styles.td, width: 90 }}>
                          <span
                            style={{
                              ...styles.status,
                              ...(e.status === 'validated'
                                ? { color: colors.success, backgroundColor: colors.successTint }
                                : e.status === 'dismissed'
                                  ? { color: colors.textSecondary }
                                  : {}),
                            }}
                          >
                            {e.status === 'draft' ? 'brouillon' : e.status === 'validated' ? 'validé' : 'écarté'}
                          </span>
                        </td>
                        <td style={{ ...styles.td, width: 140, textAlign: 'right' }}>
                          {e.siteId && def?.family === 'worked' && sourceOf(e.siteId) === 'clock' ? (
                            <IconButton
                              title="Voir et corriger les pointages de ce jour"
                              onClick={() => setEntriesOf({ userId: e.userId, siteId: e.siteId!, date: e.date.slice(0, 10), name: group.name })}
                            >
                              <Clock size={13} />
                            </IconButton>
                          ) : null}
                          {lockedFor(e.siteId) ? null : e.status === 'draft' ? (
                            <>
                              <IconButton title="Valider" onClick={() => void run(() => apiClient.validateWorkEntries([e.id]), 'saveWorkEntry')}>
                                <Check size={14} />
                              </IconButton>
                              <IconButton title="Corriger" onClick={() => setEntryDialog({ entry: e })}>
                                <Pencil size={13} />
                              </IconButton>
                              <IconButton title="Écarter" onClick={() => setCommentDialog({ entry: e, action: 'dismiss' })}>
                                <X size={14} />
                              </IconButton>
                            </>
                          ) : e.status === 'validated' ? (
                            <IconButton title="Dévalider" onClick={() => setCommentDialog({ entry: e, action: 'unvalidate' })}>
                              <RotateCcw size={13} />
                            </IconButton>
                          ) : null}
                          <IconButton title="Historique" onClick={() => setHistoryOf(e)}>
                            <History size={13} />
                          </IconButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })
      ))}

      {entryDialog ? (
        <EntryDialog
          entry={entryDialog.entry}
          defaults={{ userId: entryDialog.userId, date: entryDialog.date }}
          codes={codes}
          users={users.filter((u) => u.status !== 'disabled')}
          onClose={() => setEntryDialog(null)}
          onSave={async (payload) => {
            if (entryDialog.entry) {
              await apiClient.updateWorkEntry(entryDialog.entry.id, payload);
            } else {
              await apiClient.createWorkEntry({ ...payload, userId: payload.userId!, date: payload.date! });
            }
            await refresh();
          }}
        />
      ) : null}

      {commentDialog ? (
        <CommentDialog
          title={
            commentDialog.action === 'dismiss'
              ? 'Écarter cette prestation ?'
              : commentDialog.action === 'unvalidate'
                ? 'Dévalider cette prestation ?'
                : commentDialog.action === 'ack'
                  ? 'Marquer cette anomalie comme traitée ?'
                  : 'Rouvrir la période ?'
          }
          help={
            commentDialog.action === 'dismiss'
              ? "Elle ne sera pas exportée, et le recalcul ne la recréera pas. Indiquez pourquoi (pointage erroné, doublon…)."
              : commentDialog.action === 'unvalidate'
                ? 'Elle repasse en brouillon pour être corrigée. Indiquez pourquoi.'
                : commentDialog.action === 'ack'
                  ? `${commentDialog.anomaly.name} · ${dayLabel(commentDialog.anomaly.date)} — ${commentDialog.anomaly.detail} Elle ne bloquera plus la clôture. Indiquez pourquoi elle est normale (ex. renfort demandé, heures sup refusées).`
                  : `Les prestations de ${'period' in commentDialog ? commentDialog.period.siteName : ''} pour ce mois redeviennent modifiables. Chaque correction sera tracée et le prochain export de ce magasin sera rectificatif. Indiquez pourquoi.`
          }
          confirmLabel={
            commentDialog.action === 'dismiss'
              ? 'Écarter'
              : commentDialog.action === 'unvalidate'
                ? 'Dévalider'
                : commentDialog.action === 'ack'
                  ? 'Marquer traitée'
                  : 'Rouvrir'
          }
          onClose={() => setCommentDialog(null)}
          onConfirm={async (comment) => {
            const d = commentDialog;
            if (d.action === 'dismiss') await apiClient.dismissWorkEntry(d.entry.id, comment);
            else if (d.action === 'unvalidate') await apiClient.unvalidateWorkEntry(d.entry.id, comment);
            else if (d.action === 'ack') await apiClient.acknowledgeWorkAnomaly(d.anomaly.key, comment, d.anomaly.siteId);
            else if ('period' in d) await apiClient.reopenPayPeriod(month, d.period.siteId, comment);
            await refresh();
          }}
        />
      ) : null}

      {overtime ? (
        <OvertimeDialog
          anomaly={overtime.anomaly}
          entry={overtime.entry}
          codes={codes.filter((c) => OVERTIME_CODES.includes(c.code))}
          onClose={() => setOvertime(null)}
          onConfirm={async (code, hours, comment) => {
            const { entry } = overtime;
            const remaining = Math.round((entry.quantity - hours) * 100) / 100;
            await apiClient.updateWorkEntry(entry.id, { quantity: remaining, comment });
            await apiClient.createWorkEntry({
              userId: entry.userId,
              siteId: entry.siteId ?? undefined,
              date: entry.date.slice(0, 10),
              code,
              quantity: hours,
              unit: 'hours',
              comment,
            });
            await refresh();
          }}
        />
      ) : null}

      {regularizing ? (
        <RegularizeDialog
          anomaly={regularizing}
          onClose={() => setRegularizing(null)}
          onDone={async (message) => {
            setNotice(message);
            await refresh();
          }}
        />
      ) : null}

      {entriesOf ? (
        <TimeEntriesDialog
          {...entriesOf}
          locked={lockedFor(entriesOf.siteId)}
          onClose={() => setEntriesOf(null)}
          onChanged={async (message) => {
            setNotice(message);
            await refresh();
          }}
        />
      ) : null}

      {exportFor ? (
        <PayrollExportDialog month={month} siteId={exportFor.siteId} siteName={exportFor.siteName} onClose={() => setExportFor(null)} />
      ) : null}

      {historyOf ? <HistoryDialog entry={historyOf} users={users} onClose={() => setHistoryOf(null)} /> : null}
    </div>
  );
}

const PERIOD_STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  open: { label: 'Ouverte', bg: colors.primaryTint, fg: colors.primary },
  in_review: { label: 'En revue', bg: colors.warningTint, fg: colors.warning },
  closed: { label: 'Clôturée', bg: colors.successTint, fg: colors.success },
  reopened: { label: 'Rouverte', bg: colors.dangerTint, fg: colors.danger },
};

// État du mois d'UN magasin et ce qui empêche de le clôturer (décision
// #45). Mise en revue, clôture et réouverture : admin uniquement.
function PeriodBanner({
  period,
  fromSchedule,
  isAdmin,
  busy,
  onReview,
  onClose,
  onReopen,
  onExport,
  onCompute,
}: {
  period: PayPeriod;
  fromSchedule: boolean;
  isAdmin: boolean;
  busy: boolean;
  onReview: () => void;
  onClose: () => void;
  onReopen: () => void;
  onExport: () => void;
  onCompute: () => void;
}) {
  const status = PERIOD_STATUS[period.status];
  const c = period.checklist;
  const items = c
    ? [
        {
          ok: c.notComputed === 0,
          label: fromSchedule
            ? c.notComputed === 0
              ? 'Horaire entièrement calculé'
              : `${c.notComputed} prestation(s) de l'horaire pas encore calculée(s)`
            : c.notComputed === 0
              ? 'Pointages tous calculés'
              : `${c.notComputed} pointage(s) pas encore transformé(s) en prestations`,
        },
        { ok: c.drafts === 0, label: c.drafts === 0 ? 'Tout est validé' : `${c.drafts} brouillon(s) à valider` },
        { ok: c.openAnomalies === 0, label: c.openAnomalies === 0 ? 'Anomalies traitées' : `${c.openAnomalies} anomalie(s) à traiter` },
        ...(c.unassigned
          ? [
              {
                ok: false,
                label: `${c.unassigned.count} prestation(s) sans magasin (${c.unassigned.employees.join(', ')}) — rattachez-les à un magasin dans Équipe, puis recalculez`,
              },
            ]
          : []),
      ]
    : [];
  const ready = c !== null && items.every((i) => i.ok);
  return (
    <div style={styles.period}>
      <div style={styles.periodHead}>
        {period.status === 'closed' ? <Lock size={16} color={colors.success} /> : null}
        <strong>Période de paie · {period.siteName}</strong>
        {fromSchedule ? <span style={styles.muted}>prestations depuis l'horaire</span> : null}
        <span style={{ ...styles.periodStatus, backgroundColor: status.bg, color: status.fg }}>{status.label}</span>
        {period.status === 'closed' && period.closedAt ? (
          <span style={styles.muted}>
            le {new Date(period.closedAt).toLocaleDateString('fr-BE')} — plus aucune prestation de ce magasin ne peut être modifiée pour ce mois.
          </span>
        ) : null}
        {period.status === 'reopened' && period.reopenReason ? (
          <span style={styles.muted}>Rouverte : « {period.reopenReason} »</span>
        ) : null}
        <div style={{ flex: 1 }} />
        {isAdmin && period.status === 'open' ? (
          <button className="btn" style={styles.linkButton} disabled={busy} onClick={onReview}>
            Mettre en revue
          </button>
        ) : null}
        {isAdmin && period.status !== 'closed' ? (
          <button
            className="btn"
            style={{ ...styles.validateButton, ...(ready && period.ended ? {} : { opacity: 0.5 }) }}
            disabled={busy || !ready || !period.ended}
            title={!period.ended ? 'Le mois n’est pas terminé' : ready ? undefined : 'Réglez d’abord les points ci-contre'}
            onClick={onClose}
          >
            <Lock size={14} /> Clôturer {period.siteName}
          </button>
        ) : null}
        {isAdmin && period.status === 'closed' ? (
          <>
            <button className="btn" style={styles.secondaryButton} disabled={busy} onClick={onReopen}>
              Rouvrir
            </button>
            <button className="btn btn-gradient" style={styles.primaryButton} disabled={busy} onClick={onExport}>
              <FileDown size={15} /> Exporter pour le secrétariat social
            </button>
          </>
        ) : null}
      </div>
      {items.length > 0 ? (
        <div style={styles.checklist}>
          {items.map((i) => (
            <span key={i.label} style={{ ...styles.checkItem, color: i.ok ? colors.success : colors.warning }}>
              {i.ok ? '✓' : '•'} {i.label}
            </span>
          ))}
          {c && c.notComputed > 0 ? (
            <button className="btn" style={styles.linkButton} disabled={busy} onClick={onCompute}>
              Calculer ce magasin
            </button>
          ) : null}
          {!period.ended ? <span style={styles.muted}>Mois en cours : clôture possible une fois terminé.</span> : null}
        </div>
      ) : null}
      {c && c.notComputed > 0 ? (
        <p style={{ ...styles.muted, margin: `${spacing.xs}px 0 0` }}>
          {fromSchedule
            ? "Des shifts publiés et terminés ou des absences de ce mois n'ont pas encore de ligne de prestation : le calcul n'a pas été lancé pour ce magasin, ou l'horaire a changé depuis."
            : "Des arrivées/départs pointés ou des absences de ce mois n'ont pas encore de ligne de prestation : le calcul n'a pas été lancé pour ce magasin, ou il y a eu de nouveaux pointages depuis."}
        </p>
      ) : null}
    </div>
  );
}

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className="btn btn-icon" style={styles.iconButton} title={title} aria-label={title} onClick={onClick}>
      {children}
    </button>
  );
}

// Ajout ou correction d'une prestation — motif obligatoire, tracé.
function EntryDialog({
  entry,
  defaults,
  codes,
  users,
  onClose,
  onSave,
}: {
  entry: WorkEntry | null;
  defaults: { userId?: string; date?: string };
  codes: PayCodeDefinition[];
  users: User[];
  onClose: () => void;
  onSave: (payload: {
    userId?: string;
    date?: string;
    code: string;
    quantity: number;
    unit: 'hours' | 'days';
    reason?: string;
    comment: string;
  }) => Promise<void>;
}) {
  const [userId, setUserId] = useState(entry?.userId ?? defaults.userId ?? '');
  const [date, setDate] = useState(entry?.date.slice(0, 10) ?? defaults.date ?? '');
  const [code, setCode] = useState(entry?.code ?? 'PREST_NORM');
  const def = codes.find((c) => c.code === code);
  const [unit, setUnit] = useState<'hours' | 'days'>(entry?.unit ?? (def?.unit === 'days' ? 'days' : 'hours'));
  const [quantity, setQuantity] = useState(entry ? String(entry.quantity).replace('.', ',') : '');
  const [reason, setReason] = useState(entry?.reason ?? '');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [saving, setSaving] = useState(false);

  const changeCode = (next: string) => {
    setCode(next);
    const d = codes.find((c) => c.code === next);
    if (d?.unit === 'days') setUnit('days');
    if (d?.unit === 'hours') setUnit('hours');
  };

  const save = async () => {
    const q = Number(quantity.replace(',', '.'));
    if (!entry && (!userId || !date)) return setError('Employé et date sont obligatoires.');
    if (!q || q <= 0 || q > 24) return setError('Quantité invalide.');
    if (def?.requiresReason && !reason.trim()) return setError('Le motif est obligatoire pour ce code.');
    if (comment.trim().length < 3) return setError('Indiquez la raison de cette correction.');
    setSaving(true);
    setError(null);
    try {
      await onSave({ userId, date, code, quantity: q, unit, reason: reason.trim() || undefined, comment: comment.trim() });
      onClose();
    } catch (err) {
      setError(failure(err, 'saveWorkEntry'));
    } finally {
      setSaving(false);
    }
  };

  const s = dialogStyles;
  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>{entry ? 'Corriger la prestation' : 'Ajouter une prestation'}</h2>
          <p style={s.subtitle}>Tracé avec votre nom, la date et le motif. Le pointage brut n'est pas modifié.</p>
        </div>
        {!entry ? (
          <div style={{ display: 'flex', gap: 12 }}>
            <label style={{ ...s.field, flex: 2 }}>
              <span style={s.label}>Employé</span>
              <select style={s.input} value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Choisir…</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.firstName} {u.lastName}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ ...s.field, flex: 1 }}>
              <span style={s.label}>Date</span>
              <input type="date" style={s.input} value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
        ) : null}
        <label style={s.field}>
          <span style={s.label}>Code</span>
          <select style={s.input} value={code} onChange={(e) => changeCode(e.target.value)}>
            {codes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: 'flex', gap: 12 }}>
          <label style={{ ...s.field, flex: 1 }}>
            <span style={s.label}>Quantité</span>
            <input style={s.input} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <label style={{ ...s.field, flex: 1 }}>
            <span style={s.label}>Unité</span>
            <select
              style={s.input}
              value={unit}
              disabled={def?.unit !== 'hours_or_days'}
              onChange={(e) => setUnit(e.target.value as 'hours' | 'days')}
            >
              <option value="hours">Heures</option>
              <option value="days">Jours</option>
            </select>
          </label>
        </div>
        {def?.requiresReason ? (
          <label style={s.field}>
            <span style={s.label}>Motif (exporté)</span>
            <input style={s.input} value={reason} maxLength={200} placeholder="ex. mariage, force majeure…" onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : null}
        <label style={s.field}>
          <span style={s.label}>Pourquoi cette {entry ? 'correction' : 'prestation'} ?</span>
          <input style={s.input} value={comment} maxLength={500} placeholder="ex. oubli de pointage, justificatif reçu…" onChange={(e) => setComment(e.target.value)} />
        </label>
        <ErrorNotice error={error} onRetry={save} />
        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={s.primaryButton} disabled={saving} onClick={() => void save()}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CommentDialog({
  title,
  help,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  help: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (comment: string) => Promise<void>;
}) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [saving, setSaving] = useState(false);
  const s = dialogStyles;
  const confirm = async () => {
    if (comment.trim().length < 3) return setError('Indiquez un motif.');
    setSaving(true);
    try {
      await onConfirm(comment.trim());
      onClose();
    } catch (err) {
      setError(failure(err, 'saveWorkEntry'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>{title}</h2>
          <p style={s.subtitle}>{help}</p>
        </div>
        <input style={s.input} autoFocus value={comment} maxLength={500} placeholder="Motif" onChange={(e) => setComment(e.target.value)} />
        <ErrorNotice error={error} onRetry={confirm} />
        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={s.primaryButton} disabled={saving} onClick={() => void confirm()}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// Heures sup : jamais déduites automatiquement (spec). Le manager reconnaît
// une partie des heures prestées sous le code de son choix.
function OvertimeDialog({
  anomaly,
  entry,
  codes,
  onClose,
  onConfirm,
}: {
  anomaly: WorkEntryAnomaly;
  entry: WorkEntry;
  codes: PayCodeDefinition[];
  onClose: () => void;
  onConfirm: (code: string, hours: number, comment: string) => Promise<void>;
}) {
  const suggested = Math.round(((entry.meta?.overtimeMinutes ?? 0) / 60) * 100) / 100;
  const [code, setCode] = useState(codes[0]?.code ?? 'HS');
  const [hours, setHours] = useState(String(suggested).replace('.', ','));
  const [comment, setComment] = useState('');
  const [error, setError] = useState<ErrorState>(null);
  const [saving, setSaving] = useState(false);
  const s = dialogStyles;
  const confirm = async () => {
    const h = Number(hours.replace(',', '.'));
    if (!h || h <= 0 || h >= entry.quantity) return setError(`Entre 0 et ${entry.quantity} h.`);
    if (comment.trim().length < 3) return setError('Indiquez un motif.');
    setSaving(true);
    try {
      await onConfirm(code, h, comment.trim());
      onClose();
    } catch (err) {
      setError(failure(err, 'saveWorkEntry'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.box} onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 style={s.title}>Reconnaître des heures sup</h2>
          <p style={s.subtitle}>
            {anomaly.name} · {dayLabel(anomaly.date)} — {anomaly.detail} Les heures choisies passent de PREST_NORM au code
            d'heures sup ; le reste reste en heures normales.
          </p>
        </div>
        <label style={s.field}>
          <span style={s.label}>Code</span>
          <select style={s.input} value={code} onChange={(e) => setCode(e.target.value)}>
            {codes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </select>
          {codes.find((c) => c.code === code)?.jointCommittee ? (
            <span style={s.hint}>Uniquement en CP {codes.find((c) => c.code === code)?.jointCommittee}.</span>
          ) : null}
        </label>
        <label style={s.field}>
          <span style={s.label}>Heures</span>
          <input style={s.input} inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label style={s.field}>
          <span style={s.label}>Motif</span>
          <input style={s.input} value={comment} maxLength={500} placeholder="ex. rush du samedi, accord du travailleur…" onChange={(e) => setComment(e.target.value)} />
        </label>
        <ErrorNotice error={error} onRetry={confirm} />
        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Annuler
          </button>
          <button className="btn" style={s.primaryButton} disabled={saving} onClick={() => void confirm()}>
            Reconnaître
          </button>
        </div>
      </div>
    </div>
  );
}

const ACTION_LABELS: Record<string, string> = {
  create: 'Créée',
  update: 'Corrigée',
  validate: 'Validée',
  unvalidate: 'Dévalidée',
  dismiss: 'Écartée',
  delete: 'Retirée',
};

function HistoryDialog({ entry, users, onClose }: { entry: WorkEntry; users: User[]; onClose: () => void }) {
  const query = useQuery({ queryKey: [...queryKeys.workEntries, 'history', entry.id], queryFn: () => apiClient.getWorkEntryHistory(entry.id) });
  const nameOf = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? `${u.firstName} ${u.lastName}` : 'Système';
  };
  const s = dialogStyles;
  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.box} onClick={(e) => e.stopPropagation()}>
        <h2 style={s.title}>
          Historique · {entry.code} {dayLabel(entry.date)}
        </h2>
        {loadError('loadWorkEntries', query) ?? (query.isPending ? (
          <p style={s.hint}>Chargement…</p>
        ) : (
          (query.data ?? []).map((h) => (
            <div key={h.id} style={styles.historyRow}>
              <strong>{ACTION_LABELS[h.action] ?? h.action}</strong>
              <span style={styles.muted}>
                {new Date(h.at).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' })} · {nameOf(h.by)}
              </span>
              {h.before && h.after && h.action === 'update' ? (
                <span style={styles.muted}>
                  {String(h.before.code)} {String(h.before.quantity)} → {String(h.after.code)} {String(h.after.quantity)}
                </span>
              ) : null}
              {h.comment ? <span>« {h.comment} »</span> : null}
            </div>
          ))
        ))}
        <div style={s.actions}>
          <button className="btn" style={s.secondaryButton} onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  headerRow: { display: 'flex', alignItems: 'flex-start', gap: spacing.md },
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  intro: { fontSize: typography.sizes.sm, color: colors.textSecondary, margin: `${spacing.xs}px 0 ${spacing.md}px`, maxWidth: 780, lineHeight: 1.5 },
  toolbar: { display: 'flex', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.sm },
  navButton: {
    width: 32,
    height: 32,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    cursor: 'pointer',
  },
  month: { fontWeight: 700, minWidth: 140, textAlign: 'center', textTransform: 'capitalize', color: colors.textPrimary },
  summary: { display: 'flex', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', marginBottom: spacing.md },
  chip: {
    fontSize: typography.sizes.sm,
    fontWeight: 700,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.full,
    padding: '3px 10px',
  },
  toggle: { display: 'flex', alignItems: 'center', gap: 6, fontSize: typography.sizes.sm, color: colors.textSecondary },
  notice: {
    fontSize: typography.sizes.sm,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    color: colors.textPrimary,
  },
  muted: { color: colors.textSecondary, fontSize: typography.sizes.sm },
  anomalies: {
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.warningTint,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  sectionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    fontSize: typography.sizes.md,
    fontWeight: 700,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.sm}px`,
  },
  anomalyRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: spacing.sm,
    flexWrap: 'wrap',
    padding: `${spacing.xs}px 0`,
    borderTop: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
  anomalyKind: { fontWeight: 700, color: colors.warning, minWidth: 150 },
  anomalyWho: { fontWeight: 600, color: colors.textPrimary, textTransform: 'capitalize' },
  anomalyDetail: { color: colors.textSecondary, flex: 1, minWidth: 200 },
  employee: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    boxShadow: shadows.sm,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  employeeHeader: { display: 'flex', alignItems: 'baseline', gap: spacing.md, flexWrap: 'wrap', marginBottom: spacing.xs },
  employeeName: { fontSize: typography.sizes.md, color: colors.textPrimary },
  table: { width: '100%', borderCollapse: 'collapse' },
  td: { padding: `6px ${spacing.xs}px`, borderTop: `1px solid ${colors.border}`, fontSize: typography.sizes.sm, color: colors.textPrimary, verticalAlign: 'middle' },
  code: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    backgroundColor: colors.background,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    padding: '1px 6px',
  },
  codeLabel: { color: colors.textSecondary, fontSize: typography.sizes.xs },
  reason: { fontSize: typography.sizes.xs, color: colors.textPrimary, fontStyle: 'italic' },
  flag: {
    marginLeft: spacing.sm,
    fontSize: 11,
    fontWeight: 700,
    color: colors.warning,
    backgroundColor: colors.warningTint,
    borderRadius: radius.full,
    padding: '1px 7px',
  },
  origin: { fontSize: typography.sizes.xs, color: colors.textSecondary },
  status: {
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    borderRadius: radius.full,
    padding: '1px 8px',
    color: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  iconButton: { border: 'none', background: 'transparent', color: colors.textSecondary, cursor: 'pointer', padding: 4 },
  linkButton: {
    border: 'none',
    background: 'transparent',
    color: colors.primary,
    fontWeight: 600,
    fontSize: typography.sizes.sm,
    cursor: 'pointer',
    padding: 0,
  },
  primaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  validateButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: `${spacing.sm}px ${spacing.md}px`,
    borderRadius: radius.md,
    border: 'none',
    backgroundColor: colors.success,
    color: colors.onPrimary,
    fontWeight: 600,
    cursor: 'pointer',
  },
  period: {
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    padding: `${spacing.sm}px ${spacing.md}px`,
    marginBottom: spacing.md,
    boxShadow: shadows.sm,
  },
  periodHead: { display: 'flex', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', fontSize: typography.sizes.sm },
  periodStatus: { fontSize: typography.sizes.xs, fontWeight: 700, borderRadius: radius.full, padding: '2px 10px' },
  checklist: { display: 'flex', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xs },
  checkItem: { fontSize: typography.sizes.sm, fontWeight: 600 },
  historyRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: `${spacing.xs}px 0`,
    borderTop: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
};
