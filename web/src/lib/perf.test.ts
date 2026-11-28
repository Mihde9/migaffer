import { describe, expect, it } from 'vitest';
import { perfFor } from './perf';
import type { PlayerGw } from './types';

const row = (gw: number, goals: number, assists: number, xg: number, xa: number, minutes = 90): PlayerGw =>
  ({ player_id: 1, gw, minutes, points: 0, goals, assists, clean_sheets: 0, bonus: 0, saves: 0, dc: 0, yellow: 0, red: 0, xg, xa });

describe('over/underperformance', () => {
  it('flags returns well above xG + xA as overperforming', () => {
    const rows = [8, 9, 10, 11, 12, 13].map((g) => row(g, g % 2, 0, 0.2, 0.05));
    const p = perfFor(rows, 'FWD', 13);
    expect(p.returns).toBe(3);
    expect(p.level).toBe('over'); // 3 vs 1.5
  });
  it('flags chances without returns as underperforming', () => {
    const rows = [8, 9, 10, 11, 12, 13].map((g) => row(g, 0, 0, 0.4, 0.1));
    expect(perfFor(rows, 'MID', 13).level).toBe('under'); // 0 vs 3.0
  });
  it('ignores goalkeepers, small samples and older Gameweeks', () => {
    const rows = [8, 9, 10, 11, 12, 13].map((g) => row(g, 0, 0, 0.4, 0.1));
    expect(perfFor(rows, 'GKP', 13).level).toBe('na');
    expect(perfFor(rows.map((r) => ({ ...r, minutes: 30 })), 'MID', 13).level).toBe('na');
    expect(perfFor([row(2, 5, 0, 0, 0), ...rows], 'MID', 13).returns).toBe(0);
  });
});
