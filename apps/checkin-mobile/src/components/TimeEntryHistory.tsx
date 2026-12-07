import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight, Coffee, LogIn, LogOut, Play, type LucideIcon } from 'lucide-react-native';
import type { TimeEntrySource, TimeEntryType } from '@horaires/shared-types';
import { useMyTimeEntries } from '../lib/queries';
import { buildHistory, formatWorked } from '../lib/timeEntryHistory';
import { useTheme, useThemedStyles, type Theme } from '../theme';

const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

// Couleur = clé du thème (résolue au rendu, mode clair ou sombre).
const TYPE_STYLES: Record<TimeEntryType, { label: string; icon: LucideIcon; tone: (c: Theme['colors']) => string }> = {
  clock_in: { label: 'Arrivée', icon: LogIn, tone: (c) => c.success.fg },
  break_start: { label: 'Pause', icon: Coffee, tone: (c) => c.warning.fg },
  break_end: { label: 'Reprise', icon: Play, tone: (c) => c.primary },
  clock_out: { label: 'Départ', icon: LogOut, tone: (c) => c.textSecondary },
};

const SOURCE_LABELS: Record<TimeEntrySource, string> = {
  qr_scan_own_phone: 'QR',
  badge_scan: 'Badge',
  pin_code: 'PIN',
  gps: 'GPS',
  manual_by_manager: 'Manager',
};

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function time(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
}

// Historique de ses pointages, mois par mois (Profil de checkin-mobile) —
// l'employé consulte lui-même ses données de pointage (exigence
// « accessible » de la conformité belge). Lecture seule : une correction
// passe par le manager (pointage manuel, motif obligatoire).
export function TimeEntryHistory({ userId }: { userId: string | undefined }) {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const currentMonth = useMemo(() => startOfMonth(new Date()), []);
  const [month, setMonth] = useState(currentMonth);
  const query = useMyTimeEntries(userId, month);
  const days = useMemo(() => buildHistory(query.data ?? []), [query.data]);
  const totalMs = days.reduce((sum, d) => sum + d.workedMs, 0);
  const isCurrentMonth = month.getTime() === currentMonth.getTime();

  const goToMonth = (delta: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Mes pointages</Text>
        <View style={styles.monthNav}>
          <Pressable style={styles.arrow} onPress={() => goToMonth(-1)} accessibilityLabel="Mois précédent" hitSlop={9}>
            <ChevronLeft size={18} strokeWidth={2} color={c.textSecondary} />
          </Pressable>
          <Text style={styles.monthLabel}>
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </Text>
          <Pressable
            style={[styles.arrow, isCurrentMonth && styles.arrowDisabled]}
            onPress={() => goToMonth(1)}
            disabled={isCurrentMonth}
            accessibilityLabel="Mois suivant"
            hitSlop={9}
          >
            <ChevronRight size={18} strokeWidth={2} color={c.textSecondary} />
          </Pressable>
        </View>
      </View>

      {query.data === undefined ? (
        query.isError ? (
          <Text style={styles.empty}>Impossible de charger vos pointages.</Text>
        ) : (
          <ActivityIndicator style={styles.loader} color={c.primary} />
        )
      ) : days.length === 0 ? (
        <Text style={styles.empty}>Aucun pointage ce mois-ci.</Text>
      ) : (
        <>
          <View style={styles.summary}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryValue}>{formatWorked(totalMs)}</Text>
              <Text style={styles.summaryLabel}>travaillées</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryItem}>
              <Text style={styles.summaryValue}>{days.length}</Text>
              <Text style={styles.summaryLabel}>jour{days.length > 1 ? 's' : ''} pointé{days.length > 1 ? 's' : ''}</Text>
            </View>
          </View>

          {days.map((day) => (
            <View key={day.key} style={styles.day}>
              <View style={styles.dayHeader}>
                <Text style={styles.dayLabel}>
                  {day.date.toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' })}
                </Text>
                {day.ongoing ? (
                  <Text style={[styles.dayFlag, { color: c.success.fg }]}>En cours</Text>
                ) : day.missingClockOut ? (
                  <Text style={[styles.dayFlag, { color: c.danger.fg }]}>Départ manquant</Text>
                ) : null}
                <Text style={styles.dayTotal}>{formatWorked(day.workedMs)}</Text>
              </View>
              <View style={styles.entries}>
                {day.entries.map((entry) => {
                  const type = TYPE_STYLES[entry.type];
                  const Icon = type.icon;
                  return (
                    <View key={entry.id} style={styles.entry}>
                      <Icon size={14} strokeWidth={2} color={type.tone(c)} />
                      <Text style={styles.entryTime}>{time(entry.timestamp)}</Text>
                      <Text style={styles.entryMeta}>
                        {type.label} · {SOURCE_LABELS[entry.source] ?? entry.source}
                        {entry.isCorrection ? ' · corrigé par votre manager' : entry.isEdited ? ' · modifié' : ''}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts, opacity }: Theme) =>
  StyleSheet.create({
  card: {
    marginTop: spacing.lg,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.bodyStrong, fontFamily: fonts.bold,  color: c.text },
  monthNav: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  arrow: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  arrowDisabled: { opacity: opacity.disabled },
  monthLabel: { ...typography.small, fontFamily: fonts.semibold,  color: c.text, minWidth: 104, textAlign: 'center' },

  loader: { marginVertical: spacing.xl},
  empty: { ...typography.small,  color: c.textSecondary, marginTop: spacing.lg},

  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
  },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryValue: { ...typography.heading, color: c.primary, fontVariant: ['tabular-nums'] },
  summaryLabel: { ...typography.caption, fontFamily: fonts.medium,  color: c.textSecondary, marginTop: spacing.xs},
  summaryDivider: { width: 1, alignSelf: 'stretch', backgroundColor: c.border },

  day: { marginTop: spacing.lg, paddingTop: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  dayHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  dayLabel: { flex: 1, ...typography.small, fontFamily: fonts.bold,  color: c.text, textTransform: 'capitalize' },
  dayFlag: { ...typography.caption, fontFamily: fonts.bold },
  dayTotal: { ...typography.small, fontFamily: fonts.bold, color: c.text, fontVariant: ['tabular-nums'] },
  entries: { marginTop: spacing.sm, gap: spacing.sm},
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  entryTime: { ...typography.small, fontFamily: fonts.semibold,  color: c.text, fontVariant: ['tabular-nums'] },
  entryMeta: { ...typography.caption, fontFamily: fonts.medium,  color: c.textSecondary },
});
