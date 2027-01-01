import React, { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Alert, ScrollView, RefreshControl } from 'react-native';
import { Eye, EyeOff, LogOut } from 'lucide-react-native';
import { useFocusEffect } from '@react-navigation/native';
import { failure } from '../lib/errors';
import { apiClient, useAuth } from '../services/AuthService';
import { TimeEntryHistory } from '../components/TimeEntryHistory';
import { queryKeys, useManualRefresh, useRefreshOnFocus } from '../lib/queries';
import { useTheme, useThemedStyles, type Theme } from '../theme';

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrateur',
  manager: 'Manager',
  employee: 'Employé',
};

const REFRESHED_KEYS = [queryKeys.myTimeEntries];

function initials(firstName?: string, lastName?: string) {
  return `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase();
}

export function ProfileScreen() {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { user, logout } = useAuth();
  // PIN tablette (checkin-pos) — masqué par défaut, l'employé l'affiche au
  // besoin. undefined = pas encore chargé, null = aucun PIN attribué.
  const [pin, setPin] = useState<string | null | undefined>(undefined);
  const [pinError, setPinError] = useState<string | null>(null);
  const [isPinVisible, setIsPinVisible] = useState(false);
  useRefreshOnFocus(REFRESHED_KEYS);
  const refreshNow = useManualRefresh(REFRESHED_KEYS);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const refresh = async () => {
    setIsRefreshing(true);
    await refreshNow().catch(() => {});
    setIsRefreshing(false);
  };

  useFocusEffect(
    useCallback(() => {
      setIsPinVisible(false);
      setPinError(null);
      apiClient
        .getMyPin()
        .then(({ pin: value }) => setPin(value))
        .catch((err) => setPinError(failure(err, 'loadPin').title));
    }, []),
  );

  const confirmLogout = () => {
    Alert.alert('Se déconnecter', 'Voulez-vous vraiment vous déconnecter ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Se déconnecter', style: 'destructive', onPress: () => void logout() },
    ]);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={c.primary} colors={[c.primary]} />}
    >
      <Text style={styles.title}>Profil</Text>

      <View style={styles.card}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(user?.firstName, user?.lastName)}</Text>
        </View>
        <Text style={styles.name}>
          {user?.firstName} {user?.lastName}
        </Text>
        <Text style={styles.email}>{user?.email}</Text>
        {user?.role ? (
          <View style={styles.roleBadge}>
            <Text style={styles.roleBadgeText}>{ROLE_LABELS[user.role] ?? user.role}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.pinCard}>
        <View style={styles.pinText}>
          <Text style={styles.pinLabel}>Code PIN tablette</Text>
          <Text style={styles.pinHelper}>Pour pointer sur la tablette sans votre téléphone.</Text>
        </View>
        {pin === undefined ? (
          pinError ? <Text style={styles.pinMissing}>{pinError}</Text> : null
        ) : pin === null ? (
          <Text style={styles.pinMissing}>Demandez-le à votre manager</Text>
        ) : (
          <Pressable
            style={styles.pinReveal}
            onPress={() => setIsPinVisible((visible) => !visible)}
            accessibilityRole="button"
            accessibilityLabel={isPinVisible ? 'Masquer le PIN' : 'Afficher le PIN'}
          >
            <Text style={styles.pinValue}>{isPinVisible ? pin : '••••'}</Text>
            {isPinVisible ? <EyeOff size={20} strokeWidth={2} color={c.textSecondary} /> : <Eye size={20} strokeWidth={2} color={c.textSecondary} />}
          </Pressable>
        )}
      </View>

      <TimeEntryHistory userId={user?.id} />

      <Pressable style={({ pressed }) => [styles.logoutBtn, pressed && styles.pressed]} onPress={confirmLogout} accessibilityRole="button">
        <LogOut size={20} strokeWidth={2} color={c.danger.fg} />
        <Text style={styles.logoutBtnText}>Se déconnecter</Text>
      </Pressable>

      <View style={styles.navSpacer} />
    </ScrollView>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts, sizes, opacity }: Theme) =>
  StyleSheet.create({
  container: { flex: 1, backgroundColor: c.background },
  content: { paddingTop: spacing.xxl, paddingHorizontal: spacing.lg },
  title: { ...typography.title,  color: c.text },

  card: {
    marginTop: spacing.xl,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    paddingVertical: spacing.xxl,
    alignItems: 'center',
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.title,  color: c.primary },
  name: { ...typography.heading,  color: c.text, marginTop: spacing.lg},
  email: { ...typography.small,  color: c.textSecondary, marginTop: spacing.xs},
  roleBadge: {
    marginTop: spacing.lg,
    backgroundColor: c.primarySoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
  },
  roleBadgeText: { ...typography.caption, fontFamily: fonts.bold,  color: c.primary },

  pinCard: {
    marginTop: spacing.lg,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  pinText: { flex: 1 },
  pinLabel: { ...typography.bodyStrong, fontFamily: fonts.bold,  color: c.text },
  pinHelper: { ...typography.small, color: c.textSecondary, marginTop: spacing.xs },
  pinMissing: { ...typography.small, color: c.textSecondary, maxWidth: 140, textAlign: 'right' },
  pinReveal: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: sizes.touchMin, paddingHorizontal: spacing.xs },
  pinValue: { ...typography.title, color: c.text, letterSpacing: spacing.xs, fontVariant: ['tabular-nums'] },

  logoutBtn: {
    marginTop: spacing.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: sizes.button,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
  },
  // Bouton destructif : texte rouge, pas de fond plein (BRAND.md).
  logoutBtnText: { ...typography.bodyStrong, color: c.danger.fg },
  pressed: { opacity: opacity.pressed },

  navSpacer: { height: 90 },
});
