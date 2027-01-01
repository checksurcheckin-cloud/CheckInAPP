import React, { useEffect, useRef } from 'react';
import { Animated, View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { colors, spacing, typography, radius, nativeShadow, fonts } from '@horaires/ui-tokens';
import type { UserMessage } from '@horaires/api-client';

type Props =
  | { kind: 'clock'; type: 'clock_in' | 'clock_out'; name: string; time: string; style?: StyleProp<ViewStyle> }
  | { kind: 'error'; error: UserMessage; style?: StyleProp<ViewStyle> }
  // Hors connexion (décision #53) : gardé sur la tablette, envoyé au retour
  // du réseau. Arrivée ou départ, et pour le PIN sa validité, ne seront connus
  // qu'à ce moment-là — l'écran ne promet rien de plus.
  | { kind: 'queued'; name: string | null; time: string; pinUnchecked: boolean; style?: StyleProp<ViewStyle> };

// Feedback plein écran après un scan/PIN — jamais un simple changement de
// texte brutal (cahier des charges) : léger zoom + fondu à l'arrivée. Pas de
// react-native-reanimated ici (a déjà cassé Expo Go ailleurs dans ce
// monorepo) — l'API Animated du cœur de React Native suffit pour ce geste.
export function ConfirmationOverlay(props: Props) {
  const scale = useRef(new Animated.Value(0.88)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, friction: 7, tension: 90 }),
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
    ]).start();
  }, [scale, opacity]);

  const isError = props.kind === 'error';
  const isQueued = props.kind === 'queued';

  return (
    <Animated.View
      style={[
        styles.container,
        isError ? styles.error : isQueued ? styles.queued : styles.success,
        { opacity, transform: [{ scale }] },
        props.style,
      ]}
    >
      <View style={styles.badge}>
        <Text style={[styles.badgeIcon, { color: isError ? colors.danger : isQueued ? colors.neutral : colors.success }]}>
          {isError ? '✕' : '✓'}
        </Text>
      </View>

      {props.kind === 'clock' ? (
        <>
          <Text style={styles.title}>{props.type === 'clock_in' ? 'Bienvenue' : 'Au revoir'}</Text>
          <Text style={styles.subtitle}>{props.name}</Text>
          <Text style={styles.time}>
            {props.type === 'clock_in' ? 'Arrivée enregistrée à ' : 'Départ enregistré à '}
            {props.time}
          </Text>
        </>
      ) : props.kind === 'queued' ? (
        <>
          <Text style={styles.title}>Pointage enregistré</Text>
          {props.name ? <Text style={styles.subtitle}>{props.name}</Text> : null}
          <Text style={styles.time}>
            À {props.time} · hors connexion, il sera envoyé dès le retour du réseau.
            {props.pinUnchecked ? ' Votre code PIN sera vérifié à ce moment-là.' : ''}
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.title}>{props.error.title}</Text>
          <Text style={styles.subtitle}>{props.error.message}</Text>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
    borderRadius: radius.lg,
  },
  success: { backgroundColor: colors.success },
  error: { backgroundColor: colors.danger },
  queued: { backgroundColor: colors.neutral },
  badge: {
    width: 88,
    height: 88,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.lg,
    ...nativeShadow.lg,
  },
  badgeIcon: { fontSize: 44, fontFamily: fonts.bold },
  title: {
    fontSize: typography.sizes['2xl'],
    fontFamily: fonts.bold,
    color: colors.onPrimary,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: typography.sizes.xl,
    fontFamily: fonts.semibold,
    color: colors.onPrimary,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  time: {
    fontFamily: fonts.medium, fontSize: typography.sizes.md,
    color: colors.onPrimary,
    opacity: 0.9,
    marginTop: spacing.md,
    textAlign: 'center',
  },
});
