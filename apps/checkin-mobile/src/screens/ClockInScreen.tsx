import React, { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ChevronDown, ChevronUp, CircleCheck, CirclePause, MapPin, WifiOff } from 'lucide-react-native';
import * as Location from 'expo-location';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { BrandLogo } from '../components/BrandLogo';
import type { TimeEntry, TimeEntryType } from '@horaires/shared-types';
import { apiClient, useAuth } from '../services/AuthService';
import { ConfirmationBanner, type Banner } from '../components/ConfirmationBanner';
import { failure } from '../lib/errors';
import type { ErrorContext } from '@horaires/api-client';
import { PersonalQrCode } from '../components/PersonalQrCode';
import { PinFallbackNotice } from '../components/PinFallbackNotice';
import { withPressedFeedback } from '../lib/pressedStyle';
import { NotificationBell } from '../components/NotificationBell';
import { ProfileButton } from '../components/ProfileButton';
import { useClockInSettings } from '../services/ClockInSettings';

const ACTIONS: { type: TimeEntryType; label: string }[] = [
  { type: 'clock_in', label: 'Arrivée' },
  { type: 'break_start', label: 'Début pause' },
  { type: 'break_end', label: 'Fin pause' },
  { type: 'clock_out', label: 'Départ' },
];

const TYPE_LABELS: Record<TimeEntryType, string> = {
  clock_in: 'Arrivée',
  clock_out: 'Départ',
  break_start: 'Début de pause',
  break_end: 'Fin de pause',
};

function initials(firstName?: string, lastName?: string) {
  return `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase();
}

export function ClockInScreen() {
  const { user } = useAuth();
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  // Deux méthodes indépendantes (décisions #9 et #35) : une méthode coupée
  // n'apparaît pas du tout, plutôt que d'échouer en 403 au moment de pointer.
  // GPS seul : le formulaire GPS est affiché d'emblée, sans QR.
  const clockInSettings = useClockInSettings();
  const qrEnabled = clockInSettings?.mobileClockInEnabled ?? true;
  const gpsEnabled = clockInSettings?.gpsClockInEnabled ?? false;
  const [lastEntry, setLastEntry] = useState<TimeEntry | null>(null);
  const [selectedType, setSelectedType] = useState<TimeEntryType | null>(null);
  const [showOtherMethods, setShowOtherMethods] = useState(false);
  const gpsOpen = gpsEnabled && (!qrEnabled || showOtherMethods);
  const [showPinFallback, setShowPinFallback] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);

  const loadData = useCallback(async () => {
    try {
      // userId explicite : sans lui, un manager recevrait les pointages de
      // toute l'entreprise et afficherait celui d'un collègue.
      if (!user?.id) return;
      const entries = await apiClient.getMyTimeEntries({ userId: user.id });
      setLastEntry(entries[0] ?? null);
    } catch {
      // Silencieux — l'écran reste utilisable, juste sans statut affiché.
    }
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  const submit = async () => {
    if (!selectedType) return;
    setIsSubmitting(true);
    setBanner(null);
    // Ce qui échoue change le conseil donné : la position, ou le pointage.
    let step: ErrorContext = 'locationUnavailable';
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        step = 'locationDenied';
        throw new Error('permission de position refusée');
      }
      const position = await Location.getCurrentPositionAsync({});
      step = 'clockIn';
      // Pas de choix de site : le backend le déduit (dernier pointage, shift
      // en cours, site de rattachement, puis site le plus proche).
      const entry: TimeEntry = await apiClient.clockInWithGps(
        selectedType,
        position.coords.latitude,
        position.coords.longitude,
      );
      setBanner({ kind: 'success', message: `${TYPE_LABELS[entry.type]} enregistrée` });
      setLastEntry(entry);
      setSelectedType(null);
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, step) });
    } finally {
      setIsSubmitting(false);
    }
  };

  const onDuty = lastEntry?.type === 'clock_in';
  const statusTime = lastEntry
    ? new Date(lastEntry.timestamp).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.headerRow}>
        <BrandLogo width={112} />
        <View style={styles.headerActions}>
          <NotificationBell />
          <ProfileButton>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(user?.firstName, user?.lastName)}</Text>
            </View>
          </ProfileButton>
        </View>
      </View>

      <Text style={styles.greeting}>Bonjour, {user?.firstName ?? ''}</Text>

      {statusTime ? (
        <View style={[styles.statusPill, onDuty ? styles.statusPillOn : styles.statusPillOff]}>
          {onDuty ? (
            <CircleCheck size={14} strokeWidth={2} color={c.success.fg} />
          ) : (
            <CirclePause size={14} strokeWidth={2} color={c.neutral.fg} />
          )}
          <Text style={[styles.statusText, { color: onDuty ? c.success.fg : c.neutral.fg }]}>
            {onDuty ? `En service depuis ${statusTime}` : `Hors service depuis ${statusTime}`}
          </Text>
        </View>
      ) : null}

      {qrEnabled ? (
        <>
          <View style={styles.hero}>
            <PersonalQrCode />
          </View>
          <Text style={styles.caption}>Présentez ce code à la tablette du site</Text>
        </>
      ) : (
        // GPS seul : un visuel à la place du QR, pour que l'écran garde un
        // point d'ancrage clair sur ce qu'on y fait.
        <View style={styles.hero}>
          <View style={styles.gpsHaloOuter}>
            <View style={styles.gpsHaloInner}>
              <MapPin size={44} strokeWidth={2} color={c.onPrimary} />
            </View>
          </View>
          <Text style={styles.gpsOnlyTitle}>Pointer par GPS</Text>
          <Text style={styles.gpsOnlyCaption}>Choisissez l'action, votre position confirme le pointage</Text>
        </View>
      )}

      {showPinFallback ? (
        <View style={styles.pinNoticeWrap}>
          <PinFallbackNotice onClose={() => setShowPinFallback(false)} />
        </View>
      ) : (
        <Pressable onPress={() => setShowPinFallback(true)} style={withPressedFeedback(styles.fallbackLink)} accessibilityRole="button">
          <WifiOff size={16} strokeWidth={2} color={c.primary} />
          <Text style={styles.fallbackLinkText}>Pas de réseau ? Voir les alternatives</Text>
        </Pressable>
      )}

      {banner ? <ConfirmationBanner banner={banner.kind === 'error' && banner.canRetry ? { ...banner, retry: submit } : banner} onHide={() => setBanner(null)} /> : null}

      {gpsEnabled && qrEnabled ? (
        <Pressable onPress={() => setShowOtherMethods((v) => !v)} style={styles.otherMethodsToggle} accessibilityRole="button">
          <Text style={styles.otherMethodsText}>Autres méthodes de pointage</Text>
          {showOtherMethods ? (
            <ChevronUp size={16} strokeWidth={2} color={c.textSecondary} />
          ) : (
            <ChevronDown size={16} strokeWidth={2} color={c.textSecondary} />
          )}
        </Pressable>
      ) : null}

      {gpsOpen ? (
        <View style={styles.otherMethodsPanel}>
          {lastEntry ? (
            <Text style={styles.status}>
              Dernier pointage : {TYPE_LABELS[lastEntry.type]} à {statusTime}
            </Text>
          ) : null}


          <View style={styles.actions}>
            {ACTIONS.map((action) => (
              <Pressable
                key={action.type}
                style={withPressedFeedback(
                  styles.actionButton,
                  selectedType === action.type && styles.actionButtonSelected,
                )}
                onPress={() => setSelectedType(action.type)}
              >
                <Text style={[styles.actionText, selectedType === action.type && styles.actionTextSelected]}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>

          {selectedType ? (
            <Pressable
              style={withPressedFeedback(styles.gpsButton, isSubmitting && styles.gpsButtonDisabled)}
              disabled={isSubmitting}
              onPress={() => submit()}
            >
              {isSubmitting ? (
                <ActivityIndicator color={c.onPrimary} />
              ) : (
                <Text style={styles.gpsButtonText}>Confirmer via GPS</Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.navSpacer} />
    </ScrollView>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts, sizes, opacity, badge }: Theme) =>
  StyleSheet.create({
  gpsHaloOuter: {
    width: 148,
    height: 148,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsHaloInner: {
    width: 96,
    height: 96,
    borderRadius: radius.full,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsOnlyTitle: { ...typography.heading,  color: c.text, marginTop: spacing.xl},
  gpsOnlyCaption: { textAlign: 'center', ...typography.small,  color: c.textSecondary, marginTop: spacing.sm, paddingHorizontal: spacing.md},
  container: { flex: 1, backgroundColor: c.background },
  content: { paddingTop: spacing.xxl, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },

  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  avatar: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.small, fontFamily: fonts.bold,  color: c.primary },

  greeting: { ...typography.title,  color: c.text, marginTop: spacing.xl },

  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    marginTop: spacing.md,
    ...badge,
    borderRadius: radius.full,
  },
  statusPillOn: { backgroundColor: c.success.bg },
  statusPillOff: { backgroundColor: c.neutral.bg },
  statusText: { ...typography.caption, fontVariant: ['tabular-nums'] },

  hero: { alignItems: 'center', marginTop: spacing.xxxl},
  caption: { textAlign: 'center', ...typography.small,  color: c.textSecondary, marginTop: spacing.xl},

  pinNoticeWrap: { marginTop: spacing.lg},
  fallbackLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    minHeight: sizes.touchMin,
  },
  fallbackLinkText: { ...typography.small, fontFamily: fonts.semibold,  color: c.primary },

  otherMethodsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.xl,
    minHeight: sizes.touchMin,
  },
  otherMethodsText: { ...typography.small, fontFamily: fonts.semibold,  color: c.textSecondary },
  otherMethodsPanel: {
    marginTop: spacing.sm,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  status: { ...typography.small,  color: c.textSecondary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  actionButton: {
    flexBasis: '47%',
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    height: sizes.button,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.background,
  },
  actionButtonSelected: { backgroundColor: c.primary, borderColor: c.primary },
  actionText: { ...typography.bodyStrong, color: c.text },
  actionTextSelected: { color: c.onPrimary },
  gpsButton: {
    backgroundColor: c.primary,
    borderRadius: radius.md,
    height: sizes.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsButtonDisabled: { opacity: opacity.disabled },
  gpsButtonText: { color: c.onPrimary, ...typography.bodyStrong },

  navSpacer: { height: 90 },
});
