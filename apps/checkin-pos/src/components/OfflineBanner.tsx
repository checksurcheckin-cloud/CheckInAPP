import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, spacing, radius, typography, fonts } from '@horaires/ui-tokens';
import { useDeviceAuth } from '../services/DeviceAuthService';
import { useOfflineQueue } from '../services/OfflineQueue';

// Bandeau hors connexion (décision #53) : rassure l'employé (on peut pointer
// quand même) et dit au manager qui passe que des pointages attendent.
export function OfflineBanner() {
  const { isOffline } = useDeviceAuth();
  const { pending } = useOfflineQueue();
  if (!isOffline && pending === 0) return null;

  const waiting =
    pending === 0 ? null : pending === 1 ? '1 pointage en attente d’envoi' : `${pending} pointages en attente d’envoi`;

  return (
    <View style={styles.banner}>
      <View style={styles.dot} />
      <View style={styles.texts}>
        <Text style={styles.title}>{isOffline ? 'Hors connexion' : 'Envoi des pointages en cours'}</Text>
        <Text style={styles.body}>
          {isOffline ? 'Vous pouvez pointer : la tablette garde les pointages et les enverra au retour du réseau.' : null}
          {isOffline && waiting ? ' ' : null}
          {waiting}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.warningTint,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  dot: { width: 10, height: 10, borderRadius: radius.full, backgroundColor: colors.warning, marginTop: 5 },
  texts: { flex: 1, gap: 2 },
  title: { color: colors.warning, fontFamily: fonts.bold, fontSize: typography.sizes.md },
  body: { color: colors.textPrimary, fontFamily: fonts.medium, fontSize: typography.sizes.sm, lineHeight: 20 },
});
