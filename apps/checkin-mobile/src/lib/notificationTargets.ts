import type { NotificationType } from '@horaires/shared-types';

// Onglet où mène une notification (liste de la cloche ou push touché) : son
// planning pour un shift qui lui est attribué, le marché pour un shift à
// prendre.
// null = rien à ouvrir dans l'app (tablette hors ligne : on agit sur place
// ou dans web-manager).
export const NOTIFICATION_TARGET_TAB: Record<NotificationType, string | null> = {
  shift_assigned: 'Planning',
  application_accepted: 'Planning',
  shift_available: 'ShiftMarketplace',
  // Écran « Mes congés » (pile, hors des onglets).
  absence_approved: 'Absences',
  absence_rejected: 'Absences',
  // Pointage hors connexion refusé (décision #53) : son historique de
  // pointages est dans le profil.
  offline_clock_rejected: 'Profile',
  // Aux managers du magasin (décision #54).
  device_offline: null,
  device_online: null,
};

// Ouvre la cible d'une notification : un onglet de Main, ou l'écran
// « Mes congés » pour une décision sur une absence.
export function openNotificationTarget(
  navigate: (name: string, params?: object) => void,
  type: NotificationType,
  shiftId: string | null | undefined,
) {
  const target = NOTIFICATION_TARGET_TAB[type];
  if (!target) return;
  if (target === 'Absences') {
    navigate('Absences');
    return;
  }
  navigate('Main', notificationRoute(type, shiftId));
}

// Paramètres de navigation.navigate('Main', …) pour ouvrir une notification.
// Vers le planning, `focusShiftId` le fait s'ouvrir sur ce shift :
// `focusMode: 'week'` amène l'en-tête de sa semaine en haut (nouveaux shifts,
// regroupés par semaine — le premier shift de la semaine), `'shift'` la
// carte du shift elle-même (candidature acceptée : un shift précis).
// `focusNonce` distingue deux ouvertures successives du même shift.
export function notificationRoute(type: NotificationType, shiftId: string | null | undefined) {
  const screen = NOTIFICATION_TARGET_TAB[type];
  if (screen !== 'Planning' || !shiftId) return { screen };
  const focusMode = type === 'application_accepted' ? 'shift' : 'week';
  return { screen, params: { focusShiftId: shiftId, focusMode, focusNonce: Date.now() } };
}
