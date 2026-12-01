import { describe, expect, it } from 'vitest';
import { applyVerdict, type ProjRow } from './verdicts.ts';

const row: ProjRow = { p_play: 0.7, p_start: 0.65, p_60: 0.6, p_goal: 0.28, p_assist: 0.2, p_cs: 0.3, p_dc: 0.1, p_bonus: 0.2,
  p_return: 0.35, p_haul: 0.1, xpts: 3.5, xg: 0.35, xa: 0.2, x_mins: 55, p10: 0, p50: 2, p90: 8 };

describe('verdicts', () => {
  it('out: nothing expected', () => {
    const r = applyVerdict(row, 'out');
    expect(r.xpts).toBe(0);
    expect(r.p_play).toBe(0);
  });
  it('doubt: about half a chance to play, points scaled down', () => {
    const r = applyVerdict(row, 'doubt');
    expect(r.p_play).toBeCloseTo(0.5);
    expect(r.xpts).toBeCloseTo(3.5 * 0.5 / 0.7);
  });
  it('fit: overrides a flag and scales up, never above certainty', () => {
    const r = applyVerdict(row, 'fit');
    expect(r.p_play).toBeCloseTo(0.95);
    expect(r.xpts).toBeGreaterThan(3.5);
    expect(r.p_goal).toBeLessThanOrEqual(1);
  });
});
