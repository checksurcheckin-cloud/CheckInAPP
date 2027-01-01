import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ChevronLeft, Plus } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import type { Absence, AbsenceStatus, AbsenceType } from '@horaires/shared-types';
import { loadError } from '../components/ErrorNotice';
import { alertFailure, failure } from '../lib/errors';
import { apiClient, useAuth } from '../services/AuthService';
import { queryKeys, useManualRefresh, useMyAbsences, useRefreshOnFocus } from '../lib/queries';
import { useQueryClient } from '@tanstack/react-query';
import { withPressedFeedback } from '../lib/pressedStyle';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { BeachIcon } from '../components/BeachIcon';

// Ce qu'un employé peut demander lui-même : la maladie et l'accident de
// travail sont encodés par le manager (décision #42).
const REQUESTABLE: { type: AbsenceType; label: string }[] = [
  { type: 'annual_leave', label: 'Congé annuel' },
  { type: 'family_leave', label: 'Petit chômage' },
  { type: 'unpaid_leave', label: 'Sans solde' },
  { type: 'training', label: 'Formation' },
  { type: 'other', label: 'Autre' },
];

const TYPE_LABELS: Record<AbsenceType, string> = {
  sick: 'Maladie',
  work_accident: 'Accident de travail',
  annual_leave: 'Congé annuel',
  family_leave: 'Petit chômage',
  unpaid_leave: 'Congé sans solde',
  training: 'Formation',
  other: 'Autre absence',
};

// Statut = couleur + texte (BRAND.md, tableau Statuts), résolu au rendu.
const STATUS: Record<AbsenceStatus, { label: string; tone: (c: Theme['colors']) => { fg: string; bg: string } }> = {
  requested: { label: 'En attente', tone: (c) => c.warning },
  approved: { label: 'Acceptée', tone: (c) => c.success },
  rejected: { label: 'Refusée', tone: (c) => c.danger },
  cancelled: { label: 'Annulée', tone: (c) => c.neutral },
};

const REFRESHED_KEYS = [queryKeys.myAbsences];

function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fromKey(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

function longDate(key: string) {
  return fromKey(key).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'long' });
}

function period(a: Absence) {
  const start = a.startDate.slice(0, 10);
  const end = a.endDate.slice(0, 10);
  return start === end ? `Le ${longDate(start)}` : `Du ${longDate(start)} au ${longDate(end)}`;
}

// « Mes congés » : demander un congé (validé ensuite par le manager sur
// web-manager), suivre ses demandes et annuler celles encore en attente.
export function AbsencesScreen() {
  const { colors: c, scheme } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const absencesQuery = useMyAbsences(user?.id);
  useRefreshOnFocus(REFRESHED_KEYS);
  const refreshNow = useManualRefresh(REFRESHED_KEYS);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const today = dateKey(new Date());
  const [type, setType] = useState<AbsenceType>('annual_leave');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState<'start' | 'end' | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  // Les plus récentes d'abord ; les absences passées depuis longtemps
  // n'intéressent plus.
  const absences = [...(absencesQuery.data ?? [])].sort((a, b) => b.startDate.localeCompare(a.startDate));
  const upcoming = absences.filter((a) => a.endDate.slice(0, 10) >= today);
  const past = absences.filter((a) => a.endDate.slice(0, 10) < today).slice(0, 10);

  const refresh = async () => {
    setIsRefreshing(true);
    await refreshNow().catch(() => {});
    setIsRefreshing(false);
  };

  const submit = async () => {
    setIsSending(true);
    try {
      await apiClient.createAbsence({ type, startDate, endDate, note: note.trim() || undefined });
      setFormOpen(false);
      setNote('');
      await queryClient.invalidateQueries({ queryKey: queryKeys.myAbsences });
      Alert.alert('Demande envoyée', 'Votre manager va la traiter. Vous serez prévenu de sa décision.');
    } catch (err) {
      alertFailure(failure(err, 'saveAbsence', submit));
    } finally {
      setIsSending(false);
    }
  };

  const confirmCancel = async (absence: Absence) => {
    try {
      await apiClient.cancelAbsence(absence.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.myAbsences });
    } catch (err) {
      alertFailure(failure(err, 'cancelAbsence', () => confirmCancel(absence)));
    }
  };

  const cancel = (absence: Absence) => {
    Alert.alert('Annuler la demande', `${TYPE_LABELS[absence.type]} · ${period(absence)}`, [
      { text: 'Garder', style: 'cancel' },
      {
        text: 'Annuler la demande',
        style: 'destructive',
        onPress: () => void confirmCancel(absence),
      },
    ]);
  };

  const confirmPicked = (date: Date) => {
    const key = dateKey(date);
    if (picker === 'start') {
      setStartDate(key);
      if (key > endDate) setEndDate(key);
    } else if (picker === 'end') {
      setEndDate(key < startDate ? startDate : key);
    }
    setPicker(null);
  };

  const renderAbsence = (a: Absence) => {
    const status = STATUS[a.status];
    const tone = status.tone(c);
    return (
      <View key={a.id} style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.cardType}>{TYPE_LABELS[a.type]}</Text>
          <View style={[styles.statusPill, { backgroundColor: tone.bg }]}>
            <Text style={[styles.statusText, { color: tone.fg }]}>{status.label}</Text>
          </View>
        </View>
        <Text style={styles.cardPeriod}>{period(a)}</Text>
        {a.note ? <Text style={styles.cardNote}>« {a.note} »</Text> : null}
        {a.status === 'requested' ? (
          <Pressable onPress={() => cancel(a)} style={withPressedFeedback(styles.cancelButton)}>
            <Text style={styles.cancelText}>Annuler la demande</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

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
        <Text style={styles.screenTitle}>Mes congés</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={c.primary} colors={[c.primary]} />}
      >
        {!formOpen ? (
          <Pressable onPress={() => setFormOpen(true)} style={withPressedFeedback(styles.hero)} accessibilityRole="button">
            <View style={styles.heroIcon}>
              <BeachIcon size={22} color={c.onPrimary} />
            </View>
            <View style={styles.heroText}>
              <Text style={styles.heroTitle}>Demander un congé</Text>
              <Text style={styles.heroSubtitle}>Votre manager l'accepte ou la refuse</Text>
            </View>
            <Plus size={22} strokeWidth={2} color={c.onPrimary} />
          </Pressable>
        ) : (
          <View style={styles.form}>
            <Text style={styles.formTitle}>Nouvelle demande</Text>
            <View style={styles.chips}>
              {REQUESTABLE.map((r) => (
                <Pressable
                  key={r.type}
                  onPress={() => setType(r.type)}
                  style={[styles.chip, type === r.type && styles.chipActive]}
                >
                  <Text style={[styles.chipText, type === r.type && styles.chipTextActive]}>{r.label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.dates}>
              <Pressable onPress={() => setPicker('start')} style={withPressedFeedback(styles.dateField)}>
                <Text style={styles.dateLabel}>Du</Text>
                <Text style={styles.dateValue}>{longDate(startDate)}</Text>
              </Pressable>
              <Pressable onPress={() => setPicker('end')} style={withPressedFeedback(styles.dateField)}>
                <Text style={styles.dateLabel}>Au (inclus)</Text>
                <Text style={styles.dateValue}>{longDate(endDate)}</Text>
              </Pressable>
            </View>
            <TextInput
              style={styles.noteInput}
              placeholder="Note pour votre manager (optionnel)"
              placeholderTextColor={c.textTertiary}
              value={note}
              maxLength={500}
              onChangeText={setNote}
            />
            <Text style={styles.hint}>
              Malade ? Prévenez directement votre manager : c'est lui qui encode une maladie.
            </Text>
            <View style={styles.formActions}>
              <Pressable onPress={() => setFormOpen(false)} style={withPressedFeedback(styles.secondaryButton)}>
                <Text style={styles.secondaryText}>Annuler</Text>
              </Pressable>
              <Pressable
                onPress={() => void submit()}
                disabled={isSending}
                style={withPressedFeedback([styles.primaryButton, isSending && styles.disabled])}
              >
                <Text style={styles.primaryText}>{isSending ? 'Envoi…' : 'Envoyer la demande'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {loadError('loadAbsences', absencesQuery) ?? (absencesQuery.isPending ? (
          <ActivityIndicator style={styles.loader} color={c.primary} />
        ) : (
          <>
            <Text style={styles.sectionTitle}>En cours et à venir</Text>
            {upcoming.length === 0 ? (
              <Text style={styles.empty}>Aucun congé ni absence à venir.</Text>
            ) : (
              upcoming.map(renderAbsence)
            )}
            {past.length > 0 ? (
              <>
                <Text style={styles.sectionTitle}>Passées</Text>
                {past.map(renderAbsence)}
              </>
            ) : null}
          </>
        ))}
      </ScrollView>

      <DateTimePickerModal
        isVisible={picker !== null}
        mode="date"
        isDarkModeEnabled={scheme === 'dark'}
        locale="fr-FR"
        minimumDate={fromKey(picker === 'end' ? startDate : today)}
        date={fromKey(picker === 'end' ? endDate : startDate)}
        onConfirm={confirmPicked}
        onCancel={() => setPicker(null)}
      />
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, fonts, opacity, badge }: Theme) =>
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
    content: { paddingBottom: spacing.xxxl, paddingTop: spacing.lg, gap: spacing.md },
    hero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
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
    form: {
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      gap: spacing.md,
    },
    formTitle: { ...typography.heading, color: c.text },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      minHeight: sizes.touchMin,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.background,
    },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { ...typography.small, fontFamily: fonts.semibold, color: c.text },
    chipTextActive: { color: c.onPrimary },
    dates: { flexDirection: 'row', gap: spacing.md },
    dateField: {
      flex: 1,
      minHeight: sizes.input,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radius.md,
      backgroundColor: c.background,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    dateLabel: { ...typography.caption, fontFamily: fonts.medium, color: c.textSecondary },
    dateValue: { ...typography.small, fontFamily: fonts.semibold, color: c.text, marginTop: spacing.xs },
    noteInput: {
      minHeight: sizes.input,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radius.md,
      backgroundColor: c.background,
      paddingHorizontal: spacing.md,
      ...typography.body,
      color: c.text,
    },
    hint: { ...typography.caption, fontFamily: fonts.medium, color: c.textSecondary },
    formActions: { flexDirection: 'row', gap: spacing.md },
    secondaryButton: {
      flex: 1,
      minHeight: sizes.button,
      justifyContent: 'center',
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
    },
    secondaryText: { ...typography.bodyStrong, color: c.text },
    primaryButton: {
      flex: 2,
      minHeight: sizes.button,
      justifyContent: 'center',
      borderRadius: radius.md,
      backgroundColor: c.primary,
      alignItems: 'center',
    },
    primaryText: { ...typography.bodyStrong, color: c.onPrimary },
    disabled: { opacity: opacity.disabled },
    loader: { marginTop: spacing.xxl },
    sectionTitle: { ...typography.bodyStrong, fontFamily: fonts.bold, color: c.text, marginTop: spacing.lg },
    empty: { ...typography.small, color: c.textSecondary },
    card: {
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: spacing.lg,
      gap: spacing.xs,
    },
    cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    cardType: { ...typography.bodyStrong, fontFamily: fonts.bold, color: c.text },
    statusPill: { borderRadius: radius.full, ...badge },
    statusText: { ...typography.caption },
    cardPeriod: { ...typography.small, color: c.textSecondary },
    cardNote: { ...typography.small, color: c.textSecondary, fontStyle: 'italic' },
    cancelButton: { alignSelf: 'flex-start', minHeight: sizes.touchMin, justifyContent: 'center', marginTop: spacing.xs },
    cancelText: { ...typography.small, fontFamily: fonts.semibold, color: c.danger.fg },
  });
