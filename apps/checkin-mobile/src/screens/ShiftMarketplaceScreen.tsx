import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, RefreshControl, ActivityIndicator, Modal } from 'react-native';
import {
  ArrowLeftRight,
  ArrowRight,
  Briefcase,
  CalendarDays,
  CalendarX,
  CircleCheck,
  Clock,
  Coffee,
  Hourglass,
  MapPin,
  Megaphone,
  Sparkles,
  Store,
  Zap,
} from 'lucide-react-native';
import type { Availability, OpenShiftOffer, Shift, ShiftAssignment, Site, User } from '@horaires/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient, useAuth } from '../services/AuthService';
import {
  queryKeys,
  useManualRefresh,
  useMyAvailabilities,
  useMyShifts,
  useOpenOffers,
  useRefreshOnFocus,
  useSites,
  useUsers,
} from '../lib/queries';
import { ConfirmationBanner } from '../components/ConfirmationBanner';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { withPressedFeedback } from '../lib/pressedStyle';
import { NotificationBell } from '../components/NotificationBell';
import { ProfileButton } from '../components/ProfileButton';
import { findBlockingUnavailability, toDateOnlyString, type BlockingUnavailability } from '../lib/unavailability';

type OwnAssignment = { kind: 'own'; id: string; shift: Shift; assignment: ShiftAssignment };
// `entry.kind` : 'swap' (un collègue cède son shift) ou 'open_shift' (créneau
// libre publié par le manager, sans titulaire).
type OpenOffer = { kind: 'offer'; id: string; shift: Shift; hasApplied: boolean; entry: OpenShiftOffer };
type Row = OwnAssignment | OpenOffer;
type Segment = 'available' | 'mine';

const NO_USERS: User[] = [];
const NO_SITES: Site[] = [];
const NO_AVAILABILITIES: Availability[] = [];
const REFRESHED_KEYS = [
  queryKeys.myShifts,
  queryKeys.openOffers,
  queryKeys.users,
  queryKeys.sites,
  queryKeys.myAvailabilities,
];

function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function formatDuration(shift: Shift) {
  const minutes = Math.round((new Date(shift.endsAt).getTime() - new Date(shift.startsAt).getTime()) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}

// "Aujourd'hui" / "Demain" plutôt qu'une date brute quand c'est proche : c'est
// ce qui fait réagir sur un créneau de dernière minute.
function relativeDayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(d) - startOf(today)) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return 'Demain';
  return d.toLocaleDateString('fr-BE', { weekday: 'long' });
}

// Marché de shifts : on y trouve les shifts qu'un collègue propose de céder
// ET les créneaux libres publiés par le manager (ligne « Shifts disponibles »
// du planning, public choisi par le manager — décision #33). Dans les deux
// cas, plusieurs employés peuvent candidater ; le manager choisit ensuite.
// Tant que ce choix n'est pas fait, rien n'est attribué — candidater ici ne
// retire pas un shift d'échange à son propriétaire d'origine (voir CLAUDE.md).
// Pas de création d'horaires ici — uniquement le cycle offer/candidater.
//
// Liste verticale, lieu mis en avant (bandeau coloré par site + adresse) et
// filtre par site : sur un marché ouvert à plusieurs magasins, « où » compte
// autant que « quand ».
export function ShiftMarketplaceScreen() {
  const { colors: c, shiftPalette } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [segment, setSegment] = useState<Segment>('available');
  const [siteFilter, setSiteFilter] = useState<string | null>(null);
  // Depuis le cache, rechargé à chaque `shifts:changed` : une offre peut
  // trouver preneur, être validée/rejetée, ou un collègue candidater pendant
  // que l'écran reste ouvert.
  const myShiftsQuery = useMyShifts();
  const openOffersQuery = useOpenOffers();
  const users = useUsers().data ?? NO_USERS;
  const sites = useSites().data ?? NO_SITES;
  // Toujours "les miennes", même pour un manager (décision #31).
  const availabilities = useMyAvailabilities(user?.id).data ?? NO_AVAILABILITIES;
  const isLoading = myShiftsQuery.isPending || openOffersQuery.isPending;
  useRefreshOnFocus(REFRESHED_KEYS);
  const refreshNow = useManualRefresh(REFRESHED_KEYS);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  // Shift qu'on veut prendre un jour où l'on s'est déclaré indisponible :
  // on demande d'abord s'il faut lever l'indisponibilité ce jour-là.
  const [unavailablePrompt, setUnavailablePrompt] = useState<{
    entry: OpenShiftOffer;
    blocking: BlockingUnavailability;
  } | null>(null);

  // "Mes échanges" : mes propres shifts à venir, déjà proposés ou non.
  // getShifts ne renvoie que mes shifts, d'où le scan local. Un shift
  // terminé ne se propose plus (refusé par l'API, décision #32).
  const ownAssignments = useMemo(() => {
    const mine: OwnAssignment[] = [];
    const now = Date.now();
    for (const shift of myShiftsQuery.data ?? []) {
      if (new Date(shift.endsAt).getTime() <= now) continue;
      for (const assignment of shift.assignments ?? []) {
        if (assignment.userId === user?.id && (assignment.status === 'assigned' || assignment.status === 'offered')) {
          mine.push({ kind: 'own', id: assignment.id, shift, assignment });
        }
      }
    }
    return mine.sort((a, b) => a.shift.startsAt.localeCompare(b.shift.startsAt));
  }, [myShiftsQuery.data, user?.id]);

  // "Disponibles" : offres ouvertes des collègues et créneaux libres, via
  // l'endpoint dédié (l'API exclut déjà mes propres offres et ce qui
  // chevauche un de mes shifts).
  const openOffers = useMemo<OpenOffer[]>(
    () =>
      (openOffersQuery.data ?? []).map((o) => ({ kind: 'offer', id: o.id, shift: o.shift, hasApplied: o.hasApplied, entry: o })),
    [openOffersQuery.data],
  );

  // Après une action : recharge le marché et mes shifts (et mes dispos si
  // l'action en a levé une).
  const load = () =>
    Promise.all(
      [...REFRESHED_KEYS].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    ).then(() => {});

  const refresh = async () => {
    setIsRefreshing(true);
    await refreshNow().catch(() => {});
    setIsRefreshing(false);
  };

  const offerShift = async (assignmentId: string) => {
    setBusyId(assignmentId);
    setBanner(null);
    try {
      await apiClient.offerShiftAssignment(assignmentId);
      await load();
      setBanner({ kind: 'success', message: 'Shift proposé à vos collègues' });
    } catch (err) {
      setBanner({ kind: 'error', message: err instanceof Error ? err.message : 'Échec de la proposition' });
    } finally {
      setBusyId(null);
    }
  };

  // "Candidater", pas "Accepter" : ça n'attribue rien tout de suite, ça
  // ajoute juste l'employé à la liste que le manager arbitrera.
  const applyToOffer = async (entry: OpenShiftOffer) => {
    setBusyId(entry.id);
    setBanner(null);
    try {
      await apiClient.applyToMarketEntry(entry);
      await load();
      setBanner({ kind: 'success', message: 'Candidature envoyée, votre manager va trancher' });
    } catch (err) {
      // 400 si déjà candidat, 409 si un shift chevauche déjà ce créneau ou
      // si l'employé s'est déclaré indisponible — dans tous les cas,
      // l'utilisateur doit voir pourquoi ça n'a pas marché.
      setBanner({ kind: 'error', message: err instanceof Error ? err.message : 'Échec de la candidature' });
    } finally {
      setBusyId(null);
    }
  };

  // Avant de candidater : une indisponibilité déclarée sur ce créneau ferait
  // refuser la candidature (409, ensureAvailable) — on propose plutôt de la
  // lever pour ce jour-là.
  const takeShift = (entry: OpenShiftOffer) => {
    const blocking = findBlockingUnavailability(availabilities, entry.shift.startsAt, entry.shift.endsAt);
    if (blocking) {
      setUnavailablePrompt({ entry, blocking });
      return;
    }
    void applyToOffer(entry);
  };

  // Lève l'indisponibilité pour CE jour seulement, puis candidate. Une
  // exception ponctuelle est simplement repassée à Disponible ; une
  // indisponibilité récurrente reste en place pour les autres semaines, et
  // reçoit une exception "disponible" sur ce jour (même mécanisme que
  // « Garder la récurrence, libérer cette semaine », décision #18).
  const liftUnavailabilityAndApply = async () => {
    if (!unavailablePrompt) return;
    const { entry, blocking } = unavailablePrompt;
    setUnavailablePrompt(null);
    setBusyId(entry.id);
    setBanner(null);
    try {
      const fullDay = { startTime: '00:00', endTime: '23:59', isAvailable: true };
      if (blocking.isRecurring) {
        await apiClient.createAvailability({
          specificDate: toDateOnlyString(new Date(entry.shift.startsAt)),
          ...fullDay,
        });
      } else {
        await apiClient.updateAvailability(blocking.record.id, fullDay);
      }
    } catch (err) {
      setBanner({ kind: 'error', message: err instanceof Error ? err.message : "Impossible de lever l'indisponibilité" });
      setBusyId(null);
      return;
    }
    await applyToOffer(entry);
  };

  const siteById = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  // Une couleur stable par site (ordre de la liste des sites), pour qu'un
  // magasin se reconnaisse d'un coup d'œil d'une carte à l'autre.
  const siteColor = useCallback(
    (siteId: string) => {
      const index = sites.findIndex((s) => s.id === siteId);
      return shiftPalette[(index < 0 ? 0 : index) % shiftPalette.length];
    },
    [sites, shiftPalette],
  );
  const userName = (userId: string) => {
    const u = users.find((candidate) => candidate.id === userId);
    return u ? `${u.firstName} ${u.lastName}` : 'Un collègue';
  };

  const allRows: Row[] = segment === 'available' ? openOffers : ownAssignments;
  // Chips de filtre : seulement les sites réellement présents dans la liste.
  const siteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of allRows) counts.set(row.shift.siteId, (counts.get(row.shift.siteId) ?? 0) + 1);
    return counts;
  }, [allRows]);
  const activeFilter = siteFilter && siteCounts.has(siteFilter) ? siteFilter : null;
  const rows = activeFilter ? allRows.filter((r) => r.shift.siteId === activeFilter) : allRows;
  const toTake = openOffers.filter((o) => !o.hasApplied).length;

  const renderCard = (row: Row) => {
    const busy = busyId === row.id;
    const site = siteById.get(row.shift.siteId);
    const tint = siteColor(row.shift.siteId);
    const start = new Date(row.shift.startsAt);
    const alreadyApplied = row.kind === 'offer' && row.hasApplied;
    const pendingOffer = row.kind === 'own' && row.assignment.status === 'offered';
    const done = alreadyApplied || pendingOffer;

    return (
      <View key={row.id} style={styles.card}>
        <View style={styles.cardInner}>
        <View style={[styles.siteBand, { backgroundColor: tint.bg }]}>
          <View style={styles.siteIcon}>
            <Store size={16} strokeWidth={2} color={tint.fg} />
          </View>
          <View style={styles.siteTextWrap}>
            <Text style={[styles.siteName, { color: tint.fg }]} numberOfLines={1}>
              {site?.name ?? 'Site'}
            </Text>
            {site?.address ? (
              <View style={styles.addressRow}>
                <MapPin size={12} strokeWidth={2} color={tint.fg} />
                <Text style={[styles.siteAddress, { color: tint.fg }]} numberOfLines={1}>
                  {site.address}
                </Text>
              </View>
            ) : null}
          </View>
          {row.kind === 'offer' ? (
            <View style={styles.kindPill}>
              {row.entry.kind === 'swap' ? (
                <ArrowLeftRight size={12} strokeWidth={2} color={c.text} />
              ) : (
                <Sparkles size={12} strokeWidth={2} color={c.text} />
              )}
              <Text style={styles.kindPillText}>
                {row.entry.kind === 'swap' ? 'Échange' : 'Libre'}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.cardBody}>
          <View style={styles.dateBlock}>
            <Text style={styles.dateDay}>{start.getDate()}</Text>
            <Text style={styles.dateMonth}>
              {start.toLocaleDateString('fr-BE', { month: 'short' }).replace('.', '')}
            </Text>
          </View>
          <View style={styles.timeWrap}>
            <Text style={styles.relativeDay}>{relativeDayLabel(row.shift.startsAt)}</Text>
            <Text style={styles.timeRange}>
              {formatTime(row.shift.startsAt)} – {formatTime(row.shift.endsAt)}
            </Text>
            <View style={styles.metaRow}>
              <View style={styles.metaChip}>
                <Clock size={14} strokeWidth={2} color={c.textSecondary} />
                <Text style={styles.metaText}>{formatDuration(row.shift)}</Text>
              </View>
              {row.shift.roleNeeded ? (
                <View style={styles.metaChip}>
                  <Briefcase size={14} strokeWidth={2} color={c.textSecondary} />
                  <Text style={styles.metaText}>{row.shift.roleNeeded}</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        {row.kind === 'offer' && row.entry.offeredBy ? (
          <View style={styles.byRow}>
            <View style={styles.miniAvatar}>
              <Text style={styles.miniAvatarText}>{initials(userName(row.entry.offeredBy))}</Text>
            </View>
            <Text style={styles.byName}>
              Proposé par <Text style={styles.byNameStrong}>{userName(row.entry.offeredBy)}</Text>
            </Text>
          </View>
        ) : row.kind === 'offer' ? (
          <View style={styles.byRow}>
            <View style={[styles.miniAvatar, styles.openSlotIcon]}>
              <Megaphone size={14} strokeWidth={2} color={c.primary} />
            </View>
            <Text style={styles.byName}>Créneau ouvert par votre manager</Text>
          </View>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.cta,
            done && styles.ctaDone,
            pressed && !done && styles.ctaPressed,
            busy && styles.ctaBusy,
          ]}
          disabled={busy || done}
          onPress={() => (row.kind === 'own' ? offerShift(row.assignment.id) : takeShift(row.entry))}
        >
          {busy ? (
            <ActivityIndicator color={c.onPrimary} size="small" />
          ) : done ? (
            <>
              {alreadyApplied ? (
                <CircleCheck size={18} strokeWidth={2} color={c.success.fg} />
              ) : (
                <Hourglass size={18} strokeWidth={2} color={c.success.fg} />
              )}
              <Text style={styles.ctaDoneText}>{alreadyApplied ? 'Candidature envoyée' : 'Proposé, en attente de preneur'}</Text>
            </>
          ) : (
            <>
              <Text style={styles.ctaText}>{row.kind === 'own' ? 'Proposer à mes collègues' : 'Je prends ce shift'}</Text>
              <ArrowRight size={18} strokeWidth={2} color={c.onPrimary} />
            </>
          )}
        </Pressable>
        </View>
      </View>
    );
  };

  const filterChips = siteCounts.size > 1 ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
      <Pressable style={[styles.chip, !activeFilter && styles.chipActive]} onPress={() => setSiteFilter(null)}>
        <Text style={[styles.chipText, !activeFilter && styles.chipTextActive]}>Tous · {allRows.length}</Text>
      </Pressable>
      {[...siteCounts.entries()].map(([siteId, count]) => {
        const active = activeFilter === siteId;
        const tint = siteColor(siteId);
        return (
          <Pressable
            key={siteId}
            style={[styles.chip, active && { backgroundColor: tint.fg, borderColor: tint.fg }]}
            onPress={() => setSiteFilter(active ? null : siteId)}
          >
            <View style={[styles.chipDot, { backgroundColor: active ? c.background : tint.fg }]} />
            <Text style={[styles.chipText, active && styles.chipTextOnTint]}>
              {siteById.get(siteId)?.name ?? 'Site'} · {count}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  ) : null;

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        stickyHeaderIndices={[1]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={c.primary} colors={[c.primary]} />}
      >
        <View style={styles.px}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>Marché de shifts</Text>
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

          <View style={styles.hero}>
            <View style={styles.heroIcon}>
              <Zap size={20} strokeWidth={2} color={c.onPrimary} />
            </View>
            <View style={styles.heroText}>
              <Text style={styles.heroTitle}>
                {toTake === 0
                  ? 'Rien à prendre pour le moment'
                  : `${toTake} shift${toTake > 1 ? 's' : ''} à prendre`}
              </Text>
              <Text style={styles.heroSubtitle}>
                {toTake === 0
                  ? 'Tirez vers le bas pour actualiser'
                  : 'Candidatez, votre manager choisit parmi les volontaires'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.stickyBar}>
          <View style={[styles.segmented, styles.pxMargin]}>
            <Pressable style={[styles.seg, segment === 'available' && styles.segActive]} onPress={() => setSegment('available')} accessibilityRole="tab" accessibilityState={{ selected: segment === 'available' }}>
              <Text style={[styles.segText, segment === 'available' && styles.segTextActive]}>
                Disponibles{openOffers.length ? ` · ${openOffers.length}` : ''}
              </Text>
            </Pressable>
            <Pressable style={[styles.seg, segment === 'mine' && styles.segActive]} onPress={() => setSegment('mine')} accessibilityRole="tab" accessibilityState={{ selected: segment === 'mine' }}>
              <Text style={[styles.segText, segment === 'mine' && styles.segTextActive]}>
                Mes shifts{ownAssignments.length ? ` · ${ownAssignments.length}` : ''}
              </Text>
            </Pressable>
          </View>
          {filterChips}
        </View>

        <View style={styles.px}>
          {banner ? (
            <View style={styles.bannerWrap}>
              <ConfirmationBanner kind={banner.kind} message={banner.message} onHide={() => setBanner(null)} />
            </View>
          ) : null}

          {isLoading ? (
            <ActivityIndicator style={styles.loader} color={c.primary} />
          ) : rows.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}>
                {segment === 'available' ? (
                  <Coffee size={28} strokeWidth={2} color={c.primary} />
                ) : (
                  <CalendarDays size={28} strokeWidth={2} color={c.primary} />
                )}
              </View>
              <Text style={styles.emptyTitle}>
                {segment === 'available' ? 'Aucun shift disponible' : 'Aucun shift à proposer'}
              </Text>
              <Text style={styles.emptyText}>
                {segment === 'available'
                  ? 'Les créneaux libres et les échanges de vos collègues apparaîtront ici.'
                  : 'Vos prochains shifts publiés apparaîtront ici pour être proposés.'}
              </Text>
            </View>
          ) : (
            <View style={styles.list}>{rows.map(renderCard)}</View>
          )}
        </View>
      </ScrollView>

      <Modal
        visible={unavailablePrompt !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setUnavailablePrompt(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}>
              <CalendarX size={22} strokeWidth={2} color={c.warning.fg} />
            </View>
            <Text style={styles.modalTitle}>Vous êtes indisponible ce jour-là</Text>
            <Text style={styles.modalMessage}>
              {unavailablePrompt
                ? `Vous vous êtes déclaré indisponible le ${new Date(unavailablePrompt.entry.shift.startsAt).toLocaleDateString(
                    'fr-BE',
                    { weekday: 'long', day: 'numeric', month: 'long' },
                  )}${unavailablePrompt.blocking.isRecurring ? ' (chaque semaine)' : ''}. Voulez-vous retirer cette indisponibilité pour ce jour et prendre le shift ?`
                : ''}
            </Text>
            {unavailablePrompt?.blocking.isRecurring ? (
              <Text style={styles.modalHint}>
                Votre indisponibilité récurrente reste active pour les autres semaines : seul ce jour devient une
                exception.
              </Text>
            ) : null}
            <Pressable style={withPressedFeedback(styles.modalPrimaryBtn)} onPress={liftUnavailabilityAndApply} accessibilityRole="button">
              <Text style={styles.modalPrimaryBtnText}>Oui, retirer et prendre le shift</Text>
            </Pressable>
            <Pressable style={withPressedFeedback(styles.modalCancelBtn)} onPress={() => setUnavailablePrompt(null)} accessibilityRole="button">
              <Text style={styles.modalCancelBtnText}>Non, garder mon indisponibilité</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, fonts, opacity, badge, floatingShadow }: Theme) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background },
    scrollContent: { paddingTop: spacing.xxl, paddingBottom: spacing.xxxl },
    px: { paddingHorizontal: spacing.lg },
    pxMargin: { marginHorizontal: spacing.lg },

    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    title: { ...typography.title, color: c.text },
    avatar: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.full,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { ...typography.small, fontFamily: fonts.bold, color: c.primary },

    hero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      marginTop: spacing.lg,
      padding: spacing.lg,
      borderRadius: radius.md,
      backgroundColor: c.primary,
    },
    heroIcon: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.md,
      backgroundColor: c.onPrimarySubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    heroText: { flex: 1 },
    heroTitle: { ...typography.heading, color: c.onPrimary },
    heroSubtitle: { ...typography.caption, fontFamily: fonts.medium, color: c.onPrimaryMuted, marginTop: spacing.xs },

    stickyBar: { backgroundColor: c.background, paddingTop: spacing.lg, paddingBottom: spacing.md },
    segmented: {
      flexDirection: 'row',
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.xs,
    },
    seg: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: sizes.touchMin - spacing.sm, borderRadius: radius.sm },
    segActive: { backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
    segText: { ...typography.small, fontFamily: fonts.semibold, color: c.textSecondary },
    segTextActive: { color: c.text },

    chipsRow: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: sizes.touchMin - spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.background,
    },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipDot: { width: spacing.sm, height: spacing.sm, borderRadius: radius.full },
    chipText: { ...typography.caption, color: c.text },
    chipTextActive: { color: c.onPrimary },
    chipTextOnTint: { color: c.background },

    bannerWrap: { marginTop: spacing.sm },
    loader: { marginTop: spacing.xxxl },
    list: { gap: spacing.md, marginTop: spacing.sm },

    // Pas d'ombre (charte) : la carte se détache par sa bordure ; `overflow:
    // hidden` arrondit le bandeau du site.
    card: {
      backgroundColor: c.background,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.border,
    },
    cardInner: { borderRadius: radius.md, overflow: 'hidden' },
    siteBand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    siteIcon: {
      width: 32,
      height: 32,
      borderRadius: radius.sm,
      backgroundColor: c.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    siteTextWrap: { flex: 1 },
    siteName: { ...typography.bodyStrong, fontFamily: fonts.bold },
    addressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
    siteAddress: { ...typography.caption, fontFamily: fonts.medium, flexShrink: 1 },
    kindPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      ...badge,
      borderRadius: radius.full,
      backgroundColor: c.background,
    },
    kindPillText: { ...typography.caption, color: c.text },

    cardBody: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
    dateBlock: {
      width: 56,
      height: 60,
      borderRadius: radius.md,
      backgroundColor: c.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dateDay: { ...typography.title, color: c.text, fontVariant: ['tabular-nums'] },
    dateMonth: { ...typography.caption, fontFamily: fonts.bold, color: c.textSecondary, textTransform: 'uppercase' },
    timeWrap: { flex: 1 },
    relativeDay: { ...typography.caption, color: c.textSecondary, textTransform: 'capitalize' },
    timeRange: { ...typography.title, color: c.text, marginTop: spacing.xs, fontVariant: ['tabular-nums'] },
    metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
    metaChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      ...badge,
      borderRadius: radius.full,
      backgroundColor: c.neutral.bg,
    },
    metaText: { ...typography.caption, color: c.textSecondary, fontVariant: ['tabular-nums'] },

    byRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.lg },
    miniAvatar: {
      width: spacing.xl,
      height: spacing.xl,
      borderRadius: radius.full,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniAvatarText: { ...typography.caption, fontFamily: fonts.bold, color: c.primary },
    openSlotIcon: { backgroundColor: c.primarySoft },
    byName: { ...typography.caption, fontFamily: fonts.medium, color: c.textSecondary, flexShrink: 1 },
    byNameStrong: { fontFamily: fonts.bold, color: c.text },

    cta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      margin: spacing.lg,
      minHeight: sizes.button,
      backgroundColor: c.primary,
      borderRadius: radius.md,
    },
    ctaPressed: { backgroundColor: c.primaryPressed },
    ctaBusy: { opacity: opacity.disabled },
    ctaText: { ...typography.bodyStrong, color: c.onPrimary },
    ctaDone: { backgroundColor: c.success.bg },
    ctaDoneText: { ...typography.small, fontFamily: fonts.bold, color: c.success.fg },

    modalOverlay: {
      flex: 1,
      backgroundColor: c.overlay,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xl,
    },
    modalCard: {
      width: '100%',
      backgroundColor: c.background,
      borderRadius: radius.lg,
      padding: spacing.xl,
      gap: spacing.md,
      ...floatingShadow,
    },
    modalIcon: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.md,
      backgroundColor: c.warning.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalTitle: { ...typography.heading, color: c.text },
    modalMessage: { ...typography.small, color: c.textSecondary },
    modalHint: {
      ...typography.caption,
      fontFamily: fonts.medium,
      color: c.textSecondary,
      backgroundColor: c.surface,
      padding: spacing.md,
      borderRadius: radius.md,
    },
    modalPrimaryBtn: {
      backgroundColor: c.primary,
      borderRadius: radius.md,
      minHeight: sizes.button,
      paddingHorizontal: spacing.lg,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: spacing.xs,
    },
    modalPrimaryBtnText: { ...typography.bodyStrong, color: c.onPrimary, textAlign: 'center' },
    modalCancelBtn: { alignItems: 'center', justifyContent: 'center', minHeight: sizes.touchMin },
    modalCancelBtnText: { ...typography.small, fontFamily: fonts.semibold, color: c.textSecondary },

    emptyState: { alignItems: 'center', paddingVertical: spacing.xxxl, paddingHorizontal: spacing.xl },
    emptyIcon: {
      width: 64,
      height: 64,
      borderRadius: radius.lg,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyTitle: { ...typography.heading, color: c.text, marginTop: spacing.lg },
    emptyText: { ...typography.small, color: c.textSecondary, textAlign: 'center', marginTop: spacing.sm },
  });
