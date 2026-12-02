// Extra refresh runs before each deadline, started by the 15-minute Supabase check (notify-tick).
// Each one runs GitHub's daily job in "pre-deadline" mode: FPL flags, your team, projections and the plan.
//   presser : 15:00 UK time the day before deadline day (after most managers' press conferences)
//   d90     : about 90 minutes before the deadline
//   d30     : about 30 minutes before the deadline
// UK times are worked out in Europe/London (GMT/BST), never as a fixed offset from Lagos.

export type Slot = 'presser' | 'd90' | 'd30';
const MIN = 60_000;

/** Wall-clock parts of an instant in a time zone. */
function parts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}

/** The instant that is `hh:mm` on a given calendar day in a time zone (handles GMT/BST). */
export function zonedTime(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  let t = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {   // correct by the zone's offset at that moment (twice covers DST edges)
    const p = parts(new Date(t), tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    t += Date.UTC(y, m - 1, d, hh, mm) - shown;
  }
  return new Date(t);
}

/** 15:00 UK time on the day before the deadline's UK date. */
export function presserTime(deadline: Date): Date {
  const p = parts(deadline, 'Europe/London');
  const dayBefore = new Date(Date.UTC(p.y, p.m - 1, p.d) - 24 * 60 * MIN);
  return zonedTime(dayBefore.getUTCFullYear(), dayBefore.getUTCMonth() + 1, dayBefore.getUTCDate(), 15, 0, 'Europe/London');
}

/** Which run is due now, if any (each slot runs once per Gameweek). */
export function dueSlot(deadline: Date, now: Date, done: Slot[]): Slot | null {
  const left = deadline.getTime() - now.getTime();
  if (left <= 15 * MIN) return null;
  if (left <= 40 * MIN) return done.includes('d30') ? null : 'd30';
  if (left <= 100 * MIN) return done.includes('d90') ? null : 'd90';
  const p = presserTime(deadline).getTime();
  if (now.getTime() >= p && now.getTime() < p + 2 * 60 * MIN && left > 3 * 60 * MIN && !done.includes('presser')) return 'presser';
  return null;
}

/** What the plan says, to spot a change worth telling you about. */
export function planSignature(plan: { gw: number; moves: { out: number; in: number }[]; captain: { captain: number } }): string {
  return `${plan.gw}|${plan.moves.map((m) => `${m.out}>${m.in}`).sort().join(',')}|c${plan.captain.captain}`;
}
