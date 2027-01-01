import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, RefreshControl, ActivityIndicator, Modal } from 'react-native';
import { ChevronLeft, ChevronRight, Pencil, Repeat, X } from 'lucide-react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { useQueryClient } from '@tanstack/react-query';
import type { Availability } from '@horaires/shared-types';
import { apiClient, useAuth } from '../services/AuthService';
import { queryKeys, useManualRefresh, useMyAvailabilities, useRefreshOnFocus } from '../lib/queries';

const NO_AVAILABILITIES: Availability[] = [];
const REFRESHED_KEYS = [queryKeys.myAvailabilities];
import { ConfirmationBanner, type Banner } from '../components/ConfirmationBanner';
import { loadError } from '../components/ErrorNotice';
import { failure } from '../lib/errors';
import { useTheme, useThemedStyles, type Theme } from '../theme';
import { BeachIcon } from '../components/BeachIcon';
import { useNavigation } from '@react-navigation/native';
import { withPressedFeedback } from '../lib/pressedStyle';
import { NotificationBell } from '../components/NotificationBell';
import { ProfileButton } from '../components/ProfileButton';

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
// Sentinelle "toute la journée" pour une indisponibilité non restreinte à une
// plage précise (voir ShiftsService.ensureAvailable côté backend, qui lit
// désormais ces bornes plutôt que de les ignorer quand isAvailable est
// false). Un jour "Disponible" n'a plus d'heures propres — on stocke les
// mêmes bornes, uniquement pour satisfaire le schema (champs non nullables).
const FULL_DAY_START = '00:00';
const FULL_DAY_END = '23:59';
// Point de départ raisonnable à l'ouverture de l'éditeur de plage, avant
// ajustement au picker par l'employé.
const DEFAULT_RANGE_TIME = '12:00';

type RangeMode = 'from' | 'until';

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

// Lundi de la semaine courante, à minuit local — base pour dater les
// exceptions ponctuelles (specificDate) "cette semaine" créées par le
// dialogue de récurrence (voir keepRecurringButFreeThisWeek).
function getWeekStart(): Date {
  const now = new Date();
  const start = new Date(now);
  start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  start.setHours(0, 0, 0, 0);
  return start;
}

function weekRangeLabel(start: Date): string {
  const end = addDays(start, 6);
  return `${start.getDate()} au ${end.getDate()} ${MONTHS[end.getMonth()]}`;
}

// Jour strictement antérieur à aujourd'hui (aujourd'hui reste modifiable) —
// on ne déclare pas d'indisponibilité, ni n'en retire, sur un jour passé.
function isPastDay(date: Date): boolean {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date.getTime() < today.getTime();
}

// "YYYY-MM-DD" en heure locale (pas .toISOString(), qui bascule sur le jour
// civil précédent pour un fuseau à décalage négatif) — le format attendu par
// CreateAvailabilityDto.specificDate (@IsDateString()).
function toDateOnlyString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// "HH:mm" <-> Date — le picker natif travaille avec un Date, mais tout le
// reste de l'écran (state, API) manipule la chaîne HH:mm attendue par
// Availability.startTime/endTime côté backend.
function timeToDate(time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date;
}

function dateToTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// Une indisponibilité sans plage précisée est stockée avec ces bornes
// plutôt qu'un champ nullable, pour rester compatible avec le schema
// (startTime/endTime non nullables) — voir CLAUDE.md décision #8.
function isFullDayBlock(record?: Availability): boolean {
  if (!record) return true;
  return record.startTime === FULL_DAY_START && record.endTime === FULL_DAY_END;
}

// Résumé affiché sur la ligne (hors édition) pour une indisponibilité
// restreinte : un seul des deux bords est significatif (l'autre est la
// sentinelle "toute la journée" de son côté) — voir saveEditing, qui ne
// produit plus que ces deux formes. Un ancien enregistrement avec les deux
// bords personnalisés (avant cette simplification) retombe sur "à partir de"
// par défaut, sans perdre sa borne de fin qui reste stockée telle quelle.
function describeUnavailableRange(record: Availability): { label: string; mode: RangeMode; time: string } {
  if (record.startTime === FULL_DAY_START) {
    return { label: `Jusqu'à ${record.endTime}`, mode: 'until', time: record.endTime };
  }
  return { label: `À partir de ${record.startTime}`, mode: 'from', time: record.startTime };
}

// Signe distinctif confirmant qu'une indisponibilité affichée provient bien
// de la récurrence (par opposition à une déclaration qui n'engagerait que la
// semaine affichée) — voir isRecurringApplied.
function RecurringBadge() {
  const { colors: c } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.recurringBadge} accessibilityLabel="Indisponibilité récurrente">
      <Repeat size={12} strokeWidth={2} color={c.primary} />
    </View>
  );
}

// Un créneau récurrent par jour de semaine — l'écran affiche les 7 jours,
// pas seulement les disponibilités déjà déclarées, pour qu'ajuster un
// créneau existant ou en créer un se fasse au même endroit en un tap.
//
// Chaque jour n'est qu'une bascule Disponible / Indisponible — aucune heure
// à saisir pour "Disponible". En option, une fois le jour marqué
// indisponible, on peut préciser un seul bord ("à partir de" OU "jusqu'à",
// pas les deux) pour ne bloquer qu'une partie de la journée.
//
// Un jour jamais déclaré s'affiche "Disponible" par défaut (voir CLAUDE.md
// décision #8 révisée) — plus besoin de le déclarer explicitement pour
// pouvoir y être assigné, contrairement à avant. Ce qui bloque, c'est
// l'indisponibilité déclarée, jamais son absence.
//
// **La simple bascule ne concerne QUE le jour affiché** (crée/édite une
// exception ponctuelle, `specificDate` = la date exacte de cette occurrence
// dans la semaine affichée) — elle ne touche jamais la récurrence. Seul le
// bouton dédié « Rendre récurrente » / « Indisponibilité récurrente (toute
// la journée) » pose un blocage `dayOfWeek`, qui s'applique lui à toutes les
// semaines suivantes (voir CLAUDE.md décision #8 pour la précédence
// specificDate > dayOfWeek). Basculer un jour jamais déclaré vers
// Indisponible crée directement une exception ponctuelle (pas de récurrence
// à établir en contrepartie, contrairement à l'ancien comportement) ; le
// re-basculer vers Disponible supprime cette exception et retombe sur le
// défaut "Disponible" sans rien recréer.
//
// Remettre disponible un jour bloqué par une récurrence active (pas une
// exception ponctuelle) ouvre un choix explicite : garder la récurrence
// pour les semaines suivantes en ne libérant que celle-ci (crée une
// exception ponctuelle), ou l'annuler complètement pour toutes les
// semaines.
//
// La semaine affichée se navigue (flèches sous le titre) — utile pour
// vérifier qu'une récurrence s'applique bien plus tard : le badge répétition
// (RecurringBadge) confirme qu'une indisponibilité vue sur une semaine
// future vient bien de la récurrence, pas d'une exception ponctuelle isolée
// ; à l'inverse, "Exception cette semaine" signale une semaine où une
// récurrence existante a été explicitement mise en pause.
export function AvailabilitiesScreen() {
  const { colors: c, scheme } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation();
  const { user } = useAuth();
  const [weekStart, setWeekStart] = useState(() => getWeekStart());
  const weekDates = useMemo(() => DAYS.map((_, i) => addDays(weekStart, i)), [weekStart]);
  // Depuis le cache (hors ligne compris), rechargé à chaque
  // `availabilities:changed`.
  const availabilitiesQuery = useMyAvailabilities(user?.id);
  const availabilities = availabilitiesQuery.data ?? NO_AVAILABILITIES;
  const queryClient = useQueryClient();
  useRefreshOnFocus(REFRESHED_KEYS);
  const refreshNow = useManualRefresh(REFRESHED_KEYS);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyDay, setBusyDay] = useState<number | null>(null);
  const [editingDay, setEditingDay] = useState<number | null>(null);
  const [rangeMode, setRangeMode] = useState<RangeMode>('from');
  const [rangeTime, setRangeTime] = useState(DEFAULT_RANGE_TIME);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  // Jour pour lequel on demande comment traiter la récurrence en dessous
  // avant de le remettre disponible — voir toggleDay.
  const [recurringPromptDay, setRecurringPromptDay] = useState<number | null>(null);

  // Après une modification : recharge mes dispos (le marché, qui les lit
  // aussi, suit puisqu'il partage le même cache).
  const load = () => queryClient.invalidateQueries({ queryKey: queryKeys.myAvailabilities });

  const refresh = async () => {
    setIsRefreshing(true);
    await refreshNow().catch(() => {});
    setIsRefreshing(false);
  };

  // La récurrence (par jour de semaine, vaut pour toutes les semaines).
  const recordForDay = useMemo(() => {
    const map = new Map<number, Availability>();
    for (const a of availabilities) {
      if (a.dayOfWeek !== undefined && a.dayOfWeek !== null && !a.specificDate) {
        map.set(a.dayOfWeek, a);
      }
    }
    return map;
  }, [availabilities]);

  // L'exception ponctuelle éventuelle sur la semaine affichée (specificDate
  // == une des 7 dates de weekDates) — prime sur la récurrence, voir
  // keepRecurringButFreeThisWeek.
  const overrideForDay = useMemo(() => {
    const map = new Map<number, Availability>();
    for (const a of availabilities) {
      if (!a.specificDate) continue;
      const d = new Date(a.specificDate);
      const day = weekDates.findIndex((wd) => wd.toDateString() === d.toDateString());
      if (day !== -1) map.set(day, a);
    }
    return map;
  }, [availabilities, weekDates]);

  // Bascule Disponible <-> Indisponible pour LE JOUR AFFICHÉ SEULEMENT —
  // crée/édite une exception ponctuelle (specificDate), ne touche jamais la
  // récurrence. Seul le bouton dédié (applyRecurringFullDayBlock) pose un
  // blocage récurrent. Un jour jamais déclaré est déjà "Disponible" par
  // défaut (décision #8 révisée) : le premier tap dessus déclare une
  // indisponibilité ponctuelle, il n'y a plus besoin d'établir quoi que ce
  // soit pour le rendre disponible puisqu'il l'est déjà.
  const toggleDay = async (day: number) => {
    if (isPastDay(weekDates[day])) return;
    const recurring = recordForDay.get(day);
    const override = overrideForDay.get(day);
    const effective = override ?? recurring;
    const goingAvailable = !(effective?.isAvailable ?? true);

    // La récurrence est ce qui bloque ce jour (pas une exception ponctuelle
    // qui la masquerait déjà) : demander d'abord quoi faire des semaines
    // suivantes plutôt que l'écraser silencieusement.
    if (goingAvailable && recurring && !recurring.isAvailable && !override) {
      setRecurringPromptDay(day);
      return;
    }

    setBusyDay(day);
    setBanner(null);
    try {
      if (!goingAvailable) {
        if (override) {
          await apiClient.updateAvailability(override.id, {
            isAvailable: false,
            startTime: FULL_DAY_START,
            endTime: FULL_DAY_END,
          });
        } else {
          await apiClient.createAvailability({
            specificDate: toDateOnlyString(weekDates[day]),
            startTime: FULL_DAY_START,
            endTime: FULL_DAY_END,
            isAvailable: false,
          });
        }
      } else if (override) {
        // Une exception ponctuelle est ce qui bloquait ce jour précis (pas de
        // récurrence active en dessous) : la supprimer suffit à le libérer —
        // retombe sur le défaut "Disponible", rien à recréer.
        await apiClient.deleteAvailability(override.id);
      }
      // Sinon (recurring dit déjà isAvailable:true, ou rien n'est déclaré et
      // le défaut suffit) : rien à faire.
      await load();
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, 'saveAvailability', () => toggleDay(day)) });
    } finally {
      setBusyDay(null);
    }
  };

  // Garde l'indisponibilité récurrente pour les semaines suivantes, ne
  // libère que la semaine affichée (exception ponctuelle, specificDate).
  const keepRecurringButFreeThisWeek = async () => {
    if (recurringPromptDay === null) return;
    const day = recurringPromptDay;
    const override = overrideForDay.get(day);
    setBusyDay(day);
    setRecurringPromptDay(null);
    setBanner(null);
    try {
      if (override) {
        await apiClient.updateAvailability(override.id, { isAvailable: true });
      } else {
        await apiClient.createAvailability({
          specificDate: toDateOnlyString(weekDates[day]),
          startTime: FULL_DAY_START,
          endTime: FULL_DAY_END,
          isAvailable: true,
        });
      }
      await load();
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, 'saveAvailability') });
    } finally {
      setBusyDay(null);
    }
  };

  // Annule l'indisponibilité récurrente pour de bon : toutes les semaines
  // suivantes deviennent disponibles ce jour-là.
  const cancelRecurring = async () => {
    if (recurringPromptDay === null) return;
    const day = recurringPromptDay;
    const recurring = recordForDay.get(day);
    const override = overrideForDay.get(day);
    setBusyDay(day);
    setRecurringPromptDay(null);
    setBanner(null);
    try {
      if (override) await apiClient.deleteAvailability(override.id);
      if (recurring) {
        await apiClient.updateAvailability(recurring.id, { isAvailable: true, startTime: FULL_DAY_START, endTime: FULL_DAY_END });
      }
      await load();
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, 'saveAvailability') });
    } finally {
      setBusyDay(null);
    }
  };

  // Ouvre l'édition de la plage d'indisponibilité — pré-remplie avec le bord
  // déjà déclaré s'il y en a un (exception ponctuelle si elle existe, sinon
  // la récurrence active), sinon "à partir de 12:00" par défaut.
  const startEditingUnavailableRange = (day: number) => {
    if (isPastDay(weekDates[day])) return;
    const effective = overrideForDay.get(day) ?? recordForDay.get(day);
    if (effective && !isFullDayBlock(effective)) {
      const { mode, time } = describeUnavailableRange(effective);
      setRangeMode(mode);
      setRangeTime(time);
    } else {
      setRangeMode('from');
      setRangeTime(DEFAULT_RANGE_TIME);
    }
    setEditingDay(day);
  };

  const cancelEditing = () => {
    setEditingDay(null);
    setPickerOpen(false);
  };

  const confirmPickedTime = (date: Date) => {
    setRangeTime(dateToTime(date));
    setPickerOpen(false);
  };

  // Édite l'exception ponctuelle si elle existe, sinon la récurrence active
  // (celle qui produit réellement l'affichage courant) ; s'il n'y a ni l'une
  // ni l'autre, crée une exception ponctuelle pour le jour affiché — jamais
  // la récurrence, cohérent avec toggleDay.
  const saveEditing = async () => {
    if (editingDay === null || isPastDay(weekDates[editingDay])) return;
    setBanner(null);
    const target = overrideForDay.get(editingDay) ?? recordForDay.get(editingDay);
    const payload =
      rangeMode === 'from'
        ? { startTime: rangeTime, endTime: FULL_DAY_END, isAvailable: false }
        : { startTime: FULL_DAY_START, endTime: rangeTime, isAvailable: false };
    setBusyDay(editingDay);
    try {
      if (target) {
        await apiClient.updateAvailability(target.id, payload);
      } else {
        await apiClient.createAvailability({ specificDate: toDateOnlyString(weekDates[editingDay]), ...payload });
      }
      setEditingDay(null);
      await load();
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, 'saveAvailability') });
    } finally {
      setBusyDay(null);
    }
  };

  // Seul point d'entrée qui pose (ou renforce) un blocage RÉCURRENT, journée
  // entière — l'exception ponctuelle du jour affiché, s'il y en avait une,
  // est supprimée : elle serait redondante avec la récurrence qui couvre
  // désormais ce jour de toute façon.
  const applyRecurringFullDayBlock = async (day: number) => {
    if (isPastDay(weekDates[day])) return;
    const override = overrideForDay.get(day);
    const recurring = recordForDay.get(day);
    setBusyDay(day);
    setBanner(null);
    try {
      if (override) await apiClient.deleteAvailability(override.id);
      if (recurring) {
        await apiClient.updateAvailability(recurring.id, { isAvailable: false, startTime: FULL_DAY_START, endTime: FULL_DAY_END });
      } else {
        await apiClient.createAvailability({ dayOfWeek: day, startTime: FULL_DAY_START, endTime: FULL_DAY_END, isAvailable: false });
      }
      setEditingDay(null);
      await load();
    } catch (err) {
      setBanner({ kind: 'error', ...failure(err, 'saveAvailability', () => applyRecurringFullDayBlock(day)) });
    } finally {
      setBusyDay(null);
    }
  };

  // Plage en cours d'édition différente de ce qui est enregistré pour ce
  // jour (un jour bloqué toute la journée n'a pas encore de plage : ouvrir
  // l'éditeur y propose déjà une modification).
  const rangeDirty = (() => {
    if (editingDay === null || isPastDay(weekDates[editingDay])) return false;
    const effective = overrideForDay.get(editingDay) ?? recordForDay.get(editingDay);
    if (!effective || effective.isAvailable || isFullDayBlock(effective)) return true;
    const saved = describeUnavailableRange(effective);
    return saved.mode !== rangeMode || saved.time !== rangeTime;
  })();

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Disponibilités</Text>
        <View style={styles.headerActions}>
          <NotificationBell />
          <ProfileButton>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {`${user?.firstName?.[0] ?? ''}${user?.lastName?.[0] ?? ''}`.toUpperCase()}
              </Text>
            </View>
          </ProfileButton>
        </View>
      </View>
      <Pressable
        onPress={() => (navigation as { navigate: (name: string) => void }).navigate('Absences')}
        style={withPressedFeedback(styles.leaveLink)}
        accessibilityRole="button"
      >
        <BeachIcon size={20} color={c.primary} />
        <Text style={styles.leaveLinkText}>Mes congés</Text>
        <Text style={styles.leaveLinkHint}>Demander, suivre</Text>
        <ChevronRight size={18} strokeWidth={2} color={c.textSecondary} />
      </Pressable>
      <View style={styles.weekNav}>
        <Pressable
          style={withPressedFeedback(styles.weekNavButton)}
          onPress={() => setWeekStart((d) => addDays(d, -7))}
          accessibilityRole="button"
          accessibilityLabel="Semaine précédente"
        >
          <ChevronLeft size={20} strokeWidth={2} color={c.textSecondary} />
        </Pressable>
        <Text style={styles.subtitle}>Semaine du {weekRangeLabel(weekStart)}</Text>
        <Pressable
          style={withPressedFeedback(styles.weekNavButton)}
          onPress={() => setWeekStart((d) => addDays(d, 7))}
          accessibilityRole="button"
          accessibilityLabel="Semaine suivante"
        >
          <ChevronRight size={20} strokeWidth={2} color={c.textSecondary} />
        </Pressable>
      </View>

      {banner ? <ConfirmationBanner banner={banner} onHide={() => setBanner(null)} /> : null}

      <ScrollView
        contentContainerStyle={[styles.list, rangeDirty && styles.listWithSaveBar]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={refresh} tintColor={c.primary} colors={[c.primary]} />}
      >
        {loadError('loadAvailabilities', availabilitiesQuery)}
        {DAYS.map((label, day) => {
          const record = recordForDay.get(day);
          const override = overrideForDay.get(day);
          const effective = override ?? record;
          // Rien de déclaré == Disponible par défaut (décision #8 révisée).
          const available = effective?.isAvailable ?? true;
          const fullDayBlock = isFullDayBlock(effective);
          const busy = busyDay === day;
          const past = isPastDay(weekDates[day]);
          const editing = editingDay === day && !past;
          // Signe distinctif : l'indisponibilité affichée vient bien de la
          // récurrence (pas d'exception ponctuelle qui la masquerait cette
          // semaine) — utile dès qu'on navigue au-delà de la semaine où elle
          // a été posée, pour confirmer qu'elle s'applique toujours.
          const isRecurringApplied = Boolean(record && !record.isAvailable && !override);
          // À l'inverse : la récurrence existe mais est mise en pause cette
          // semaine par une exception ponctuelle — sans ce repère, "Disponible"
          // pourrait laisser croire que la récurrence a été annulée.
          const isRecurringPaused = Boolean(available && override && record && !record.isAvailable);

          return (
            <View
              key={label}
              style={[styles.dayCard, editing && styles.dayCardEditing, past && styles.dayCardPast]}
            >
              <View style={styles.dayRow}>
                <View>
                  <Text style={styles.dayName}>
                    {label}{' '}
                    <Text style={styles.dayDate}>
                      {weekDates[day].toLocaleDateString('fr-BE', { day: 'numeric', month: 'short' }).replace('.', '')}
                    </Text>
                  </Text>
                  <Pressable
                    style={styles.toggle}
                    disabled={busy || past}
                    onPress={() => toggleDay(day)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: available, disabled: busy || past }}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={c.textSecondary} />
                    ) : (
                      <View style={[styles.toggleTrack, available && styles.toggleTrackOn]}>
                        <View style={[styles.toggleKnob, available && styles.toggleKnobOn]} />
                      </View>
                    )}
                  </Pressable>
                </View>

                {past ? (
                  // Lecture seule : on montre ce qui était déclaré, sans
                  // lien d'édition ni de récurrence.
                  <View style={styles.availableCol}>
                    <Text style={available ? styles.onLabel : styles.offLabel}>
                      {available
                        ? 'Disponible'
                        : fullDayBlock
                          ? 'Indisponible'
                          : describeUnavailableRange(effective!).label}
                    </Text>
                    <Text style={styles.pastNote}>Jour passé</Text>
                  </View>
                ) : available ? (
                  <View style={styles.availableCol}>
                    <Text style={styles.onLabel}>Disponible</Text>
                    {isRecurringPaused ? <Text style={styles.pausedNote}>Exception cette semaine</Text> : null}
                  </View>
                ) : fullDayBlock ? (
                  <View style={styles.unavailableCol}>
                    <View style={styles.offLabelRow}>
                      {isRecurringApplied ? <RecurringBadge /> : null}
                      <Text style={styles.offLabel}>Indisponible</Text>
                    </View>
                    <Pressable onPress={() => startEditingUnavailableRange(day)}>
                      <Text style={styles.narrowLink}>Préciser une plage horaire</Text>
                    </Pressable>
                    {!isRecurringApplied ? (
                      <Pressable onPress={() => applyRecurringFullDayBlock(day)}>
                        <Text style={styles.narrowLink}>Rendre récurrente</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : (
                  <Pressable onPress={() => startEditingUnavailableRange(day)} style={styles.narrowedRow}>
                    {isRecurringApplied ? <RecurringBadge /> : null}
                    <Text style={styles.timePillText}>{describeUnavailableRange(effective!).label}</Text>
                    <Pencil size={14} strokeWidth={2} color={c.textSecondary} />
                  </Pressable>
                )}
              </View>

              {editing ? (
                <View style={styles.editBlock}>
                  <View style={styles.modeRow}>
                    <Pressable
                      style={[styles.modeButton, rangeMode === 'from' && styles.modeButtonActive]}
                      onPress={() => setRangeMode('from')}
                    >
                      <Text style={[styles.modeButtonText, rangeMode === 'from' && styles.modeButtonTextActive]}>
                        À partir de
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[styles.modeButton, rangeMode === 'until' && styles.modeButtonActive]}
                      onPress={() => setRangeMode('until')}
                    >
                      <Text style={[styles.modeButtonText, rangeMode === 'until' && styles.modeButtonTextActive]}>
                        Jusqu'à
                      </Text>
                    </Pressable>
                  </View>
                  <View style={styles.editRow}>
                    <Pressable style={styles.timeButton} onPress={() => setPickerOpen(true)}>
                      <Text style={styles.timeButtonLabel}>
                        {rangeMode === 'from' ? 'Indisponible à partir de' : "Indisponible jusqu'à"}
                      </Text>
                      <Text style={styles.timeButtonValue}>{rangeTime}</Text>
                    </Pressable>
                    <Pressable style={withPressedFeedback(styles.rowCancelBtn)} onPress={cancelEditing} accessibilityRole="button" accessibilityLabel="Annuler">
                      <X size={20} strokeWidth={2} color={c.textSecondary} />
                    </Pressable>
                  </View>
                  <Pressable onPress={() => applyRecurringFullDayBlock(day)}>
                    <Text style={styles.resetFullDayText}>Indisponibilité récurrente (toute la journée)</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <DateTimePickerModal
        isVisible={pickerOpen}
        mode="time"
        is24Hour
        isDarkModeEnabled={scheme === 'dark'}
        locale="fr-FR"
        date={timeToDate(rangeTime)}
        onConfirm={confirmPickedTime}
        onCancel={() => setPickerOpen(false)}
      />

      <Modal
        visible={recurringPromptDay !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRecurringPromptDay(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Indisponibilité récurrente</Text>
            <Text style={styles.modalMessage}>
              {recurringPromptDay !== null ? DAYS[recurringPromptDay] : ''} est marqué indisponible chaque
              semaine. Voulez-vous garder cette récurrence pour les semaines suivantes en ne libérant que
              celle-ci, ou l'annuler définitivement ?
            </Text>
            <Pressable style={styles.modalPrimaryBtn} onPress={keepRecurringButFreeThisWeek}>
              <Text style={styles.modalPrimaryBtnText}>Garder la récurrence, libérer cette semaine</Text>
            </Pressable>
            <Pressable style={styles.modalSecondaryBtn} onPress={cancelRecurring}>
              <Text style={styles.modalSecondaryBtnText}>Annuler la récurrence définitivement</Text>
            </Pressable>
            <Pressable style={styles.modalCancelBtn} onPress={() => setRecurringPromptDay(null)}>
              <Text style={styles.modalCancelBtnText}>Retour</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Les bascules s'enregistrent dès le tap : la seule modification en
          attente est la plage horaire en cours d'édition — le bouton
          n'apparaît que lorsqu'elle diffère de ce qui est enregistré. */}
      {rangeDirty ? (
        <View style={styles.saveBar}>
          <Pressable
            style={withPressedFeedback(styles.saveBtn)}
            onPress={saveEditing}
            disabled={busyDay !== null}
            accessibilityRole="button"
          >
            {busyDay !== null ? (
              <ActivityIndicator color={c.onPrimary} />
            ) : (
              <Text style={styles.saveBtnText}>Enregistrer</Text>
            )}
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = ({ colors: c, typography, spacing, radius, sizes, fonts, opacity, floatingShadow }: Theme) =>
  StyleSheet.create({
  leaveLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  leaveLinkText: { ...typography.small, fontFamily: fonts.semibold,  color: c.text },
  leaveLinkHint: { flex: 1, ...typography.caption, fontFamily: fonts.medium,  color: c.textSecondary },
  container: { flex: 1, backgroundColor: c.background, paddingTop: spacing.xxl, paddingHorizontal: spacing.lg },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  title: { ...typography.title,  color: c.text },
  avatar: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.small, fontFamily: fonts.bold,  color: c.primary },
  subtitle: { ...typography.small,  color: c.textSecondary },
  weekNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.lg, marginTop: spacing.sm},
  weekNavButton: {
    width: sizes.touchMin,
    height: sizes.touchMin,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Dimanche doit rester au-dessus de la barre d'onglets flottante, et du
  // bouton Enregistrer quand il est affiché.
  list: { marginTop: spacing.xl, gap: spacing.md, paddingBottom: sizes.tabBarClearance },
  listWithSaveBar: { paddingBottom: sizes.tabBarClearance + sizes.button + spacing.lg },
  dayCard: {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  dayCardEditing: {
    borderColor: c.primary,
    borderWidth: 2,
  },
  dayCardPast: { opacity: opacity.disabled, backgroundColor: c.background },

  dayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dayName: { ...typography.small, fontFamily: fonts.bold,  color: c.text, marginBottom: spacing.sm},
  dayDate: { ...typography.small,  color: c.textSecondary },

  toggle: { alignSelf: 'flex-start' },
  toggleTrack: { width: 40, height: 23, borderRadius: radius.md, backgroundColor: c.border, justifyContent: 'center' },
  toggleTrackOn: { backgroundColor: c.primary },
  toggleKnob: { width: 18, height: 18, borderRadius: radius.full, backgroundColor: c.surface, marginLeft: spacing.xs, borderWidth: 1, borderColor: c.border },
  toggleKnobOn: { marginLeft: spacing.xl},

  availableCol: { alignItems: 'flex-end', gap: spacing.xs},
  onLabel: { ...typography.caption,  color: c.text },
  pausedNote: { ...typography.caption,  color: c.primary },
  pastNote: { ...typography.caption,  color: c.textSecondary },
  offLabel: { ...typography.caption,  color: c.textSecondary },
  offLabelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  unavailableCol: { alignItems: 'flex-end', gap: spacing.xs},
  narrowLink: { ...typography.caption,  color: c.primary },
  narrowedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  timePillText: { ...typography.caption, fontFamily: fonts.bold, color: c.text, fontVariant: ['tabular-nums'] },
  recurringBadge: {
    width: 20,
    height: 20,
    borderRadius: radius.full,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },

  editBlock: { marginTop: spacing.sm, gap: spacing.sm},
  modeRow: { flexDirection: 'row', gap: spacing.sm},
  modeButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.full,
    minHeight: sizes.touchMin,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: c.surface,
  },
  modeButtonActive: { backgroundColor: c.primary, borderColor: c.primary },
  modeButtonText: { ...typography.caption,  color: c.textSecondary },
  modeButtonTextActive: { color: c.onPrimary },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  timeButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    minHeight: sizes.input,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    backgroundColor: c.surface,
  },
  timeButtonLabel: { ...typography.caption, fontFamily: fonts.medium,  color: c.textSecondary, marginBottom: spacing.xs},
  timeButtonValue: { ...typography.small, fontFamily: fonts.bold, color: c.text, fontVariant: ['tabular-nums'] },
  rowCancelBtn: { width: sizes.touchMin, height: sizes.touchMin, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  resetFullDayText: { ...typography.caption,  color: c.textSecondary, textDecorationLine: 'underline' },

  modalOverlay: {
    flex: 1,
    backgroundColor: c.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
  },
  modalCard: {
    width: '100%',
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
    ...floatingShadow,
  },
  modalTitle: { ...typography.heading,  color: c.text },
  modalMessage: { ...typography.small,  color: c.textSecondary },
  modalPrimaryBtn: { backgroundColor: c.primary, borderRadius: radius.md, minHeight: sizes.button, paddingHorizontal: spacing.lg, justifyContent: 'center', alignItems: 'center', marginTop: spacing.xs },
  modalPrimaryBtnText: { color: c.onPrimary, ...typography.small, fontFamily: fonts.bold,  textAlign: 'center' },
  modalSecondaryBtn: { borderWidth: 1, borderColor: c.border, borderRadius: radius.md, minHeight: sizes.button, paddingHorizontal: spacing.lg, justifyContent: 'center', alignItems: 'center' },
  modalSecondaryBtnText: { color: c.danger.fg, ...typography.small, fontFamily: fonts.bold },
  modalCancelBtn: { alignItems: 'center', justifyContent: 'center', minHeight: sizes.touchMin },
  modalCancelBtnText: { color: c.textSecondary, ...typography.small, fontFamily: fonts.semibold },

  saveBar: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: sizes.tabBarClearance },
  saveBtn: {
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: sizes.button,
    borderRadius: radius.md,
  },
  saveBtnText: { ...typography.bodyStrong, color: c.onPrimary },
});
