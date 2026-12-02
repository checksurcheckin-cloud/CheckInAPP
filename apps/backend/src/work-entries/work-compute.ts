// Calcul des prestations à partir du pointage brut (décision #44) — fonctions
// pures, sans base de données. Le pointage brut (TimeEntry) n'est jamais
// modifié : on en dérive des lignes « X heures sous tel code » par employé
// et par jour, que le manager corrige et valide ensuite.

const MINUTE = 60_000;
const DAY_MINUTES = 1440;
// Arrivée sans départ depuis plus de 16 h = départ oublié (même règle que la
// présence, décision #11) : aucune prestation n'est calculée, c'est une
// anomalie à régulariser.
export const MAX_SESSION_HOURS = 16;
// Plage de nuit par défaut de la spec (20 h – 6 h).
export const NIGHT_START = 20 * 60;
export const NIGHT_END = 6 * 60;

export interface ClockEvent {
  id: string;
  type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  timestamp: Date;
}

export interface Session {
  start: Date;
  end: Date;
  breaks: { start: Date; end: Date }[];
  clockInId: string;
  clockOutId: string;
}

export interface SessionsResult {
  sessions: Session[];
  // Arrivées sans départ (oubli) : à régulariser par le manager.
  missingClockOuts: { clockInId: string; at: Date }[];
}

// Arrivée -> départ, pauses à l'intérieur. Les événements d'un même employé
// sur un même site, triés. Une arrivée encore ouverte depuis moins de 16 h
// (en cours) est ignorée : la journée n'est pas finie.
export function buildSessions(events: ClockEvent[], now: Date): SessionsResult {
  const sorted = [...events].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const sessions: Session[] = [];
  const missingClockOuts: SessionsResult['missingClockOuts'] = [];
  let open: { id: string; at: Date; breaks: { start: Date; end: Date }[]; breakStart: Date | null } | null = null;

  const abandon = () => {
    if (open) missingClockOuts.push({ clockInId: open.id, at: open.at });
    open = null;
  };

  for (const e of sorted) {
    if (e.type === 'clock_in') {
      // Nouvelle arrivée sans départ avant : la précédente est un oubli.
      abandon();
      open = { id: e.id, at: e.timestamp, breaks: [], breakStart: null };
    } else if (!open) {
      continue;
    } else if (e.type === 'break_start') {
      open.breakStart = e.timestamp;
    } else if (e.type === 'break_end') {
      if (open.breakStart) open.breaks.push({ start: open.breakStart, end: e.timestamp });
      open.breakStart = null;
    } else {
      const current = open as { id: string; at: Date; breaks: { start: Date; end: Date }[]; breakStart: Date | null };
      if (e.timestamp.getTime() - current.at.getTime() > MAX_SESSION_HOURS * 3_600_000) {
        abandon();
        continue;
      }
      // Pause jamais refermée : elle court jusqu'au départ.
      if (current.breakStart) current.breaks.push({ start: current.breakStart, end: e.timestamp });
      sessions.push({ start: current.at, end: e.timestamp, breaks: current.breaks, clockInId: current.id, clockOutId: e.id });
      open = null;
    }
  }
  const last = open as { id: string; at: Date } | null;
  if (last && now.getTime() - last.at.getTime() > MAX_SESSION_HOURS * 3_600_000) abandon();
  return { sessions, missingClockOuts };
}

// ---- Fuseau du site -------------------------------------------------------

function offsetMinutes(instant: Date, timeZone: string): number {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(instant)
    .reduce<Record<string, string>>((acc, x) => ({ ...acc, [x.type]: x.value }), {});
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return Math.round((wall - Math.floor(instant.getTime() / MINUTE) * MINUTE) / MINUTE);
}

const dayKey = (localMinutes: number) => new Date(localMinutes * MINUTE).toISOString().slice(0, 10);
// Lundi = 0.
const weekday = (localMinutes: number) => (new Date(localMinutes * MINUTE).getUTCDay() + 6) % 7;

// ---- Jours fériés légaux belges -------------------------------------------

function easterSunday(year: number): Date {
  // Algorithme de Meeus / Jones / Butcher (calendrier grégorien).
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

// Les 10 jours fériés légaux (Nouvel An, lundi de Pâques, 1er mai,
// Ascension, lundi de Pentecôte, 21 juillet, 15 août, Toussaint, 11 novembre,
// Noël). Pas les jours de remplacement propres à l'entreprise.
export function belgianHolidays(year: number): Set<string> {
  const easter = easterSunday(year).getTime();
  const plus = (days: number) => new Date(easter + days * 86_400_000).toISOString().slice(0, 10);
  const fixed = ['01-01', '05-01', '07-21', '08-15', '11-01', '11-11', '12-25'].map((md) => `${year}-${md}`);
  return new Set([...fixed, plus(1), plus(39), plus(50)]);
}

// ---- Heures par code -------------------------------------------------------

export interface SessionMinutes {
  date: string; // jour local de l'arrivée
  worked: number; // pauses déduites
  night: number;
  sunday: number;
  saturday: number;
  holiday: number;
}

// Minutes travaillées d'une session et leur part de nuit, samedi, dimanche
// et jour férié, à l'heure locale du site. Le décalage horaire est celui de
// l'arrivée : faux d'une heure seulement si un changement d'heure tombe
// pendant la session (nuit de fin mars ou fin octobre).
export function sessionMinutes(session: Session, timeZone: string): SessionMinutes {
  const offset = offsetMinutes(session.start, timeZone);
  const local = (d: Date) => Math.floor(d.getTime() / MINUTE) + offset;
  const start = local(session.start);
  const end = local(session.end);

  // Intervalles travaillés = session moins les pauses.
  let intervals: [number, number][] = [[start, end]];
  for (const b of session.breaks) {
    const bs = local(b.start);
    const be = local(b.end);
    intervals = intervals.flatMap(([s, e]) => {
      if (be <= s || bs >= e) return [[s, e] as [number, number]];
      const out: [number, number][] = [];
      if (bs > s) out.push([s, bs]);
      if (be < e) out.push([be, e]);
      return out;
    });
  }

  const holidays = new Set<string>();
  for (const y of new Set([dayKey(start).slice(0, 4), dayKey(end).slice(0, 4)])) {
    for (const h of belgianHolidays(Number(y))) holidays.add(h);
  }

  const result: SessionMinutes = { date: dayKey(start), worked: 0, night: 0, sunday: 0, saturday: 0, holiday: 0 };
  for (const [s, e] of intervals) {
    // Découpe par jour civil local.
    let cursor = s;
    while (cursor < e) {
      const dayStart = Math.floor(cursor / DAY_MINUTES) * DAY_MINUTES;
      const segmentEnd = Math.min(e, dayStart + DAY_MINUTES);
      const minutes = segmentEnd - cursor;
      result.worked += minutes;
      const wd = weekday(cursor);
      if (wd === 6) result.sunday += minutes;
      if (wd === 5) result.saturday += minutes;
      if (holidays.has(dayKey(cursor))) result.holiday += minutes;
      // Nuit : [0 h, 6 h[ et [20 h, 24 h[ de ce jour.
      const from = cursor - dayStart;
      const to = segmentEnd - dayStart;
      result.night += Math.max(0, Math.min(to, NIGHT_END) - from) + Math.max(0, to - Math.max(from, NIGHT_START));
      cursor = segmentEnd;
    }
  }
  return result;
}

export const toHours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
