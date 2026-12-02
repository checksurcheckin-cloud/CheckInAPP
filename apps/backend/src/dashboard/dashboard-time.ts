// Calculs de dates dans le fuseau d'un site (décision #21) pour le tableau
// de bord : un « jour » est toujours un jour civil local, jamais UTC.

const DAY = 24 * 3_600_000;

function parts(instant: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .formatToParts(instant)
    .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
}

// Date locale "YYYY-MM-DD" d'un instant.
export function localDate(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

// Minuit local d'une date "YYYY-MM-DD", en UTC. Le décalage est celui de midi
// ce jour-là : juste en Europe, où l'heure change la nuit, avant l'ouverture.
export function zonedMidnight(date: string, timeZone: string): Date {
  const noonUtc = new Date(`${date}T12:00:00Z`);
  const p = parts(noonUtc, timeZone);
  const wallAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  const offset = wallAsUtc - noonUtc.getTime();
  return new Date(Date.parse(`${date}T00:00:00Z`) - offset);
}

export function addDaysToDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

// Lundi = 0.
export function weekdayOfDate(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

export function mondayOf(date: string): string {
  return addDaysToDate(date, -weekdayOfDate(date));
}
