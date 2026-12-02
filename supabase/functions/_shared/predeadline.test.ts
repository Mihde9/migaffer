import { describe, expect, it } from 'vitest';
import { dueSlot, planSignature, presserTime } from './predeadline.ts';

const at = (s: string) => new Date(s);

describe('pre-deadline runs', () => {
  it('press-conference run is 15:00 UK the day before, in GMT and in BST', () => {
    // Winter (GMT): Saturday 11:00 UK deadline -> Friday 15:00 UK = 15:00 UTC (16:00 Lagos)
    expect(presserTime(at('2026-12-05T11:00:00Z')).toISOString()).toBe('2026-12-04T15:00:00.000Z');
    // Summer (BST): Saturday 11:00 BST = 10:00 UTC -> Friday 15:00 BST = 14:00 UTC (15:00 Lagos)
    expect(presserTime(at('2026-09-12T10:00:00Z')).toISOString()).toBe('2026-09-11T14:00:00.000Z');
  });
  it('picks the right slot, once each', () => {
    const dl = at('2026-12-05T11:00:00Z');
    expect(dueSlot(dl, at('2026-12-04T15:10:00Z'), [])).toBe('presser');
    expect(dueSlot(dl, at('2026-12-04T15:10:00Z'), ['presser'])).toBeNull();
    expect(dueSlot(dl, at('2026-12-04T18:00:00Z'), [])).toBeNull();
    expect(dueSlot(dl, at('2026-12-05T09:30:00Z'), [])).toBe('d90');
    expect(dueSlot(dl, at('2026-12-05T10:25:00Z'), ['d90'])).toBe('d30');
    expect(dueSlot(dl, at('2026-12-05T10:50:00Z'), [])).toBeNull();   // too late to act on
  });
  it('works for a midweek (Tuesday evening) deadline too', () => {
    // Tuesday 18:30 UK deadline -> Monday 15:00 UK press-conference run
    expect(dueSlot(at('2026-12-08T18:30:00Z'), at('2026-12-07T15:05:00Z'), [])).toBe('presser');
  });
  it('plan signature ignores move order', () => {
    const a = planSignature({ gw: 13, moves: [{ out: 1, in: 2 }, { out: 3, in: 4 }], captain: { captain: 9 } });
    const b = planSignature({ gw: 13, moves: [{ out: 3, in: 4 }, { out: 1, in: 2 }], captain: { captain: 9 } });
    expect(a).toBe(b);
  });
});
