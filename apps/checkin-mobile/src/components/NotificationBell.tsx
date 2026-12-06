import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bell, BellDot } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { useNotifications } from '../services/Notifications';
import { withPressedFeedback } from '../lib/pressedStyle';

// Cloche des en-têtes d'écran, à côté de l'avatar — même gabarit (cercle de
// 44, zone tactile minimale de la charte) pour que les deux s'alignent. La pastille compte les non-lues.
export function NotificationBell() {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation<any>();
  const { unreadCount } = useNotifications();
  const label = unreadCount > 0 ? `Notifications, ${unreadCount} non lues` : 'Notifications';

  return (
    <Pressable
      onPress={() => navigation.navigate('Notifications')}
      style={withPressedFeedback(styles.bell)}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
    >
      {unreadCount > 0 ? <BellDot size={20} strokeWidth={2} color={c.primary} /> : <Bell size={20} strokeWidth={2} color={c.primary} />}
      {unreadCount > 0 ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts }: Theme) =>
  StyleSheet.create({
  bell: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: c.border,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.full,
    backgroundColor: c.danger.fg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: c.background,
  },
  badgeText: { ...typography.caption, fontFamily: fonts.bold,  color: c.onPrimary },
});
