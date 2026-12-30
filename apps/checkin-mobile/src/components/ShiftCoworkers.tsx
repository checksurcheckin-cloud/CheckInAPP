import React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Shift, ShiftCoworker } from '@horaires/shared-types';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { withPressedFeedback } from '../lib/pressedStyle';

const MAX_AVATARS = 3;

const initials = (p: ShiftCoworker) => `${p.firstName[0] ?? ''}${p.lastName[0] ?? ''}`.toUpperCase();
const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
const timeRange = (s: { startsAt: string; endsAt: string }) => `${time(s.startsAt)} – ${time(s.endsAt)}`;

// Un collègue avec deux shifts sur le mien (coupure) ne compte qu'une fois.
function uniquePeople(coworkers: ShiftCoworker[]) {
  return [...new Map(coworkers.map((p) => [p.userId, p])).values()];
}

// « Avec vous » sur la carte d'un shift : initiales des collègues présents en
// même temps. Rien s'il n'y a personne.
export function CoworkerAvatars({ coworkers }: { coworkers: ShiftCoworker[] }) {
  const styles = useThemedStyles(makeStyles);
  const people = uniquePeople(coworkers);
  if (people.length === 0) return null;
  const hidden = people.length - MAX_AVATARS;
  return (
    <View style={styles.stackRow}>
      <Text style={styles.stackLabel}>Avec vous</Text>
      <View style={styles.stack}>
        {people.slice(0, MAX_AVATARS).map((p) => (
          <View key={p.userId} style={styles.miniAvatar}>
            <Text style={styles.miniAvatarText}>{initials(p)}</Text>
          </View>
        ))}
      </View>
      {hidden > 0 ? <Text style={styles.stackLabel}>+{hidden}</Text> : null}
    </View>
  );
}

type SheetProps = {
  shift: Shift | null;
  siteName: string;
  // undefined : pas encore reçus (chargement, ou échec si `isError`).
  coworkers: ShiftCoworker[] | undefined;
  isError: boolean;
  onRetry: () => void;
  onClose: () => void;
};

// Détail d'un shift, ouvert en touchant sa carte : la liste des collègues.
export function ShiftCoworkersSheet({ shift, siteName, coworkers, isError, onRetry, onClose }: SheetProps) {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const count = coworkers ? uniquePeople(coworkers).length : 0;
  return (
    <Modal visible={shift !== null} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Fermer" />
        <View style={styles.sheet}>
          {shift ? (
            <View>
              <Text style={styles.day}>
                {new Date(shift.startsAt).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' })}
              </Text>
              <Text style={styles.time}>{timeRange(shift)}</Text>
              <Text style={styles.secondary}>
                {siteName}
                {shift.roleNeeded ? ` · ${shift.roleNeeded}` : ''}
              </Text>
            </View>
          ) : null}

          <Text style={styles.heading}>Avec vous{count > 0 ? ` (${count})` : ''}</Text>
          {coworkers ? (
            coworkers.length === 0 ? (
              <Text style={styles.secondary}>Aucun collègue prévu en même temps que vous.</Text>
            ) : (
              <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
                {coworkers.map((p) => (
                  <View key={`${p.userId}-${p.startsAt}`} style={styles.person}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{initials(p)}</Text>
                    </View>
                    <View style={styles.personText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {p.firstName} {p.lastName}
                      </Text>
                      {p.roleNeeded ? (
                        <Text style={styles.secondary} numberOfLines={1}>
                          {p.roleNeeded}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.hours}>{timeRange(p)}</Text>
                  </View>
                ))}
              </ScrollView>
            )
          ) : isError ? (
            <View>
              <Text style={styles.secondary}>Impossible de charger vos collègues. Vérifiez votre connexion.</Text>
              <Pressable style={withPressedFeedback(styles.linkButton)} onPress={onRetry} accessibilityRole="button">
                <Text style={styles.linkText}>Réessayer</Text>
              </Pressable>
            </View>
          ) : (
            <ActivityIndicator color={c.primary} />
          )}

          <Pressable style={withPressedFeedback(styles.closeButton)} onPress={onClose} accessibilityRole="button">
            <Text style={styles.closeText}>Fermer</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, fonts, floatingShadow }: Theme) =>
  StyleSheet.create({
    stackRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    stackLabel: { ...typography.caption, color: c.textSecondary },
    stack: { flexDirection: 'row', gap: spacing.xs },
    miniAvatar: {
      width: spacing.xxl,
      height: spacing.xxl,
      borderRadius: radius.full,
      backgroundColor: c.background,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    miniAvatarText: { ...typography.caption, fontFamily: fonts.bold, color: c.text },

    overlay: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: c.overlay },
    sheet: {
      maxHeight: '80%',
      backgroundColor: c.background,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      padding: spacing.xl,
      paddingBottom: spacing.xxl,
      gap: spacing.lg,
      ...floatingShadow,
    },
    day: { ...typography.small, color: c.textSecondary, textTransform: 'capitalize' },
    time: { ...typography.title, color: c.text, fontVariant: ['tabular-nums'] },
    secondary: { ...typography.small, color: c.textSecondary },
    heading: { ...typography.heading, color: c.text },
    list: { flexGrow: 0, flexShrink: 1 },
    listContent: { gap: spacing.md },
    person: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    avatar: {
      width: sizes.touchMin,
      height: sizes.touchMin,
      borderRadius: radius.full,
      backgroundColor: c.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: { ...typography.small, fontFamily: fonts.bold, color: c.primary },
    personText: { flex: 1 },
    name: { ...typography.bodyStrong, color: c.text },
    hours: { ...typography.small, color: c.text, fontVariant: ['tabular-nums'] },
    linkButton: { minHeight: sizes.touchMin, justifyContent: 'center', alignSelf: 'flex-start' },
    linkText: { ...typography.small, fontFamily: fonts.bold, color: c.primary },
    closeButton: {
      minHeight: sizes.button,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: { ...typography.bodyStrong, color: c.text },
  });
