// Over/underperformance: goals + assists in the last N Gameweeks against expected goals + expected
// assists (xG + xA) in the same matches. Outfield players with enough minutes only.
import type { Pos } from '@shared/squad.ts';
import type { PlayerGw } from './types';

export const PERF_WINDOW = 6;      // Gameweeks
export const PERF_MIN_MINUTES = 270;
export const PERF_THRESHOLD = 1.5; // goals + assists above/below xG + xA

export interface Perf {
  level: 'over' | 'under' | 'normal' | 'na';
  returns: number;   // goals + assists
  expected: number;  // xG + xA
  diff: number;      // returns - expected
  minutes: number;
  gws: [number, number];
}

export function perfFor(rows: PlayerGw[], pos: Pos, lastGw: number): Perf {
  const from = lastGw - PERF_WINDOW + 1;
  const r = rows.filter((x) => x.gw >= from && x.gw <= lastGw);
  const minutes = r.reduce((a, x) => a + x.minutes, 0);
  const returns = r.reduce((a, x) => a + x.goals + x.assists, 0);
  const expected = r.reduce((a, x) => a + Number(x.xg ?? 0) + Number(x.xa ?? 0), 0);
  const diff = returns - expected;
  let level: Perf['level'] = 'normal';
  if (pos === 'GKP' || minutes < PERF_MIN_MINUTES) level = 'na';
  else if (diff >= PERF_THRESHOLD) level = 'over';
  else if (diff <= -PERF_THRESHOLD) level = 'under';
  return { level, returns, expected, diff, minutes, gws: [from, lastGw] };
}

export function perfSentence(name: string, p: Perf): string {
  const span = `GW${p.gws[0]}–${p.gws[1]}`;
  const nums = `${p.returns} goals + assists from ${p.expected.toFixed(1)} xG + xA (${p.diff >= 0 ? '+' : '−'}${Math.abs(p.diff).toFixed(1)})`;
  if (p.level === 'over') return `${name} is overperforming, ${span}: ${nums}. Scoring above his chances; expect him to cool off.`;
  if (p.level === 'under') return `${name} is underperforming, ${span}: ${nums}. Getting the chances without the returns; he may be due.`;
  if (p.level === 'normal') return `${name} is in line with his chances, ${span}: ${nums}.`;
  return '';
}
