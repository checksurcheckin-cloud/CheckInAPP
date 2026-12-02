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
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { colors } from '@horaires/ui-tokens';
import type { Absence, AbsenceStatus, AbsenceType } from '@horaires/shared-types';
import { ApiError } from '@horaires/api-client';
import { apiClient, useAuth } from '../services/AuthService';
import { queryKeys, useManualRefresh, useMyAbsences, useRefreshOnFocus } from '../lib/queries';
import { useQueryClient } from '@tanstack/react-query';
import { withPressedFeedback } from '../lib/pressedStyle';
import { fonts } from '../theme';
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

const STATUS: Record<AbsenceStatus, { label: string; color: string; tint: string }> = {
  requested: { label: 'En attente', color: '#B45309', tint: '#FEF3C7' },
  approved: { label: 'Acceptée', color: colors.success, tint: colors.successTint },
  rejected: { label: 'Refusée', color: colors.danger, tint: '#FEE2E2' },
  cancelled: { label: 'Annulée', color: colors.textSecondary, tint: colors.background },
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
      Alert.alert('Demande impossible', err instanceof ApiError ? err.message : "La demande n'a pas pu être envoyée.");
    } finally {
      setIsSending(false);
    }
  };

  const cancel = (absence: Absence) => {
    Alert.alert('Annuler la demande', `${TYPE_LABELS[absence.type]} · ${period(absence)}`, [
      { text: 'Garder', style: 'cancel' },
      {
        text: 'Annuler la demande',
        style: 'destructive',
        onPress: async () => {
          try {
            await apiClient.cancelAbsence(absence.id);
            await queryClient.invalidateQueries({ queryKey: queryKeys.myAbsences });
          } catch (err) {
            Alert.alert('Impossible', err instanceof ApiError ? err.message : "La demande n'a pas pu être annulée.");
          }
        },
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
    return (
      <View key={a.id} style={styles.card}>
        <View style={styles.cardTop}>
          <Text style={styles.cardType}>{TYPE_LABELS[a.type]}</Text>
          <View style={[styles.statusPill, { backgroundColor: status.tint }]}>
            <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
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
          <Ionicons name="chevron-back" size={20} color={colors.textPrimary} />
        </Pressable>
        <Text style={styles.screenTitle}>Mes congés</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} />}
      >
        {!formOpen ? (
          <Pressable onPress={() => setFormOpen(true)} style={withPressedFeedback(styles.hero)}>
            <View style={styles.heroIcon}>
              <BeachIcon size={22} color={colors.surface} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroTitle}>Demander un congé</Text>
              <Text style={styles.heroSubtitle}>Votre manager l'accepte ou la refuse</Text>
            </View>
            <Ionicons name="add" size={22} color={colors.surface} />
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
              placeholderTextColor={colors.textSecondary}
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
                style={withPressedFeedback(styles.primaryButton)}
              >
                <Text style={styles.primaryText}>{isSending ? 'Envoi…' : 'Envoyer la demande'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {absencesQuery.isPending ? (
          <ActivityIndicator style={{ marginTop: 32 }} color={colors.primary} />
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
        )}
      </ScrollView>

      <DateTimePickerModal
        isVisible={picker !== null}
        mode="date"
        locale="fr-FR"
        minimumDate={fromKey(picker === 'end' ? startDate : today)}
        date={fromKey(picker === 'end' ? endDate : startDate)}
        onConfirm={confirmPicked}
        onCancel={() => setPicker(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, paddingTop: 28, paddingHorizontal: 20 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  screenTitle: { flex: 1, fontFamily: fonts.display, fontSize: 24, color: colors.textPrimary, letterSpacing: -0.2 },
  content: { paddingBottom: 48, paddingTop: 18, gap: 10 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.primary,
  },
  heroIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { fontFamily: fonts.display, fontSize: 17, color: colors.surface },
  heroSubtitle: { fontSize: 12.5, color: 'rgba(255,255,255,0.85)', marginTop: 2 },
  form: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
  },
  formTitle: { fontFamily: fonts.display, fontSize: 17, color: colors.textPrimary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary },
  chipText: { fontFamily: fonts.bodySemiBold, fontSize: 13, color: colors.textPrimary },
  chipTextActive: { color: colors.surface },
  dates: { flexDirection: 'row', gap: 10 },
  dateField: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
  },
  dateLabel: { fontSize: 12, color: colors.textSecondary },
  dateValue: { fontFamily: fonts.bodySemiBold, fontSize: 14, color: colors.textPrimary, marginTop: 2 },
  noteInput: {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    fontSize: 14,
    color: colors.textPrimary,
  },
  hint: { fontSize: 12, color: colors.textSecondary },
  formActions: { flexDirection: 'row', gap: 10 },
  secondaryButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
  },
  secondaryText: { fontFamily: fonts.bodySemiBold, color: colors.textPrimary },
  primaryButton: { flex: 2, paddingVertical: 12, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center' },
  primaryText: { fontFamily: fonts.bodySemiBold, color: colors.surface },
  sectionTitle: { fontFamily: fonts.displaySemiBold, fontSize: 15, color: colors.textPrimary, marginTop: 14 },
  empty: { fontSize: 13.5, color: colors.textSecondary },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 4,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardType: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.textPrimary },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { fontFamily: fonts.bodyBold, fontSize: 12 },
  cardPeriod: { fontSize: 13.5, color: colors.textSecondary },
  cardNote: { fontSize: 13, color: colors.textSecondary, fontStyle: 'italic' },
  cancelButton: { alignSelf: 'flex-start', marginTop: 6 },
  cancelText: { fontFamily: fonts.bodySemiBold, fontSize: 13, color: colors.danger },
});
