import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import {
  ArrowRight,
  Bell,
  Calendar,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  CircleCheck,
  CircleX,
  Clock,
  Store,
  Wifi,
  WifiOff,
  Zap,
  type LucideIcon,
} from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import type { AppNotification, NotificationType } from '@horaires/shared-types';
import { toUserMessage } from '@horaires/api-client';
import { ErrorNotice } from '../components/ErrorNotice';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { useNotifications } from '../services/Notifications';
import { withPressedFeedback } from '../lib/pressedStyle';
import { openNotificationTarget } from '../lib/notificationTargets';
import { BeachIcon } from '../components/BeachIcon';

// Une couleur par type (couleurs de statut de la charte, toujours avec le
// libellé) : vert = planning ou réussite, neutre = marché, rouge = refus.
const TYPE_STYLES: Record<
  NotificationType,
  // 'beach' : parasol maison (BeachIcon), absent de Lucide.
  { label: string; icon: LucideIcon | 'beach'; tone: (c: Theme['colors']) => { fg: string; bg: string }; cta: string }
> = {
  shift_assigned: {
    label: 'Planning',
    icon: Calendar,
    tone: (c) => ({ fg: c.primary, bg: c.primarySoft }),
    cta: 'Voir mon planning',
  },
  application_accepted: {
    label: 'Candidature',
    icon: CircleCheck,
    tone: (c) => c.success,
    cta: 'Voir mon planning',
  },
  shift_available: {
    label: 'Marché',
    icon: Zap,
    tone: (c) => c.neutral,
    cta: 'Voir le marché',
  },
  absence_approved: {
    label: 'Congé',
    icon: 'beach',
    tone: (c) => c.success,
    cta: 'Voir mes congés',
  },
  absence_rejected: {
    label: 'Congé',
    icon: CircleX,
    tone: (c) => c.danger,
    cta: 'Voir mes congés',
  },
  offline_clock_rejected: {
    label: 'Pointage',
    icon: Clock,
    tone: (c) => c.danger,
    cta: 'Voir mes pointages',
  },
  // Aux managers (décision #54) : rien à ouvrir dans l'app, pas de lien.
  device_offline: {
    label: 'Tablette',
    icon: WifiOff,
    tone: (c) => c.warning,
    cta: '',
  },
  device_online: {
    label: 'Tablette',
    icon: Wifi,
    tone: (c) => c.success,
    cta: '',
  },
};

type Filter = 'all' | 'unread';
type Section = { title: string; data: AppNotification[] };

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

// Sections dans l'ordre chronologique inverse (la liste arrive déjà triée,
// plus récente d'abord).
function sectionTitle(iso: string): string {
  const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / DAY_MS);
  if (days <= 0) return "Aujourd'hui";
  if (days === 1) return 'Hier';
  if (days < 7) return 'Cette semaine';
  return 'Plus ancien';
}

function groupByDay(items: AppNotification[]): Section[] {
  const sections: Section[] = [];
  for (const item of items) {
    const title = sectionTitle(item.createdAt);
    const last = sections[sections.length - 1];
    if (last?.title === title) last.data.push(item);
    else sections.push({ title, data: [item] });
  }
  return sections;
}

// Heure pour aujourd'hui, sinon durée écoulée ou date.
function timeLabel(iso: string): string {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "À l'instant";
  if (minutes < 60) return `${minutes} min`;
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / DAY_MS);
  if (days <= 0) return date.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'Hier';
  if (days < 7) return date.toLocaleDateString('fr-BE', { weekday: 'long' });
  return date.toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' });
}

// Le backend rédige « lun. 16 nov. · 09:00–17:00 · Site » (avec parfois une
// phrase autour) : on en tire jour, horaire et magasin pour les afficher en
// pastilles. Texte inattendu -> affiché tel quel.
function shiftDetails(body: string): { day: string; time: string; site: string } | null {
  const core = body.replace(/^Le shift est à vous : /, '').replace(/ — à prendre dans le marché$/, '');
  const parts = core.split(' · ');
  if (parts.length !== 3) return null;
  const [day, time, site] = parts;
  return { day, time, site };
}

export function NotificationsScreen() {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation<any>();
  const { items, unreadCount, isLoading, error, refresh, markRead, markAllRead } = useNotifications();
  const [filter, setFilter] = useState<Filter>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const sections = useMemo(
    () => groupByDay(filter === 'unread' ? items.filter((n) => !n.readAt) : items),
    [items, filter],
  );

  const onRefresh = async () => {
    setIsRefreshing(true);
    await refresh();
    setIsRefreshing(false);
  };

  const open = (notification: AppNotification) => {
    markRead(notification.id);
    openNotificationTarget(
      (name, params) => (navigation as { navigate: (n: string, p?: object) => void }).navigate(name, params),
      notification.type,
      notification.shiftId,
    );
  };

  const renderItem = ({ item }: { item: AppNotification }) => {
    const unread = !item.readAt;
    const type = TYPE_STYLES[item.type];
    const tone = type.tone(c);
    const iconColor = unread ? c.onPrimary : tone.fg;
    const details = shiftDetails(item.body);
    return (
      <Pressable
        onPress={() => open(item)}
        style={withPressedFeedback(styles.card, !unread && styles.cardRead)}
        accessibilityRole="button"
        accessibilityLabel={`${unread ? 'Non lue. ' : ''}${item.title}. ${item.body}`}
      >
                <View style={styles.cardTop}>
          <View style={[styles.typeIcon, { backgroundColor: unread ? tone.fg : tone.bg }]}>
            {type.icon === 'beach' ? (
              <BeachIcon size={20} color={iconColor} />
            ) : (
              <type.icon size={20} strokeWidth={2} color={iconColor} />
            )}
          </View>
          <View style={styles.cardHeading}>
            <View style={styles.cardMetaRow}>
              <View style={[styles.typePill, { backgroundColor: tone.bg }]}>
                <Text style={[styles.typePillText, { color: tone.fg }]}>{type.label}</Text>
              </View>
              <Text style={styles.time}>{timeLabel(item.createdAt)}</Text>
              {unread ? <View style={styles.unreadDot} accessibilityLabel="Non lue" /> : null}
            </View>
            <Text style={[styles.title, !unread && styles.titleRead]} numberOfLines={2}>
              {item.title}
            </Text>
          </View>
        </View>

        {details ? (
          <View style={styles.chips}>
            <View style={styles.chip}>
              <CalendarDays size={14} strokeWidth={2} color={c.textSecondary} />
              <Text style={styles.chipText}>{details.day}</Text>
            </View>
            <View style={styles.chip}>
              <Clock size={14} strokeWidth={2} color={c.textSecondary} />
              <Text style={[styles.chipText, styles.tabular]}>{details.time}</Text>
            </View>
            <View style={[styles.chip, styles.chipSite]}>
              <Store size={14} strokeWidth={2} color={c.textSecondary} />
              <Text style={styles.chipText} numberOfLines={1}>
                {details.site}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={styles.body}>{item.body}</Text>
        )}

        {type.cta ? (
          <View style={styles.ctaRow}>
            <Text style={styles.ctaText}>{type.cta}</Text>
            <ArrowRight size={16} strokeWidth={2} color={c.primary} />
          </View>
        ) : null}
      </Pressable>
    );
  };

  const header = (
    <View>
      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          {unreadCount > 0 ? (
            <Bell size={20} strokeWidth={2} color={c.onPrimary} />
          ) : (
            <CheckCheck size={20} strokeWidth={2} color={c.onPrimary} />
          )}
        </View>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle}>
            {unreadCount === 0
              ? 'Vous êtes à jour'
              : `${unreadCount} nouvelle${unreadCount > 1 ? 's' : ''} notification${unreadCount > 1 ? 's' : ''}`}
          </Text>
          <Text style={styles.heroSubtitle}>
            {unreadCount === 0 ? 'Rien de nouveau depuis votre dernière visite' : 'Touchez une notification pour l’ouvrir'}
          </Text>
        </View>
        {unreadCount > 0 ? (
          <Pressable
            onPress={markAllRead}
            style={withPressedFeedback(styles.heroButton)}
            accessibilityRole="button"
            accessibilityLabel="Tout marquer comme lu"
            hitSlop={6}
          >
            <CheckCheck size={20} strokeWidth={2} color={c.primary} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.segmented}>
        <Pressable style={[styles.seg, filter === 'all' && styles.segActive]} onPress={() => setFilter('all')} accessibilityRole="tab" accessibilityState={{ selected: filter === 'all' }}>
          <Text style={[styles.segText, filter === 'all' && styles.segTextActive]}>Toutes</Text>
        </Pressable>
        <Pressable style={[styles.seg, filter === 'unread' && styles.segActive]} onPress={() => setFilter('unread')} accessibilityRole="tab" accessibilityState={{ selected: filter === 'unread' }}>
          <Text style={[styles.segText, filter === 'unread' && styles.segTextActive]}>
            Non lues{unreadCount > 0 ? ` · ${unreadCount}` : ''}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const empty = (
    <View style={styles.emptyState}>
      <View style={styles.emptyHalo}>
        <View style={styles.emptyIcon}>
          {filter === 'unread' ? (
            <CheckCheck size={32} strokeWidth={2} color={c.primary} />
          ) : (
            <Bell size={32} strokeWidth={2} color={c.primary} />
          )}
        </View>
      </View>
      <Text style={styles.emptyTitle}>{filter === 'unread' ? 'Tout est lu' : 'Tout est calme'}</Text>
      <Text style={styles.emptyText}>
        {filter === 'unread'
          ? 'Vous avez pris connaissance de toutes vos notifications.'
          : 'Vous serez prévenu ici quand un shift vous est attribué, quand votre candidature est acceptée ou quand un nouveau shift est disponible.'}
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={withPressedFeedback(styles.backButton)}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          hitSlop={6}
        >
          <ChevronLeft size={22} strokeWidth={2} color={c.text} />
        </Pressable>
        <Text style={styles.screenTitle}>Notifications</Text>
      </View>

      {isLoading && items.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={c.primary} />
      ) : error && items.length === 0 ? (
        <ErrorNotice error={{ ...toUserMessage(error, 'loadNotifications'), retry: () => void refresh() }} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => <Text style={styles.sectionTitle}>{section.title}</Text>}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={c.primary} colors={[c.primary]} />}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, fonts, badge }: Theme) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: c.background, paddingTop: spacing.xxl, paddingHorizontal: spacing.lg },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    backButton: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.full,
      backgroundColor: c.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    screenTitle: { flex: 1, ...typography.title, color: c.text },
    loader: { marginTop: spacing.xxxl },
    listContent: { paddingBottom: spacing.xxxl },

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
    heroButton: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.md,
      backgroundColor: c.background,
      alignItems: 'center',
      justifyContent: 'center',
    },

    segmented: {
      flexDirection: 'row',
      marginTop: spacing.lg,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.xs,
    },
    seg: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: sizes.touchMin - spacing.sm, borderRadius: radius.sm },
    segActive: { backgroundColor: c.background, borderWidth: 1, borderColor: c.border },
    segText: { ...typography.small, fontFamily: fonts.semibold, color: c.textSecondary },
    segTextActive: { color: c.text },

    sectionTitle: {
      ...typography.caption,
      textTransform: 'uppercase',
      color: c.textSecondary,
      marginTop: spacing.xl,
      marginBottom: spacing.md,
    },

    card: {
      backgroundColor: c.surface,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.border,
      padding: spacing.lg,
      marginBottom: spacing.md,
    },
    cardRead: { backgroundColor: c.background },
    cardTop: { flexDirection: 'row', gap: spacing.md },
    typeIcon: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardHeading: { flex: 1, gap: spacing.xs },
    cardMetaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    typePill: { ...badge, borderRadius: radius.full },
    typePillText: { ...typography.caption },
    time: { flex: 1, ...typography.caption, fontFamily: fonts.medium, color: c.textSecondary },
    unreadDot: { width: spacing.sm, height: spacing.sm, borderRadius: radius.full, backgroundColor: c.primary },
    title: { ...typography.bodyStrong, fontFamily: fonts.bold, color: c.text },
    titleRead: { fontFamily: fonts.semibold, color: c.textSecondary },
    body: { ...typography.small, color: c.textSecondary, marginTop: spacing.md, marginLeft: sizes.touchMin + spacing.md },

    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing.sm,
      marginTop: spacing.md,
      marginLeft: sizes.touchMin + spacing.md,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      ...badge,
      borderRadius: radius.full,
      backgroundColor: c.neutral.bg,
    },
    chipSite: { flexShrink: 1 },
    chipText: { ...typography.caption, color: c.textSecondary, flexShrink: 1 },
    tabular: { fontVariant: ['tabular-nums'] },

    ctaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginTop: spacing.md,
      marginLeft: sizes.touchMin + spacing.md,
    },
    ctaText: { ...typography.small, fontFamily: fonts.bold, color: c.primary },

    emptyState: { alignItems: 'center', paddingTop: spacing.xxxl, paddingHorizontal: spacing.xl },
    emptyHalo: {
      width: 104,
      height: 104,
      borderRadius: radius.full,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyIcon: {
      width: 68,
      height: 68,
      borderRadius: radius.lg,
      backgroundColor: c.background,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyTitle: { ...typography.heading, color: c.text, marginTop: spacing.lg },
    emptyText: { ...typography.small, color: c.textSecondary, textAlign: 'center', marginTop: spacing.sm },
  });
