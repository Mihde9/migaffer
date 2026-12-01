// Your recorded verdicts (after Claude checks the team news) applied to a projection row.
// Projections scale with the chance of playing, so a verdict sets that chance and scales the rest.
export type Verdict = 'fit' | 'doubt' | 'out';
export const VERDICT_PLAY: Record<Verdict, number> = { fit: 0.95, doubt: 0.5, out: 0 };

export interface ProjRow {
  p_play: number; p_start: number; p_60: number; p_goal: number; p_assist: number; p_cs: number; p_dc: number; p_bonus: number;
  p_return: number; p_haul: number; xpts: number; xg: number; xa: number; x_mins: number; p10: number; p50: number; p90: number;
}

export function applyVerdict<T extends ProjRow>(row: T, v: Verdict): T {
  const target = VERDICT_PLAY[v];
  if (target === 0) {
    return { ...row, p_play: 0, p_start: 0, p_60: 0, p_goal: 0, p_assist: 0, p_cs: 0, p_dc: 0, p_bonus: 0, p_return: 0, p_haul: 0,
      xpts: 0, xg: 0, xa: 0, x_mins: 0, p10: 0, p50: 0, p90: 0 };
  }
  if (row.p_play <= 0.01) return row;   // the model had no minutes for him; nothing sensible to scale
  const k = Math.min(target / row.p_play, 1.6);
  const p = (x: number) => Math.min(1, x * k);
  return {
    ...row, p_play: p(row.p_play), p_start: p(row.p_start), p_60: p(row.p_60), p_goal: p(row.p_goal), p_assist: p(row.p_assist),
    p_cs: p(row.p_cs), p_dc: p(row.p_dc), p_bonus: p(row.p_bonus), p_return: p(row.p_return), p_haul: p(row.p_haul),
    xpts: row.xpts * k, xg: row.xg * k, xa: row.xa * k, x_mins: row.x_mins * k,
    p10: k < 1 ? 0 : row.p10, p50: Math.round(row.p50 * Math.min(k, 1)), p90: Math.round(row.p90 * Math.min(k, 1.2)),
  };
}
