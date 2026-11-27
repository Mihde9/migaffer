import { describe, expect, it } from 'vitest';
import { bestXI, gwShapes, priceOutlook, teamRates } from './plan';
import type { Fixture, Player } from './types';

const fx = (id: number, event: number | null, h: number, a: number, hs: number | null = null, as: number | null = null): Fixture =>
  ({ id, event, kickoff_utc: null, team_h: h, team_a: a, started: hs !== null, finished: hs !== null, team_h_score: hs, team_a_score: as });

describe('blank and double Gameweeks', () => {
  it('are found from the fixture list', () => {
    const fixtures = [fx(1, 20, 1, 2), fx(2, 20, 1, 3), fx(3, 20, 4, 5)];
    const [s] = gwShapes(fixtures, [1, 2, 3, 4, 5, 6], [20]);
    expect(s.double).toEqual([1]);
    expect(s.blank).toEqual([6]);
  });
});

describe('best starting 11', () => {
  it('respects formation limits', () => {
    const c = [
      ...['GKP', 'GKP'].map((pos, i) => ({ pos, pts: 5 - i })),
      ...Array.from({ length: 5 }, (_, i) => ({ pos: 'DEF', pts: 1 + i * 0.1 })),
      ...Array.from({ length: 5 }, (_, i) => ({ pos: 'MID', pts: 9 - i })),
      ...Array.from({ length: 3 }, (_, i) => ({ pos: 'FWD', pts: 8 - i })),
    ] as { pos: 'GKP' | 'DEF' | 'MID' | 'FWD'; pts: number }[];
    const { xi } = bestXI(c);
    expect(xi).toHaveLength(11);
    expect(xi.filter((x) => x.pos === 'GKP')).toHaveLength(1);
    expect(xi.filter((x) => x.pos === 'DEF').length).toBeGreaterThanOrEqual(3);
  });
});

describe('team rates', () => {
  it('shrinks early-season numbers towards the average', () => {
    const r = teamRates([fx(1, 1, 1, 2, 5, 0)]);
    expect(r.scored.get(1)!).toBeGreaterThan(r.avg);
    expect(r.scored.get(1)!).toBeLessThan(5);
  });
});

describe('price outlook', () => {
  const p = (pct: string) => ({ price_change_projections: [{ offset: 0, projected_percent: pct, likelihood: 0 }] }) as unknown as Player;
  it('reads FPL\'s predictor', () => {
    expect(priceOutlook(p('105'))).toBe('Expected to rise tonight');
    expect(priceOutlook(p('-85'))).toBe('Likely to fall tonight');
    expect(priceOutlook(p('-20'))).toBe('No price change expected tonight');
  });
});
