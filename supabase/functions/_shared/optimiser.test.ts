import { beforeAll, describe, expect, it } from 'vitest';
import highsLoader from 'highs';
import { optimise, type OptInput, type OptPlayer, type Pos, type Solver } from './optimiser.ts';

let solve: Solver;
beforeAll(async () => {
  // In Node the loader needs to be told where the .wasm file is.
  const wasm = new URL('../../../web/node_modules/highs/build/highs.wasm', import.meta.url);
  const h = await highsLoader({ locateFile: () => decodeURIComponent(wasm.pathname).replace(/^\/([A-Za-z]:)/, '$1') });
  solve = (lp, o) => h.solve(lp, o) as unknown as ReturnType<Solver>;
});

// Small league: 6 teams; squad = ids 1..15 (2/5/5/3), all at 5.0m and 2 pts a week; spares 101+.
const SHAPE: Pos[] = ['GKP', 'GKP', 'DEF', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD'];
function league(extra: OptPlayer[] = []): OptPlayer[] {
  const base = SHAPE.map((pos, i) => ({ id: i + 1, pos, team: (i % 6) + 1, now_cost: 50 }));
  const spares: OptPlayer[] = [];
  (['GKP', 'DEF', 'MID', 'FWD'] as Pos[]).forEach((pos, k) => {
    for (let j = 0; j < 3; j++) spares.push({ id: 100 + k * 10 + j, pos, team: 6, now_cost: 45 });
  });
  return [...base, ...spares, ...extra];
}
const squad = SHAPE.map((_, i) => ({ element: i + 1, selling_price: 50 }));
const flat = (special: Record<number, number> = {}) => (id: number) => special[id] ?? (id < 100 ? 2 : 1);
const base = (over: Partial<OptInput> = {}): OptInput => ({
  squad, bank: 0, freeTransfers: 1, gws: [1, 2, 3], players: league(), xp: flat(), hitMargin: 2, ...over,
});

describe('optimiser (HiGHS)', () => {
  it('holds when nothing is better, and banks free transfers up to 5', () => {
    const r = optimise(base({ freeTransfers: 4, gws: [1, 2, 3] }), solve);
    expect(r.status).toBe('Optimal');
    expect(r.gws.every((g) => g.buys.length === 0)).toBe(true);
    expect(r.gws.map((g) => g.ft)).toEqual([4, 5, 5]);
  });

  it('buys a clearly better player with a free transfer, within budget', () => {
    const star: OptPlayer = { id: 200, pos: 'MID', team: 5, now_cost: 50 };
    const r = optimise(base({ players: league([star]), xp: (id) => (id === 200 ? 9 : flat()(id)) }), solve);
    expect(r.gws[0].buys).toEqual([200]);
    expect(r.gws[0].hits).toBe(0);
    expect(r.gws[0].captain).toBe(200);
  });

  it('cannot afford a player the bank and selling price do not cover', () => {
    const dear: OptPlayer = { id: 201, pos: 'MID', team: 5, now_cost: 60 };
    // One transfer only: selling a 5.0m player + 0.5m in the bank can't buy a 6.0m player.
    const r = optimise(base({ players: league([dear]), xp: (id) => (id === 201 ? 9 : flat()(id)), bank: 5, maxPerGw: 1 }), solve);
    expect(r.gws[0].buys).not.toContain(201);
    // With a second transfer allowed it may fund him by downgrading someone else (and that is fine).
  });

  it('keeps 3 per club', () => {
    // three team-1 players already in the squad are 1, 7, 13; a 4th from team 1 must cost one of them.
    const t1: OptPlayer = { id: 202, pos: 'DEF', team: 1, now_cost: 50 };
    const r = optimise(base({ players: league([t1]), xp: (id) => (id === 202 ? 6 : flat()(id)), freeTransfers: 1 }), solve);
    const final = new Set(squad.map((s) => s.element));
    r.gws[0].sells.forEach((s) => final.delete(s));
    r.gws[0].buys.forEach((b) => final.add(b));
    const team1 = [...final].filter((id) => league([t1]).find((p) => p.id === id)?.team === 1);
    expect(team1.length).toBeLessThanOrEqual(3);
  });

  it('takes a hit only when the gain beats 4 + margin', () => {
    const a: OptPlayer = { id: 210, pos: 'FWD', team: 5, now_cost: 50 };
    const b: OptPlayer = { id: 211, pos: 'FWD', team: 4, now_cost: 50 };
    // One Gameweek, so waiting for next week's free transfer isn't an option.
    const small = optimise(base({ players: league([a, b]), xp: (id) => (id === 210 || id === 211 ? 7 : flat()(id)), gws: [1] }), solve);
    expect(small.hits).toBe(0);                    // second move gains 5 < 4 + 2
    const big = optimise(base({ players: league([a, b]), xp: (id) => (id === 210 || id === 211 ? 9 : flat()(id)), gws: [1] }), solve);
    expect(big.gws[0].buys.sort()).toEqual([210, 211]); // second move gains 7 > 6
    expect(big.gws[0].hits).toBe(1);
  });

  it('a Wildcard week allows many transfers with no hits', () => {
    const stars: OptPlayer[] = [220, 221, 222].map((id, k) => ({ id, pos: 'MID' as Pos, team: 3 + k, now_cost: 50 }));
    const r = optimise(base({ players: league(stars), xp: (id) => (id >= 220 ? 8 : flat()(id)), gws: [1], freeAt: [0], freeTransfers: 1 }), solve);
    expect(r.gws[0].buys.filter((id) => id >= 220).length).toBe(3);
    expect(r.hits).toBe(0);
  });

  it('prefers next week\'s free transfer to a hit now when the gain allows', () => {
    const a: OptPlayer = { id: 210, pos: 'FWD', team: 5, now_cost: 50 };
    const b: OptPlayer = { id: 211, pos: 'FWD', team: 4, now_cost: 50 };
    const r = optimise(base({ players: league([a, b]), xp: (id) => (id === 210 || id === 211 ? 6 : flat()(id)), gws: [1, 2, 3] }), solve);
    expect(r.hits).toBe(0);
    expect(r.gws[0].buys.length + r.gws[1].buys.length).toBe(2);
  });
  it('your rules: avoid a star, keep a player, force a buy', () => {
    const star: OptPlayer = { id: 200, pos: 'MID', team: 5, now_cost: 50 };
    const other: OptPlayer = { id: 201, pos: 'MID', team: 4, now_cost: 50 };
    const xp = (id: number) => (id === 200 ? 9 : id === 201 ? 5 : flat()(id));
    const free = optimise(base({ players: league([star, other]), xp }), solve);
    expect(free.gws[0].buys).toEqual([200]);
    const avoid = optimise(base({ players: league([star, other]), xp, avoid: [200] }), solve);
    expect(avoid.gws.flatMap((g) => g.buys)).not.toContain(200);
    expect(avoid.gws[0].buys).toEqual([201]);
    // keep the player the free solve sold
    const sold = free.gws[0].sells[0];
    const keep = optimise(base({ players: league([star, other]), xp, keep: [sold] }), solve);
    expect(keep.gws.flatMap((g) => g.sells)).not.toContain(sold);
    const must = optimise(base({ players: league([star, other]), xp, mustBuy: [201] }), solve);
    expect(must.gws[0].buys).toContain(201);
  });
});
