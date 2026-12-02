import { belgianHolidays, buildSessions, sessionMinutes, toHours } from './work-compute';

const T = (iso: string) => new Date(iso);
const ev = (id: string, type: 'clock_in' | 'clock_out' | 'break_start' | 'break_end', iso: string) => ({
  id,
  type,
  timestamp: T(iso),
});
const NOW = T('2026-12-02T12:00:00Z');

describe('work-compute', () => {
  it('pairs arrivals and departures, with breaks inside the session', () => {
    const { sessions, missingClockOuts } = buildSessions(
      [
        ev('in', 'clock_in', '2026-11-16T07:00:00Z'),
        ev('b1', 'break_start', '2026-11-16T11:00:00Z'),
        ev('b2', 'break_end', '2026-11-16T11:30:00Z'),
        ev('out', 'clock_out', '2026-11-16T15:30:00Z'),
      ],
      NOW,
    );
    expect(missingClockOuts).toEqual([]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toEqual(expect.objectContaining({ clockInId: 'in', clockOutId: 'out' }));
    // 8 h 30 de présence - 30 min de pause.
    expect(sessionMinutes(sessions[0], 'Europe/Brussels').worked).toBe(480);
  });

  it('reports a forgotten clock-out instead of inventing hours', () => {
    const { sessions, missingClockOuts } = buildSessions(
      [
        ev('in1', 'clock_in', '2026-11-16T07:00:00Z'),
        ev('in2', 'clock_in', '2026-11-17T07:00:00Z'),
        ev('out2', 'clock_out', '2026-11-17T15:00:00Z'),
        // Toujours ouverte, mais depuis moins de 16 h : en cours, ignorée.
        ev('in3', 'clock_in', '2026-12-02T08:00:00Z'),
      ],
      NOW,
    );
    expect(missingClockOuts.map((m) => m.clockInId)).toEqual(['in1']);
    expect(sessions.map((s) => s.clockInId)).toEqual(['in2']);
  });

  it('splits night, Saturday and Sunday hours in the site timezone', () => {
    // Samedi 21 nov. 2026, 18:00 -> dimanche 02:00 à Bruxelles (UTC+1).
    const [session] = buildSessions(
      [ev('in', 'clock_in', '2026-11-21T17:00:00Z'), ev('out', 'clock_out', '2026-11-22T01:00:00Z')],
      NOW,
    ).sessions;
    expect(sessionMinutes(session, 'Europe/Brussels')).toEqual({
      date: '2026-11-21',
      worked: 480,
      night: 360, // 20:00 -> 02:00
      saturday: 360, // 18:00 -> 24:00
      sunday: 120, // 00:00 -> 02:00
      holiday: 0,
    });
  });

  it('knows the Belgian public holidays, Easter-based ones included', () => {
    const h2026 = belgianHolidays(2026);
    // Pâques 2026 : 5 avril -> lundi 6 avril, Ascension 14 mai, Pentecôte lundi 25 mai.
    expect([...h2026].sort()).toEqual([
      '2026-01-01',
      '2026-04-06',
      '2026-05-01',
      '2026-05-14',
      '2026-05-25',
      '2026-07-21',
      '2026-08-15',
      '2026-11-01',
      '2026-11-11',
      '2026-12-25',
    ]);
    const [session] = buildSessions(
      [ev('in', 'clock_in', '2026-11-11T08:00:00Z'), ev('out', 'clock_out', '2026-11-11T12:00:00Z')],
      NOW,
    ).sessions;
    expect(sessionMinutes(session, 'Europe/Brussels').holiday).toBe(240);
  });

  it('rounds hours to the hundredth', () => {
    expect(toHours(450)).toBe(7.5);
    expect(toHours(20)).toBe(0.33);
  });
});
