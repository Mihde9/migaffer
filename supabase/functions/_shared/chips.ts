// Chip planner: the value of each chip you still have, in every Gameweek it can be played, from the
// same optimiser as the transfer advice. Shared by the daily job and the app.
//   Bench Boost  = your bench's expected points that week (squad as planned for that week)
//   Triple Capt. = your captain's expected points (the extra third)
//   Free Hit     = best one-week team within your budget, minus your planned team that week
//   Wildcard     = points gained over 5 Gameweeks from a full rebuild that week, against not using it
import { optimise, type OptInput, type Solver } from './optimiser.ts';

export interface ChipDefLite { name: string; start_event: number; stop_event: number }
export interface ChipValue { gw: number; value: number; note: string }
export interface ChipAdvice {
  name: string; half: 1 | 2; start: number; stop: number;
  values: ChipValue[];                   // within the projection window
  best?: ChipValue; runnerUp?: ChipValue;
  verdict: 'play-now' | 'plan' | 'hold' | 'use-or-lose';
  reason: string;
  beyondWindow: boolean;                 // the chip can also be played after the projection window
}
export interface ChipsPlan {
  version: 1; made_at: string; gws: number[]; seconds: number;
  chips: ChipAdvice[];
  schedule: { name: string; half: 1 | 2; gw: number; value: number }[];   // one chip per Gameweek
  firstHalf?: { deadlineGw: number; chipsLeft: number; gwsLeft: number; message: string };
}

const NAMES: Record<string, string> = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
// Below these, a chip is usually worth saving for a better week (a double Gameweek, a blank, injuries).
const WORTH: Record<string, number> = { wildcard: 10, freehit: 8, bboost: 10, '3xc': 7 };
const f1 = (v: number) => v.toFixed(1);

export function chipsPlan(base: OptInput, chipsLeft: ChipDefLite[], solve: Solver, shapes: Map<number, string> = new Map(), now = new Date()): ChipsPlan {
  const t0 = Date.now();
  const gws = base.gws;
  const plan = optimise({ ...base, timeLimit: 15 }, solve);
  if (!plan.gws.length) throw new Error(`Chip planner: base plan failed (${plan.status})`);
  const idx = new Map(gws.map((g, t) => [g, t]));
  const name = (n: string) => NAMES[n] ?? n;
  const out: ChipAdvice[] = [];

  for (const chip of chipsLeft) {
    const half: 1 | 2 = chip.stop_event <= 19 ? 1 : 2;
    const inRange = gws.filter((g) => g >= chip.start_event && g <= chip.stop_event);
    const values: ChipValue[] = [];
    for (const g of inRange) {
      const t = idx.get(g)!;
      const pg = plan.gws[t];
      const shape = shapes.get(g) ? ` (${shapes.get(g)})` : '';
      if (chip.name === 'bboost') {
        const v = pg.bench.reduce((a, id) => a + base.xp(id, g), 0);
        values.push({ gw: g, value: v, note: `bench of your planned squad would add ${f1(v)}${shape}` });
      } else if (chip.name === '3xc') {
        const v = base.xp(pg.captain, g);
        values.push({ gw: g, value: v, note: `captain gets an extra ${f1(v)}${shape}` });
      } else if (chip.name === 'freehit') {
        const fh = optimise({ ...base, gws: [g], freeAt: [0], timeLimit: 10 }, solve);
        const v = fh.gws.length ? Math.max(0, fh.gws[0].xpts - pg.xpts) : 0;
        values.push({ gw: g, value: v, note: `one-week team scores ${f1(v)} more than your planned team${shape}` });
      } else if (chip.name === 'wildcard') {
        const win = gws.slice(t, t + 5);
        const normal = optimise({ ...base, gws: win, timeLimit: 10 }, solve);
        const wc = optimise({ ...base, gws: win, freeAt: [0], timeLimit: 12 }, solve);
        const v = wc.gws.length && normal.gws.length ? (wc.totalXpts - 4 * wc.hits) - (normal.totalXpts - 4 * normal.hits) : 0;
        const span = win.length > 1 ? `GW${win[0]}–${win[win.length - 1]}` : `GW${win[0]} (more weeks come into range daily)`;
        values.push({ gw: g, value: Math.max(0, v), note: `rebuild gains ${f1(Math.max(0, v))} over ${span}${shape}` });
      }
    }
    // Ties (within 0.05) go to the later week: waiting keeps the option open if news changes.
    const ranked = [...values].sort((a, b) => (Math.abs(b.value - a.value) < 0.05 ? b.gw - a.gw : b.value - a.value));
    const best = ranked[0], runnerUp = ranked[1];
    const beyondWindow = chip.stop_event > gws[gws.length - 1];
    const lastChance = !beyondWindow;   // every remaining Gameweek for this chip is inside the window
    let verdict: ChipAdvice['verdict'] = 'hold';
    let reason = '';
    if (!best) {
      reason = `${name(chip.name)} can't be played in the projection window yet.`;
    } else if (best.value >= WORTH[chip.name]) {
      verdict = best.gw === gws[0] ? 'play-now' : 'plan';
      reason = `${name(chip.name)} is worth about ${f1(best.value)} points in GW${best.gw}: ${best.note}.`;
    } else if (lastChance) {
      // Weak everywhere but it expires: only say "play now" in its final week; otherwise keep watching
      // (a double or blank Gameweek may still be announced) and fall back to the best week found.
      const finalWeek = gws[0] === chip.stop_event;
      verdict = finalWeek ? 'play-now' : 'use-or-lose';
      reason = `No week reaches the usual bar (${WORTH[chip.name]}+), but this chip is lost after the GW${chip.stop_event} deadline. `
        + (finalWeek ? `This is the last week: play it now (${f1(best.value)}).` : `Best so far: GW${best.gw} (${f1(best.value)})${runnerUp ? `, then GW${runnerUp.gw} (${f1(runnerUp.value)})` : ''}. MiGaffer re-checks every day.`);
    } else {
      reason = `Best in the next ${gws.length} Gameweeks is GW${best.gw} (${f1(best.value)}), below the usual bar of ${WORTH[chip.name]}. Hold it for a double or blank Gameweek.`;
    }
    out.push({ name: chip.name, half, start: chip.start_event, stop: chip.stop_event, values, best, runnerUp, verdict, reason, beyondWindow });
  }

  // One chip per Gameweek: choose the combination with the most total value among chips worth playing now.
  const candidates = out.filter((c) => c.verdict !== 'hold' && c.values.length);
  let bestSet: { name: string; half: 1 | 2; gw: number; value: number }[] = [];
  let bestTotal = -1;
  const recur = (i: number, used: Set<number>, acc: typeof bestSet, total: number) => {
    if (i === candidates.length) { if (total > bestTotal) { bestTotal = total; bestSet = [...acc]; } return; }
    const c = candidates[i];
    for (const v of c.values) {
      if (used.has(v.gw)) continue;
      used.add(v.gw); acc.push({ name: c.name, half: c.half, gw: v.gw, value: v.value });
      recur(i + 1, used, acc, total + v.value + v.gw * 1e-4);   // tiny nudge: equal totals favour later weeks
      acc.pop(); used.delete(v.gw);
    }
  };
  recur(0, new Set(), [], 0);
  // Re-point each chip's recommendation to its slot in the combined schedule.
  for (const s of bestSet) {
    const c = out.find((x) => x.name === s.name && x.half === s.half)!;
    if (c.best && c.best.gw !== s.gw) {
      const v = c.values.find((x) => x.gw === s.gw)!;
      c.reason += ` Scheduled for GW${s.gw} (${f1(v.value)}) so it doesn't clash with another chip.`;
      c.runnerUp = c.best; c.best = v;
      if (c.verdict === 'play-now' && s.gw !== gws[0]) c.verdict = 'plan';
    }
  }

  const fh = out.filter((c) => c.half === 1);
  let firstHalf: ChipsPlan['firstHalf'];
  if (fh.length && gws[0] <= 19) {
    const gwsLeft = 19 - gws[0] + 1;
    firstHalf = {
      deadlineGw: 19, chipsLeft: fh.length, gwsLeft,
      message: fh.length > gwsLeft
        ? `${fh.length} first-half chips but only ${gwsLeft} Gameweeks left: some will be lost unless you play one each week.`
        : `${fh.length} first-half chip${fh.length > 1 ? 's' : ''} left and ${gwsLeft} Gameweeks to play ${fh.length > 1 ? 'them' : 'it'} before they expire at the GW19 deadline.`,
    };
  }
  // First-half chips first (they expire soonest), then in the usual order.
  const order = ['wildcard', 'freehit', 'bboost', '3xc'];
  out.sort((a, b) => a.half - b.half || order.indexOf(a.name) - order.indexOf(b.name));
  return { version: 1, made_at: now.toISOString(), gws, seconds: (Date.now() - t0) / 1000, chips: out, schedule: bestSet.sort((a, b) => a.gw - b.gw), firstHalf };
}
