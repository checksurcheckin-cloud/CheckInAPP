import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Animated, FlatList, StyleSheet, RefreshControl, Pressable } from 'react-native';
import { ChevronLeft, ChevronRight, CircleArrowRight, MapPin } from 'lucide-react-native';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import type { Shift, ShiftCoworker, Site } from '@horaires/shared-types';
import { useAuth } from '../services/AuthService';
import { loadError } from '../components/ErrorNotice';
import { queryKeys, useManualRefresh, useMyCoworkers, useMyShifts, useRefreshOnFocus, useSites } from '../lib/queries';
import { sizes, spacing, useTheme, useThemedStyles, type Theme } from '../theme';

const NO_SHIFTS: Shift[] = [];
const NO_SITES: Site[] = [];
const NO_COWORKERS: ShiftCoworker[] = [];
const REFRESHED_KEYS = [queryKeys.myShifts, queryKeys.myCoworkers, queryKeys.sites];
import { NotificationBell } from '../components/NotificationBell';
import { ProfileButton } from '../components/ProfileButton';
import { CoworkerAvatars, ShiftCoworkersSheet } from '../components/ShiftCoworkers';
import { withPressedFeedback } from '../lib/pressedStyle';

const STATUS_LABELS: Record<string, string> = {
  assigned: 'Assigné',
  offered: 'Proposé',
  swap_pending: "En attente d'échange",
  confirmed: 'Confirmé',
  cancelled: 'Annulé',
};

const PENDING_STATUSES = new Set(['offered', 'swap_pending']);
const WEEKDAY_LABELS = ['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
// Espace entre deux cartes de la liste — aussi laissé sous le bloc du mois
// quand l'écran amène une carte en haut.
const LIST_GAP = spacing.md;
// Marge sous la dernière carte : dégage la barre d'onglets flottante.
const LIST_BOTTOM_PADDING = sizes.tabBarClearance;
// Hauteur de grille supposée tant qu'elle n'est pas mesurée (fondu au scroll).
const DEFAULT_GRID_HEIGHT = 260;

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function startOfWeek(date: Date) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // lundi = 0
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

// Numéro de semaine ISO (lundi → dimanche), comme le « S47 » des
// notifications de nouveaux shifts.
function isoWeekNumber(date: Date) {
  const thursday = addDays(startOfWeek(date), 3);
  const firstThursday = addDays(startOfWeek(new Date(thursday.getFullYear(), 0, 4)), 3);
  return Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86_400_000)) + 1;
}

function weekRangeLabel(monday: Date) {
  const sunday = addDays(monday, 6);
  const short = (d: Date) => d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' });
  return monday.getMonth() === sunday.getMonth() ? `${monday.getDate()} – ${short(sunday)}` : `${short(monday)} – ${short(sunday)}`;
}

// Liste du mois découpée par semaine : un en-tête avant les shifts de chaque
// semaine (seulement celles qui en ont).
type ListRow =
  | { kind: 'week'; key: string; number: number; range: string; count: number; isCurrent: boolean }
  | { kind: 'shift'; key: string; shift: Shift };

// À l'ouverture de l'écran : sur le shift en cours / prochain ('next'), ou
// sur un shift précis depuis une notification — l'en-tête de sa semaine
// ('week') ou sa carte ('shift').
type FocusRequest = { mode: 'next' } | { mode: 'week' | 'shift'; shiftId: string };
// `exact` : la carte visée elle-même en haut, sans remonter à l'en-tête de
// sa semaine.
type PendingScroll = { key: string; exact: boolean };

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Lecture seule — la création/édition d'horaires est exclusive à web-manager
// (voir CLAUDE.md, décision d'architecture). Cet écran ne fait qu'afficher.
//
// Vue mois en principal : la barre de mois (nav + libellé) reste fixe en
// haut ; la grille des jours est l'EN-TÊTE de la liste qui montre tous les
// shifts du mois affiché. Elle défile donc avec les cartes, nativement, et
// s'estompe en sortant (opacité animée par le driver natif). Ne pas revenir
// à une grille hors de la liste dont on anime la hauteur au scroll : la liste
// remontait pendant le geste et faisait varier son propre décalage de scroll
// (boucle de rétroaction, scroll saccadé — voir CLAUDE.md, décision #28).
export function PlanningScreen() {
  const { user } = useAuth();
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const route = useRoute<any>();
  // Depuis le cache : affiché tout de suite (hors ligne compris), rechargé
  // en arrière-plan, et à chaque `shifts:changed` (un manager publie ou
  // modifie un shift pendant que l'écran est ouvert).
  const myShiftsQuery = useMyShifts();
  const shifts = myShiftsQuery.data ?? NO_SHIFTS;
  const sites = useSites().data ?? NO_SITES;
  useRefreshOnFocus(REFRESHED_KEYS);
  const refreshNow = useManualRefresh(REFRESHED_KEYS);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const today = useMemo(() => new Date(), []);
  const [monthAnchor, setMonthAnchor] = useState(() => startOfMonth(today));
  // Collègues de chaque shift du mois (décision #59). Coupé dans les réglages
  // de l'entreprise : ni initiales ni détail au toucher.
  const coworkersQuery = useMyCoworkers(monthAnchor);
  const coworkersEnabled = coworkersQuery.data?.enabled !== false;
  const coworkersByShift = useMemo(
    () => new Map((coworkersQuery.data?.shifts ?? []).map((s) => [s.shiftId, s.coworkers])),
    [coworkersQuery.data],
  );
  const [openShift, setOpenShift] = useState<Shift | null>(null);
  const [gridHeight, setGridHeight] = useState(DEFAULT_GRID_HEIGHT);
  const scrollY = useRef(new Animated.Value(0)).current;
  // Instance FlatList sous-jacente (Animated.FlatList n'est plus générique
  // dans les types de React Native 0.88).
  const listRef = useRef<FlatList<ListRow> | null>(null);

  const refresh = async () => {
    setIsRefreshing(true);
    await refreshNow().catch(() => {});
    setIsRefreshing(false);
  };

  const siteName = (siteId: string) => sites.find((s) => s.id === siteId)?.name ?? siteId;

  // Grille de 42 cases (6 semaines) à partir du lundi de la semaine du 1er
  // du mois affiché — jours hors mois inclus mais estompés, comme n'importe
  // quel calendrier mensuel classique.
  const gridDays = useMemo(() => {
    const gridStart = startOfWeek(startOfMonth(monthAnchor));
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [monthAnchor]);

  const shiftsByDay = useMemo(() => {
    const map = new Set<string>();
    for (const s of shifts) map.add(new Date(s.startsAt).toDateString());
    return map;
  }, [shifts]);

  // Tous les shifts du mois affiché, triés par date — plus un seul jour à
  // la fois : on veut voir tout le mois défiler sous le calendrier.
  const monthShifts = useMemo(
    () =>
      shifts
        .filter((s) => {
          const d = new Date(s.startsAt);
          return d.getFullYear() === monthAnchor.getFullYear() && d.getMonth() === monthAnchor.getMonth();
        })
        .sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0)),
    [shifts, monthAnchor],
  );

  const rows = useMemo(() => {
    const result: ListRow[] = [];
    const currentWeek = startOfWeek(today).getTime();
    const headers = new Map<string, Extract<ListRow, { kind: 'week' }>>();
    for (const s of monthShifts) {
      const monday = startOfWeek(new Date(s.startsAt));
      const key = `week-${monday.getTime()}`;
      let header = headers.get(key);
      if (!header) {
        header = {
          kind: 'week',
          key,
          number: isoWeekNumber(monday),
          range: weekRangeLabel(monday),
          count: 0,
          isCurrent: monday.getTime() === currentWeek,
        };
        headers.set(key, header);
        result.push(header);
      }
      header.count += 1;
      result.push({ kind: 'shift', key: s.id, shift: s });
    }
    return result;
  }, [monthShifts, today]);

  // Le prochain shift = le premier pas encore terminé (un shift en cours
  // compte encore), tous mois confondus — seule carte encadrée de la liste.
  const nextShiftId = useMemo(() => {
    const now = Date.now();
    let next: Shift | null = null;
    for (const s of shifts) {
      if (new Date(s.endsAt).getTime() <= now) continue;
      if (!next || s.startsAt < next.startsAt) next = s;
    }
    return next?.id ?? null;
  }, [shifts]);

  // Chaque arrivée sur l'écran recentre la liste : sur la semaine du shift
  // d'une notification si on vient de l'ouvrir (focusShiftId, voir
  // lib/notificationTargets.ts), sinon sur le shift en cours ou le prochain.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [pendingScroll, setPendingScroll] = useState<PendingScroll | null>(null);
  // Hauteur visible de la liste, et espace ajouté sous la dernière carte pour
  // qu'une carte de fin de mois puisse quand même remonter en haut.
  const [listHeight, setListHeight] = useState(0);
  const [footerSpace, setFooterSpace] = useState(0);
  // Hauteur mesurée de chaque ligne (clé → px), pour calculer l'espace du bas
  // au plus juste.
  const rowHeights = useRef(new Map<string, number>()).current;
  const handledFocusNonce = useRef<number | null>(null);
  const focusShiftId: string | undefined = route.params?.focusShiftId;
  const focusNonce: number | undefined = route.params?.focusNonce;
  const focusMode: 'week' | 'shift' = route.params?.focusMode === 'shift' ? 'shift' : 'week';

  useFocusEffect(
    useCallback(() => {
      if (focusShiftId && focusNonce && handledFocusNonce.current !== focusNonce) {
        handledFocusNonce.current = focusNonce;
        setFocusRequest({ mode: focusMode, shiftId: focusShiftId });
      } else {
        setFocusRequest({ mode: 'next' });
      }
    }, [focusShiftId, focusNonce, focusMode]),
  );

  useEffect(() => {
    if (!focusRequest || myShiftsQuery.data === undefined) return;
    let target: Shift | undefined;
    let found = false;
    if (focusRequest.mode !== 'next') {
      target = shifts.find((s) => s.id === focusRequest.shiftId);
      // Shift tout juste publié, pas encore dans le cache : attendre le
      // rechargement lancé à l'arrivée sur l'écran.
      if (!target && myShiftsQuery.isFetching) return;
      found = Boolean(target);
    }
    target ??= shifts.find((s) => s.id === nextShiftId);
    setFocusRequest(null);
    if (!target) {
      setMonthAnchor(startOfMonth(today));
      return;
    }
    const start = new Date(target.startsAt);
    setMonthAnchor(startOfMonth(start));
    if (found && focusRequest.mode === 'week') {
      setPendingScroll({ key: `week-${startOfWeek(start).getTime()}`, exact: false });
    } else {
      setPendingScroll({ key: target.id, exact: found && focusRequest.mode === 'shift' });
    }
  }, [focusRequest, shifts, myShiftsQuery.data, myShiftsQuery.isFetching, nextShiftId, today]);

  // Défile une fois la liste du bon mois construite. Une carte en tête de
  // sa semaine amène aussi l'en-tête de semaine à l'écran.
  useEffect(() => {
    if (!pendingScroll) return;
    let index = rows.findIndex((r) => r.key === pendingScroll.key);
    if (index < 0) return;
    setPendingScroll(null);
    if (!pendingScroll.exact && rows[index - 1]?.kind === 'week') index -= 1;
    // Juste assez d'espace sous la dernière carte pour que la ligne visée
    // puisse arriver en haut — rien si les lignes suivantes y suffisent.
    const measured = [...rowHeights.values()];
    const average = measured.length ? measured.reduce((a, b) => a + b, 0) / measured.length : 120;
    let below = 0;
    for (let i = index; i < rows.length; i += 1) below += (rowHeights.get(rows[i].key) ?? average) + LIST_GAP;
    setFooterSpace(Math.max(0, listHeight - below - LIST_BOTTOM_PADDING));
    // Laisse le temps à l'espace du bas d'être rendu avant de défiler.
    setTimeout(() => {
      if (index === 0) listRef.current?.scrollToOffset({ offset: 0, animated: true });
      else listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0, viewOffset: LIST_GAP });
    }, 50);
  }, [rows, pendingScroll, listHeight]);

  // Cartes de hauteur variable : si la ligne visée n'est pas encore
  // mesurée, on s'en approche puis on réessaie.
  const onScrollToIndexFailed = ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
    setTimeout(
      () => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0, viewOffset: LIST_GAP }),
      100,
    );
  };

  const goToMonth = (delta: number) => {
    setPendingScroll(null);
    setFooterSpace(0);
    setMonthAnchor((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
    // Remonte la liste : un nouveau mois se présente toujours grille visible.
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const monthLabel = `${capitalize(MONTHS[monthAnchor.getMonth()])} ${monthAnchor.getFullYear()}`;

  // Seulement des propriétés compatibles avec le driver natif (opacité) :
  // aucune mise en page recalculée pendant le scroll.
  const gridOpacity = scrollY.interpolate({
    inputRange: [0, gridHeight * 0.7],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  // Filet sous la barre du mois, une fois que du contenu passe dessous.
  const navDividerOpacity = scrollY.interpolate({
    inputRange: [gridHeight * 0.5, gridHeight],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY],
  );

  const gridHeader = (
    <Animated.View
      style={[styles.calendarCard, { opacity: gridOpacity }]}
      onLayout={(e) => setGridHeight(e.nativeEvent.layout.height)}
    >
      <View style={styles.weekdayRow}>
        {WEEKDAY_LABELS.map((label) => (
          <Text key={label} style={styles.weekdayLabel}>
            {label}
          </Text>
        ))}
      </View>
      <View style={styles.daysGrid}>
        {gridDays.map((d) => {
          const inMonth = d.getMonth() === monthAnchor.getMonth();
          const isToday = isSameDay(d, today);
          const hasShift = shiftsByDay.has(d.toDateString());
          return (
            <View key={d.toISOString()} style={styles.dayCell}>
              <View style={[styles.dayCircle, isToday ? styles.dayCircleToday : null]}>
                <Text
                  style={[
                    styles.dayNumber,
                    !inMonth ? styles.dayNumberMuted : null,
                    isToday ? styles.dayNumberToday : null,
                  ]}
                >
                  {d.getDate()}
                </Text>
              </View>
              <View style={[styles.dayDot, hasShift ? styles.dayDotFilled : null]} />
            </View>
          );
        })}
      </View>
    </Animated.View>
  );

  const renderRow = ({ item }: { item: ListRow }) => (
    <View onLayout={(e) => rowHeights.set(item.key, e.nativeEvent.layout.height)}>
      {item.kind === 'shift' ? renderCard(item.shift) : renderWeekHeader(item)}
    </View>
  );

  const renderWeekHeader = (item: Extract<ListRow, { kind: 'week' }>) => {
    return (
      <View style={styles.weekHeader}>
        <View style={[styles.weekBadge, item.isCurrent ? styles.weekBadgeCurrent : null]}>
          <Text style={[styles.weekBadgeText, item.isCurrent ? styles.weekBadgeTextCurrent : null]}>
            S{item.number}
          </Text>
        </View>
        <Text style={styles.weekRange}>
          {item.isCurrent ? 'Cette semaine · ' : ''}
          {item.range}
        </Text>
        <View style={styles.weekLine} />
        <Text style={styles.weekCount}>
          {item.count} shift{item.count > 1 ? 's' : ''}
        </Text>
      </View>
    );
  };

  const renderCard = (item: Shift) => {
    const mine = item.assignments?.find((a) => a.userId === user?.id);
    const pending = mine ? PENDING_STATUSES.has(mine.status) : false;
    const startDate = new Date(item.startsAt);
    const isToday = isSameDay(startDate, today);
    const isNext = item.id === nextShiftId;
    // Un seul encadré à la fois : le prochain shift (en cours compris). Un
    // shift d'aujourd'hui déjà terminé n'est plus mis en avant.
    return (
      <Pressable
        style={withPressedFeedback(styles.card, isNext ? styles.cardToday : null)}
        onPress={() => setOpenShift(item)}
        disabled={!coworkersEnabled}
        accessibilityRole={coworkersEnabled ? 'button' : undefined}
        accessibilityHint={coworkersEnabled ? 'Affiche vos collègues sur ce shift' : undefined}
      >
        {isNext ? (
          <View style={styles.nextTag}>
            <CircleArrowRight size={14} strokeWidth={2} color={c.primary} />
            <Text style={styles.nextTagText}>Prochain shift</Text>
          </View>
        ) : null}
        <View style={styles.cardTop}>
          <Text style={styles.cardDay}>
            {isToday
              ? "Aujourd'hui"
              : startDate.toLocaleDateString('fr-BE', { weekday: 'long', day: '2-digit', month: 'long' })}
          </Text>
          {mine ? (
            <View style={[styles.chip, pending ? styles.chipPending : styles.chipConfirmed]}>
              <Text style={[styles.chipText, { color: pending ? c.warning.fg : c.success.fg }]}>{STATUS_LABELS[mine.status] ?? mine.status}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.time}>
          {startDate.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })}
          {' – '}
          {new Date(item.endsAt).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })}
        </Text>
        <View style={styles.siteRow}>
          <MapPin size={14} strokeWidth={2} color={c.textSecondary} />
          <Text style={styles.site}>{siteName(item.siteId)}</Text>
          {item.roleNeeded ? <Text style={styles.role}> · {item.roleNeeded}</Text> : null}
        </View>
        {coworkersEnabled ? <CoworkerAvatars coworkers={coworkersByShift.get(item.id) ?? NO_COWORKERS} /> : null}
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Planning</Text>
        <View style={styles.headerActions}>
          <NotificationBell />
          <ProfileButton>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {`${user?.firstName?.[0] ?? ''}${user?.lastName?.[0] ?? ''}`.toUpperCase()}
              </Text>
            </View>
          </ProfileButton>
        </View>
      </View>

      {/* Toujours visible : seule la grille (en-tête de la liste) défile. */}
      <View style={styles.calendarNav}>
        <Pressable style={styles.calendarArrow} onPress={() => goToMonth(-1)} accessibilityRole="button" accessibilityLabel="Mois précédent">
          <ChevronLeft size={20} strokeWidth={2} color={c.textSecondary} />
        </Pressable>
        <Text style={styles.calendarMonthLabel}>{monthLabel}</Text>
        <Pressable style={styles.calendarArrow} onPress={() => goToMonth(1)} accessibilityRole="button" accessibilityLabel="Mois suivant">
          <ChevronRight size={20} strokeWidth={2} color={c.textSecondary} />
        </Pressable>
        <Animated.View pointerEvents="none" style={[styles.navDivider, { opacity: navDividerOpacity }]} />
      </View>

      <Animated.FlatList
        ref={listRef}
        data={rows}
        keyExtractor={(item: ListRow) => item.key}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        // Pas de rebond élastique en bas de liste (voulu à l'usage) — le
        // pull-to-refresh (RefreshControl) fonctionne quand même, son geste
        // ne dépend pas du rebond général de la liste.
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={c.primary} colors={[c.primary]} />}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={gridHeader}
        ListEmptyComponent={loadError('loadPlanning', myShiftsQuery) ?? <Text style={styles.empty}>Aucun shift ce mois-ci.</Text>}
        renderItem={renderRow}
        onScrollToIndexFailed={onScrollToIndexFailed}
        onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
        ListFooterComponent={<View style={{ height: footerSpace }} />}
      />
      <ShiftCoworkersSheet
        shift={coworkersEnabled ? openShift : null}
        siteName={openShift ? siteName(openShift.siteId) : ''}
        coworkers={openShift && coworkersQuery.data ? (coworkersByShift.get(openShift.id) ?? NO_COWORKERS) : undefined}
        error={coworkersQuery.isFetching ? null : coworkersQuery.error}
        onRetry={() => void coworkersQuery.refetch()}
        onClose={() => setOpenShift(null)}
      />
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts, sizes, badge }: Theme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background, paddingTop: spacing.xxl, paddingHorizontal: spacing.lg },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  title: { ...typography.title,  color: c.text },
  avatar: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.small, fontFamily: fonts.bold,  color: c.primary },

  calendarNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  navDivider: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border,
  },
  calendarCard: {
    backgroundColor: c.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  calendarArrow: { width: sizes.touchMin, height: sizes.touchMin, alignItems: 'center', justifyContent: 'center' },
  calendarMonthLabel: { ...typography.body, fontFamily: fonts.bold, color: c.text },

  weekdayRow: { flexDirection: 'row', marginTop: spacing.lg, marginBottom: spacing.xs},
  weekdayLabel: {
    width: `${100 / 7}%`,
    textAlign: 'center',
    ...typography.caption, fontFamily: fonts.medium, 
    color: c.textSecondary },

  daysGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: {
    width: `${100 / 7}%`,
    alignItems: 'center',
    paddingVertical: spacing.xs,
    gap: spacing.xs,
  },
  dayCircle: {
    width: 29,
    height: 29,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircleToday: { backgroundColor: c.primary },
  dayNumber: { ...typography.small, color: c.text, fontVariant: ['tabular-nums'] },
  dayNumberMuted: { color: c.textTertiary },
  dayNumberToday: { color: c.onPrimary, fontFamily: fonts.bold },
  dayDot: { width: 5, height: 5, borderRadius: radius.full, backgroundColor: 'transparent' },
  dayDotFilled: { backgroundColor: c.primary },

  listContent: { paddingTop: spacing.sm, paddingBottom: LIST_BOTTOM_PADDING, gap: LIST_GAP },
  // En-tête de semaine : « S47 · 16 – 22 nov. ——— 3 shifts ».
  weekHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md},
  weekBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: c.background,
    borderWidth: 1,
    borderColor: c.border,
  },
  weekBadgeCurrent: { backgroundColor: c.primary, borderColor: c.primary },
  weekBadgeText: { ...typography.caption, fontFamily: fonts.bold,  color: c.text },
  weekBadgeTextCurrent: { color: c.onPrimary },
  weekRange: { ...typography.caption,  color: c.textSecondary },
  weekLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: c.border },
  weekCount: { ...typography.caption, fontFamily: fonts.medium,  color: c.textSecondary },
  empty: { ...typography.body, color: c.textSecondary, marginTop: spacing.sm },
  card: {
    backgroundColor: c.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  // Ressort du reste de la liste — même teinte que le reste de l'app pour
  // "aujourd'hui" (avatar, jour courant du calendrier ci-dessus).
  cardToday: { backgroundColor: c.primarySoft, borderWidth: 2, borderColor: c.primary },
  nextTag: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  nextTagText: { ...typography.caption, fontFamily: fonts.bold,  color: c.primary, textTransform: 'uppercase' },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardDay: { ...typography.caption,  color: c.textSecondary, textTransform: 'capitalize' },
  chip: { ...badge, borderRadius: radius.full },
  chipConfirmed: { backgroundColor: c.success.bg },
  chipPending: { backgroundColor: c.warning.bg },
  chipText: { ...typography.caption },
  time: { ...typography.title, color: c.text, fontVariant: ['tabular-nums'] },
  siteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  site: { ...typography.small,  color: c.textSecondary },
  role: { ...typography.small,  color: c.textSecondary },
});
