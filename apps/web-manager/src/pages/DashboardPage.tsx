import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarOff,
  ArrowRight,
  CalendarX,
  Clock,
  Coffee,
  FileEdit,
  LogOut,
  Megaphone,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import { colors, spacing, radius, typography, shadows } from '@horaires/ui-tokens';
import type { ManagerDashboard, Site } from '@horaires/shared-types';
import { useAuth } from '../services/AuthService';
import { useDashboard, useSiteScope } from '../lib/queries';
import { SiteSelect } from '../components/SiteSelect';
import { CONTRACT_LABELS } from '../components/ContractDialog';
import { formatDurationLabel } from '../lib/date';
import { ABSENCE_LABELS, absenceColors } from '../lib/absences';

const NO_SITES: Site[] = [];

function time(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}

function dayLabel(date: string, style: 'short' | 'long' = 'short') {
  return new Date(`${date}T12:00:00`).toLocaleDateString('fr-BE', {
    weekday: style,
    day: 'numeric',
    month: style === 'long' ? 'long' : 'short',
  });
}

// « 09:40 », ou « lun. 7 déc. à 09:40 » si ce n'était pas aujourd'hui.
function deviceSince(iso: string) {
  const date = new Date(iso);
  if (date.toDateString() === new Date().toDateString()) return time(iso);
  return `${date.toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })} à ${time(iso)}`;
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function lateLabel(minutes: number) {
  return minutes < 60 ? `${minutes} min` : formatDurationLabel(minutes);
}

function hours(minutes: number) {
  return minutes === 0 ? '0h' : formatDurationLabel(minutes);
}

// Page d'accueil de web-manager : ce qui se passe aujourd'hui, ce qui attend
// une action, et la semaine en cours. Par défaut tous les magasins de
// l'utilisateur (tous pour un admin, les siens pour un manager limité).
export function DashboardPage() {
  const { user } = useAuth();
  const scopeQuery = useSiteScope();
  const managedSites = scopeQuery.data?.managedSites ?? NO_SITES;
  const allSites = scopeQuery.data?.scope.allSites ?? true;
  const [siteId, setSiteId] = useState<string | null>(null);
  const query = useDashboard(siteId);
  const data = query.data;

  return (
    <div>
      <div style={styles.headerRow}>
        <div>
          <h1 style={styles.title}>Bonjour {user?.firstName}</h1>
          <p style={styles.subtitle}>
            {capitalize(new Date().toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' }))}
            {data ? ` · mis à jour à ${time(data.generatedAt)}` : ''}
          </p>
        </div>
        <SiteSelect
          sites={managedSites}
          value={siteId}
          onChange={(id) => setSiteId(id || null)}
          allOptionLabel={allSites ? 'Tous les magasins' : 'Tous mes magasins'}
        />
      </div>

      {query.isPending ? (
        <p style={styles.muted}>Chargement…</p>
      ) : !data ? (
        <p style={styles.error}>
          Impossible de charger le tableau de bord.{' '}
          <button className="btn" style={styles.inlineLink} onClick={() => void query.refetch()}>
            Réessayer
          </button>
        </p>
      ) : data.sites.length === 0 ? (
        <p style={styles.muted}>Aucun magasin pour l'instant.</p>
      ) : (
        <>
          <TodaySection data={data} />
          <ToHandleSection data={data} />
          <WeekSection data={data} />
        </>
      )}
    </div>
  );
}

function TodaySection({ data }: { data: ManagerDashboard }) {
  const { today } = data;
  const multiSite = data.sites.length > 1;
  // Magasins en mode horaire (décision #47) : pas de pointage, donc pas de
  // retards ni de présence à suivre.
  const unclocked = data.sites.filter((s) => s.workSource === 'schedule');
  return (
    <section style={styles.section}>
      <SectionHeader
        title="Aujourd'hui"
        link={unclocked.length < data.sites.length ? { to: '/presence', label: 'Présence en direct' } : undefined}
      />
      {unclocked.length > 0 ? (
        <p style={styles.unclockedNote}>
          Sans pointage (prestations depuis l’horaire) : {unclocked.map((s) => s.name).join(', ')} — ni présence ni
          retards suivis pour {unclocked.length > 1 ? 'ces magasins' : 'ce magasin'}.
        </p>
      ) : null}
      {today.devicesOffline.length > 0 ? (
        <div style={styles.deviceAlert} role="alert">
          <WifiOff size={18} color={colors.warning} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={styles.deviceAlertTitle}>
              {today.devicesOffline.length > 1
                ? `${today.devicesOffline.length} tablettes de pointage hors ligne`
                : 'Tablette de pointage hors ligne'}
            </p>
            {today.devicesOffline.map((d) => (
              <p key={d.deviceId} style={styles.deviceAlertLine}>
                {d.label}
                {multiSite ? ` · ${d.siteName}` : ''} — muette depuis {deviceSince(d.lastSeenAt)}
              </p>
            ))}
            <p style={styles.deviceAlertHint}>
              Les employés peuvent toujours pointer : la tablette garde les pointages et les envoie au retour du
              réseau. Vérifiez le wifi et qu’elle est allumée.
            </p>
          </div>
          <Link to="/devices" style={styles.headerLink}>
            Tablettes <ArrowRight size={13} />
          </Link>
        </div>
      ) : null}
      <div style={styles.statGrid}>
        <Stat icon={UserCheck} tone="success" value={today.present} label="En poste" />
        <Stat icon={Coffee} tone="neutral" value={today.onBreak} label="En pause" />
        <Stat icon={Users} tone="neutral" value={today.expectedLater} label="Attendus plus tard" />
        <Stat icon={Clock} tone={today.late.length > 0 ? 'danger' : 'neutral'} value={today.late.length} label="En retard" />
        {today.needs ? (
          <Stat
            icon={Megaphone}
            tone={today.needs.today.covered < today.needs.today.wanted ? 'warning' : 'success'}
            value={`${today.needs.today.covered}/${today.needs.today.wanted}`}
            label={`Besoins couverts · demain ${today.needs.tomorrow.covered}/${today.needs.tomorrow.wanted}`}
          />
        ) : (
          <Stat
            icon={Megaphone}
            tone={today.openShiftsToday > 0 ? 'warning' : 'neutral'}
            value={today.openShiftsToday}
            label={`Créneaux libres · demain ${today.openShiftsTomorrow}`}
          />
        )}
      </div>

      <div style={styles.cardGrid}>
        <Card title="Retards" icon={Clock} empty="Personne en retard.">
          {today.late.map((l) => (
            <Row
              key={`${l.shiftId}-${l.userId}`}
              main={l.name}
              sub={`Prévu ${time(l.startsAt)}–${time(l.endsAt)}${multiSite ? ` · ${l.siteName}` : ''}`}
              badge={{ text: `+${lateLabel(l.minutesLate)}`, tone: 'danger' }}
            />
          ))}
        </Card>
        <Card title="Absents aujourd'hui" icon={CalendarOff} empty="Personne d'absent." link={{ to: '/absences', label: 'Absences' }}>
          {today.absent.map((a) => (
            <Row
              key={a.userId}
              main={a.name}
              sub={a.until === today.date ? "Aujourd'hui seulement" : `Jusqu'au ${dayLabel(a.until, 'long')}`}
              badge={{ text: ABSENCE_LABELS[a.type], tone: 'neutral', colors: absenceColors(a.type) }}
            />
          ))}
        </Card>
        <Card title="Départs non pointés" icon={LogOut} empty="Aucun départ oublié.">
          {today.missingClockOut.map((m) => (
            <Row
              key={m.userId}
              main={m.name}
              sub={`Arrivé ${new Date(m.since).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })} à ${time(m.since)}${multiSite ? ` · ${m.siteName}` : ''}`}
              badge={{ text: 'À régulariser', tone: 'warning' }}
            />
          ))}
        </Card>
        <Card
          title="Créneaux libres aujourd'hui et demain"
          icon={Megaphone}
          empty="Tous les créneaux sont pourvus."
          link={{ to: '/planning', label: 'Planning' }}
        >
          {today.openShifts.map((o) => (
            <Row
              key={o.shiftId}
              main={`${time(o.startsAt)}–${time(o.endsAt)}${o.roleNeeded ? ` · ${o.roleNeeded}` : ''}`}
              sub={`${o.date === today.date ? "Aujourd'hui" : 'Demain'}${multiSite ? ` · ${o.siteName}` : ''}`}
            />
          ))}
        </Card>
      </div>
    </section>
  );
}

function ToHandleSection({ data }: { data: ManagerDashboard }) {
  const t = data.toHandle;
  const drafts = t.draftsThisWeek + t.draftsNextWeek;
  const alerts = t.compliance.errors + t.compliance.warnings;
  return (
    <section style={styles.section}>
      <SectionHeader title="À traiter" />
      <div style={styles.actionGrid}>
        <Action
          to="/approvals"
          icon={ArrowLeftRight}
          count={t.approvals}
          title="Shift market : candidatures à valider"
          detail={t.swapsWithoutCandidate > 0 ? `${t.swapsWithoutCandidate} échange(s) encore sans preneur` : 'Choisir parmi les candidats'}
        />
        <Action
          to="/planning"
          icon={FileEdit}
          count={drafts}
          title="Brouillons à publier"
          detail={`${t.draftsThisWeek} cette semaine · ${t.draftsNextWeek} la semaine prochaine`}
        />
        <Action
          to="/planning"
          icon={AlertTriangle}
          count={alerts}
          tone={t.compliance.errors > 0 ? 'danger' : 'warning'}
          title="Alertes de conformité (7 jours)"
          detail={`${t.compliance.errors} infraction(s) · ${t.compliance.warnings} point(s) à vérifier`}
        />
        <Action
          to="/absences"
          icon={CalendarOff}
          count={t.absenceRequests + t.shiftsToCover.length}
          title="Absences"
          detail={`${t.absenceRequests} demande(s) de congé · ${t.shiftsToCover.length} shift(s) à couvrir`}
        />
        <Action
          to="/planning"
          icon={Megaphone}
          count={t.urgentOpenShifts}
          title="Créneaux libres sans candidat"
          detail="Commencent dans les 72 h — à proposer ou assigner"
        />
      </div>
      {t.compliance.items.length > 0 ? (
        <Card title="Détail des alertes" icon={AlertTriangle}>
          {t.compliance.items.map((v, i) => (
            <Row
              key={i}
              main={v.name}
              sub={`${dayLabel(v.date)} · ${v.message}`}
              badge={{ text: v.severity === 'error' ? 'Infraction' : 'À vérifier', tone: v.severity === 'error' ? 'danger' : 'warning' }}
            />
          ))}
        </Card>
      ) : null}
    </section>
  );
}

function WeekSection({ data }: { data: ManagerDashboard }) {
  const { week } = data;
  const max = Math.max(60, ...week.days.map((d) => Math.max(d.plannedMinutes, d.workedMinutes)));
  const planned = week.days.reduce((n, d) => n + d.plannedMinutes, 0);
  const worked = week.days.reduce((n, d) => n + d.workedMinutes, 0);
  const todayKey = data.today.date;

  return (
    <section style={styles.section}>
      <SectionHeader title={`Semaine du ${dayLabel(week.weekStart, 'long').replace(/^\S+\s/, '')}`} />
      <div style={styles.cardGrid}>
        <div style={{ ...styles.card, gridColumn: '1 / -1' }}>
          <div style={styles.cardHeader}>
            <span style={styles.cardTitle}>Heures planifiées et pointées</span>
            <span style={styles.legend}>
              <span style={{ ...styles.legendDot, backgroundColor: colors.primaryTint, border: `1px solid ${colors.primary}` }} />
              Planifié {hours(planned)}
              <span style={{ ...styles.legendDot, backgroundColor: colors.primary }} />
              Pointé {hours(worked)}
            </span>
          </div>
          <div style={styles.chart}>
            {week.days.map((d) => {
              const gaps = d.missingNeeds ?? d.openShifts;
              return (
                <div key={d.date} style={styles.chartDay}>
                  <div style={styles.bars}>
                    <div
                      style={{ ...styles.bar, ...styles.barPlanned, height: `${(d.plannedMinutes / max) * 100}%` }}
                      title={`Planifié : ${hours(d.plannedMinutes)}`}
                    />
                    <div
                      style={{ ...styles.bar, ...styles.barWorked, height: `${(d.workedMinutes / max) * 100}%` }}
                      title={`Pointé : ${hours(d.workedMinutes)}`}
                    />
                  </div>
                  <span style={{ ...styles.chartLabel, ...(d.date === todayKey ? styles.chartToday : {}) }}>
                    {dayLabel(d.date)}
                  </span>
                  <span style={styles.chartHours}>
                    {hours(d.plannedMinutes)} / {hours(d.workedMinutes)}
                  </span>
                  <span
                    style={{ ...styles.gapBadge, ...(gaps > 0 ? styles.gapBadgeOn : {}) }}
                    title={d.missingNeeds !== null ? 'Personnes manquantes sur les besoins' : 'Créneaux libres'}
                  >
                    {gaps > 0 ? `${gaps} ${d.missingNeeds !== null ? 'manquant' : 'libre'}${gaps > 1 ? 's' : ''}` : 'Couvert'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <Card title="Heures par employé" icon={Users} empty="Personne de planifié cette semaine." wide>
          {week.employees.length > 0 ? (
            <div style={styles.tableHead}>
              <span style={{ flex: 1 }}>Employé</span>
              <span style={styles.col}>Planifié</span>
              <span style={styles.col}>Pointé</span>
              <span style={styles.col}>Contrat</span>
            </div>
          ) : null}
          {week.employees.map((e) => (
            <div key={e.userId} style={styles.tableRow}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={styles.rowMain}>{e.name}</span>
                <span style={styles.rowSub}>{e.contractType ? CONTRACT_LABELS[e.contractType] : 'Contrat non renseigné'}</span>
              </span>
              <span style={{ ...styles.col, fontWeight: 700, color: e.overContract ? colors.danger : colors.textPrimary }}>
                {hours(e.plannedMinutes)}
              </span>
              <span style={styles.col}>{hours(e.workedMinutes)}</span>
              <span style={styles.col}>
                {e.contractMinutes !== null ? hours(e.contractMinutes) : '—'}
                {e.overContract ? <span style={styles.overTag}>dépassé</span> : null}
              </span>
            </div>
          ))}
        </Card>

        <Card title="Indisponibilités (7 jours)" icon={CalendarX} empty="Aucune indisponibilité déclarée.">
          {week.unavailabilities.map((d) => (
            <div key={d.date} style={styles.unavailDay}>
              <span style={styles.unavailDate}>{dayLabel(d.date, 'long')}</span>
              {d.people.map((p) => (
                <span key={p.userId} style={styles.rowSub}>
                  {p.name} · {p.label}
                </span>
              ))}
            </div>
          ))}
        </Card>
      </div>
    </section>
  );
}

type Tone = 'success' | 'warning' | 'danger' | 'neutral';
const TONES: Record<Tone, { bg: string; fg: string }> = {
  success: { bg: colors.successTint, fg: colors.success },
  warning: { bg: colors.warningTint, fg: colors.warning },
  danger: { bg: colors.dangerTint, fg: colors.danger },
  neutral: { bg: colors.primaryTint, fg: colors.primary },
};

function SectionHeader({ title, link }: { title: string; link?: { to: string; label: string } }) {
  return (
    <div style={styles.sectionHeader}>
      <h2 style={styles.sectionTitle}>{title}</h2>
      {link ? (
        <Link to={link.to} style={styles.headerLink}>
          {link.label} <ArrowRight size={14} />
        </Link>
      ) : null}
    </div>
  );
}

function Stat({ icon: Icon, tone, value, label }: { icon: typeof Clock; tone: Tone; value: number | string; label: string }) {
  return (
    <div style={styles.stat}>
      <span style={{ ...styles.statIcon, backgroundColor: TONES[tone].bg, color: TONES[tone].fg }}>
        <Icon size={18} strokeWidth={2.25} />
      </span>
      <span style={styles.statValue}>{value}</span>
      <span style={styles.statLabel}>{label}</span>
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  empty,
  link,
  wide,
  children,
}: {
  title: string;
  icon: typeof Clock;
  empty?: string;
  link?: { to: string; label: string };
  wide?: boolean;
  children: React.ReactNode;
}) {
  const isEmpty = React.Children.toArray(children).length === 0;
  return (
    <div style={{ ...styles.card, ...(wide ? { gridColumn: 'span 2' } : {}) }} className={wide ? 'dashboard-wide' : undefined}>
      <div style={styles.cardHeader}>
        <Icon size={16} color={colors.textSecondary} />
        <span style={styles.cardTitle}>{title}</span>
        {link ? (
          <Link to={link.to} style={styles.headerLink}>
            {link.label} <ArrowRight size={13} />
          </Link>
        ) : null}
      </div>
      {isEmpty && empty ? <p style={styles.empty}>{empty}</p> : children}
    </div>
  );
}

function Row({
  main,
  sub,
  badge,
}: {
  main: string;
  sub: string;
  badge?: { text: string; tone: Tone; colors?: { bg: string; fg: string } };
}) {
  return (
    <div style={styles.row}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={styles.rowMain}>{main}</span>
        <span style={styles.rowSub}>{sub}</span>
      </span>
      {badge ? (
        <span
          style={{
            ...styles.badge,
            backgroundColor: badge.colors?.bg ?? TONES[badge.tone].bg,
            color: badge.colors?.fg ?? TONES[badge.tone].fg,
          }}
        >
          {badge.text}
        </span>
      ) : null}
    </div>
  );
}

function Action({
  to,
  icon: Icon,
  count,
  title,
  detail,
  tone = 'warning',
}: {
  to: string;
  icon: typeof Clock;
  count: number;
  title: string;
  detail: string;
  tone?: Tone;
}) {
  const active = count > 0;
  return (
    <Link to={to} className="card-hover" style={{ ...styles.action, ...(active ? { borderColor: TONES[tone].fg } : {}) }}>
      <span
        style={{
          ...styles.statIcon,
          backgroundColor: active ? TONES[tone].bg : colors.background,
          color: active ? TONES[tone].fg : colors.textSecondary,
        }}
      >
        <Icon size={18} strokeWidth={2.25} />
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={styles.actionTitle}>{title}</span>
        <span style={styles.rowSub}>{active ? detail : 'Rien à traiter'}</span>
      </span>
      <span style={{ ...styles.actionCount, color: active ? TONES[tone].fg : colors.textSecondary }}>{count}</span>
    </Link>
  );
}

const styles: Record<string, React.CSSProperties> = {
  headerRow: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.lg,
    flexWrap: 'wrap',
  },
  title: { fontSize: typography.sizes['2xl'], fontWeight: 700, color: colors.textPrimary, margin: 0 },
  subtitle: { margin: '2px 0 0', fontSize: typography.sizes.sm, color: colors.textSecondary },
  muted: { color: colors.textSecondary, fontSize: typography.sizes.sm },
  unclockedNote: { margin: `0 0 ${spacing.md}px`, color: colors.textSecondary, fontSize: typography.sizes.sm },
  deviceAlert: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningTint,
    border: `1px solid ${colors.warning}`,
  },
  deviceAlertTitle: { margin: 0, fontWeight: 700, color: colors.warning, fontSize: typography.sizes.sm },
  deviceAlertLine: { margin: `${spacing.xs}px 0 0`, color: colors.textPrimary, fontSize: typography.sizes.sm, fontWeight: 600 },
  deviceAlertHint: { margin: `${spacing.xs}px 0 0`, color: colors.textSecondary, fontSize: typography.sizes.xs },
  error: { color: colors.danger, fontSize: typography.sizes.sm },
  inlineLink: { border: 'none', background: 'transparent', color: colors.primary, fontWeight: 600, cursor: 'pointer', padding: 0 },
  section: { marginBottom: spacing.xl },
  sectionHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  sectionTitle: { fontSize: typography.sizes.lg, fontWeight: 700, color: colors.textPrimary, margin: 0 },
  headerLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: typography.sizes.sm,
    fontWeight: 600,
    color: colors.primary,
    textDecoration: 'none',
    marginLeft: 'auto',
  },
  statGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  stat: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    padding: spacing.md,
    boxShadow: shadows.sm,
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  statIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.md,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  statValue: { fontSize: 28, fontWeight: 800, color: colors.textPrimary, lineHeight: 1.1, marginTop: 4 },
  statLabel: { fontSize: typography.sizes.sm, color: colors.textSecondary },
  cardGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.lg,
    padding: spacing.md,
    boxShadow: shadows.sm,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.xs,
    minWidth: 0,
  },
  cardHeader: { display: 'flex', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs, flexWrap: 'wrap' },
  cardTitle: { fontWeight: 700, fontSize: typography.sizes.md, color: colors.textPrimary },
  empty: { margin: 0, fontSize: typography.sizes.sm, color: colors.textSecondary, fontStyle: 'italic' },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: `${spacing.xs}px 0`,
    borderTop: `1px solid ${colors.border}`,
  },
  rowMain: { display: 'block', fontWeight: 600, fontSize: typography.sizes.sm, color: colors.textPrimary },
  rowSub: { display: 'block', fontSize: typography.sizes.xs, color: colors.textSecondary },
  badge: { fontSize: 11, fontWeight: 700, borderRadius: radius.full, padding: '2px 8px', whiteSpace: 'nowrap' },
  actionGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  action: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    boxShadow: shadows.sm,
    textDecoration: 'none',
    color: 'inherit',
  },
  actionTitle: { display: 'block', fontWeight: 700, fontSize: typography.sizes.sm, color: colors.textPrimary },
  actionCount: { fontSize: 26, fontWeight: 800 },
  legend: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
  legendDot: { width: 10, height: 10, borderRadius: 3, display: 'inline-block', marginLeft: spacing.sm },
  chart: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: spacing.sm, marginTop: spacing.sm },
  chartDay: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0 },
  bars: { height: 120, width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', gap: 4 },
  bar: { width: '32%', maxWidth: 22, borderRadius: '4px 4px 0 0', minHeight: 2 },
  barPlanned: { backgroundColor: colors.primaryTint, border: `1px solid ${colors.primary}`, borderBottom: 'none' },
  barWorked: { backgroundColor: colors.primary },
  chartLabel: { fontSize: typography.sizes.xs, fontWeight: 600, color: colors.textSecondary, textTransform: 'capitalize' },
  chartToday: { color: colors.primary, fontWeight: 800 },
  chartHours: { fontSize: 11, color: colors.textSecondary, whiteSpace: 'nowrap' },
  gapBadge: {
    fontSize: 10,
    fontWeight: 700,
    borderRadius: radius.full,
    padding: '1px 6px',
    backgroundColor: colors.successTint,
    color: colors.success,
    whiteSpace: 'nowrap',
  },
  gapBadgeOn: { backgroundColor: colors.warningTint, color: colors.warning },
  tableHead: {
    display: 'flex',
    gap: spacing.sm,
    fontSize: typography.sizes.xs,
    fontWeight: 700,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  tableRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    padding: `${spacing.xs}px 0`,
    borderTop: `1px solid ${colors.border}`,
    fontSize: typography.sizes.sm,
  },
  col: { width: 82, textAlign: 'right', flexShrink: 0, color: colors.textSecondary },
  overTag: {
    display: 'block',
    fontSize: 10,
    fontWeight: 700,
    color: colors.danger,
  },
  unavailDay: { display: 'flex', flexDirection: 'column', gap: 2, padding: `${spacing.xs}px 0`, borderTop: `1px solid ${colors.border}` },
  unavailDate: { fontWeight: 700, fontSize: typography.sizes.sm, color: colors.textPrimary, textTransform: 'capitalize' },
};
