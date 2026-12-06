import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { ArrowLeftRight, Calendar, Circle, CircleCheck, MapPin, QrCode, User, type LucideIcon } from 'lucide-react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { useClockInSettings } from '../services/ClockInSettings';

const TAB_ICONS: Record<string, LucideIcon> = {
  ClockIn: QrCode,
  Planning: Calendar,
  ShiftMarketplace: ArrowLeftRight,
  Availabilities: CircleCheck,
  Profile: User,
};

const TAB_LABELS: Record<string, string> = {
  ClockIn: 'Pointer',
  Planning: 'Planning',
  ShiftMarketplace: 'Shifts',
  Availabilities: 'Dispos',
  Profile: 'Profil',
};

const FAB_SIZE = 62;

// Barre de nav flottante, avec le bouton "Pointer" mis en avant au centre
// (élément le plus visible de l'app — voir CLAUDE.md / brief design). Gère
// un nombre variable d'onglets (staff: 4 · manager: +Présence +Échanges) :
// les items sont répartis dans deux groupes `flex: 1` de largeur TOUJOURS
// égale (quel que soit le nombre d'items de chaque côté), avec un espace
// fixe de la largeur du FAB entre les deux — c'est ce qui garantit que le
// FAB, positionné en absolu à 50%, tombe pile dans cet espace réservé et
// jamais sur un item voisin.
export function FloatingTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const fabIndex = state.routes.findIndex((r) => r.name === 'ClockIn');
  // GPS seul (QR coupé) : l'icône du bouton central suit la méthode dispo.
  const qrEnabled = useClockInSettings()?.mobileClockInEnabled ?? true;
  const sideRoutes = state.routes.filter((r) => r.name !== 'ClockIn');
  const mid = Math.ceil(sideRoutes.length / 2);
  const left = sideRoutes.slice(0, mid);
  const right = sideRoutes.slice(mid);

  const renderItem = (route: (typeof state.routes)[number]) => {
    const index = state.routes.findIndex((r) => r.key === route.key);
    const isFocused = state.index === index;
    const options = descriptors[route.key].options;

    const onPress = () => {
      const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
      if (!isFocused && !event.defaultPrevented) {
        navigation.navigate(route.name);
      }
    };

    const Icon = TAB_ICONS[route.name] ?? Circle;
    return (
      <Pressable key={route.key} onPress={onPress} style={styles.item} accessibilityRole="button" accessibilityState={isFocused ? { selected: true } : {}} accessibilityLabel={options.title ?? route.name}>
        <Icon size={22} strokeWidth={2} color={isFocused ? c.primary : c.textSecondary} />
        <Text style={[styles.label, isFocused && styles.labelActive]}>{TAB_LABELS[route.name] ?? route.name}</Text>
      </Pressable>
    );
  };

  const fabRoute = fabIndex >= 0 ? state.routes[fabIndex] : null;

  return (
    <View style={styles.bar}>
      <View style={styles.sideGroup}>{left.map(renderItem)}</View>
      {fabIndex >= 0 ? <View style={styles.gap} /> : null}
      <View style={styles.sideGroup}>{right.map(renderItem)}</View>

      {fabRoute ? (
        <Pressable
          onPress={() => {
            const event = navigation.emit({ type: 'tabPress', target: fabRoute.key, canPreventDefault: true });
            if (state.index !== fabIndex && !event.defaultPrevented) {
              navigation.navigate(fabRoute.name);
            }
          }}
          style={styles.fab}
          accessibilityRole="button"
          accessibilityLabel="Pointer"
        >
          {qrEnabled ? <QrCode size={26} strokeWidth={2} color={c.onPrimary} /> : <MapPin size={26} strokeWidth={2} color={c.onPrimary} />}
        </Pressable>
      ) : null}
      {/* Sans onglet Pointage (pointage mobile désactivé, décision #35) :
          ni bouton central ni espace réservé, les onglets se répartissent. */}
      {fabRoute ? <Text style={styles.fabLabel}>Pointer</Text> : null}
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, fonts, floatingShadow }: Theme) =>
  StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 22,
    height: 66,
    backgroundColor: c.background,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    // Barre flottante : une des deux ombres permises (BRAND.md § Ombres).
    ...floatingShadow,
  },
  sideGroup: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' },
  gap: { width: FAB_SIZE },
  item: { alignItems: 'center', gap: spacing.xs, width: 58 },
  label: { ...typography.caption,  color: c.textSecondary },
  labelActive: { color: c.primary },
  fab: {
    position: 'absolute',
    left: '50%',
    top: -22,
    marginLeft: -(FAB_SIZE / 2),
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...floatingShadow,
  },
  fabLabel: {
    position: 'absolute',
    top: 44,
    left: '50%',
    marginLeft: -29,
    width: 58,
    textAlign: 'center',
    ...typography.caption, fontFamily: fonts.bold, 
    color: c.primary },
});
