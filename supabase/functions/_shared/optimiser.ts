// MiGaffer transfer optimiser: one multi-Gameweek mixed-integer model, solved with HiGHS.
// Used by the daily plan (Node on GitHub Actions) and by what-if planning in the browser (WebAssembly),
// so both always agree. Pure: builds CPLEX-LP text and reads a solution; the caller supplies `solve`.
//
// Per Gameweek t and candidate player i:
//   x[i,t] in squad, y[i,t] starts, c[i,t] captain, b[i,t] bought, s[i,t] sold   (all 0/1)
//   ft[t] free transfers available, h[t] hits, k[t] free transfers left unused   (integers)
// Maximise  sum_t w_t * ( sum_i xp[i,t]*(y + c) + BENCH_W * xp[i,t]*(x - y) )  -  (4 + margin) * sum_t h[t]
//           + FT_VALUE * ft[H+1]                     (saved transfers are worth something at the end)
// subject to squad flow, 2/5/5/3, max 3 per club, valid formation, one captain, budget each week,
// free transfers: h[t] >= n[t] - ft[t], k[t] = ft[t] - n[t] + h[t], ft[t+1] <= k[t] + 1, ft[t+1] <= 5.

export type Pos = 'GKP' | 'DEF' | 'MID' | 'FWD';
export interface OptPlayer { id: number; pos: Pos; team: number; now_cost: number }
export interface OptSquadPick { element: number; selling_price: number }
export interface OptInput {
  squad: OptSquadPick[];
  bank: number;                       // tenths of £m
  freeTransfers: number;              // available now (0..5)
  gws: number[];                      // planning window, first = next deadline
  players: OptPlayer[];
  xp: (id: number, gw: number) => number;
  hitMargin?: number;                 // extra points a hit must earn beyond 4
  maxPerGw?: number;                  // transfers per Gameweek considered (keeps solves fast)
  pool?: Partial<Record<Pos, number>>;// candidates per position (plus your squad)
  // extra constraints for the variants
  noTransfers?: boolean;              // hold: no transfers in the window
  noTransfersFirstGw?: boolean;       // save this week's transfer
  excludeFirstGwSets?: number[][];    // forbid buying exactly these sets in the first Gameweek
  freeAt?: number[];                  // Gameweek indexes with unlimited free transfers (Wildcard; Free Hit = 1-week solve)
  // your rules (Transfers tab): keep = never sell, mustBuy = in the squad from this week, avoid = never in the squad
  keep?: number[]; mustBuy?: number[]; avoid?: number[];
  timeLimit?: number;
}
export interface GwPlan {
  gw: number; buys: number[]; sells: number[]; starters: number[]; bench: number[]; captain: number; vice: number;
  ft: number; hits: number; xpts: number;            // xpts = starting 11 + captain bonus (no decay)
}
export interface OptResult { status: string; objective: number; gws: GwPlan[]; totalXpts: number; hits: number; seconds: number }

const SHAPE: Record<Pos, number> = { GKP: 2, DEF: 5, MID: 5, FWD: 3 };
const MIN_PLAY: Record<Pos, number> = { GKP: 1, DEF: 3, MID: 2, FWD: 1 };
const MAX_PLAY: Record<Pos, number> = { GKP: 1, DEF: 5, MID: 5, FWD: 3 };
const DECAY = 0.9;      // later Gameweeks are less certain
const BENCH_W = 0.08;   // a little value for bench cover (auto-subs)
const FT_VALUE = 1.0;   // value of a free transfer still in hand at the end of the window
const HIT = 4;

export type Solver = (lp: string, options: Record<string, number | string>) => {
  Status: string; ObjectiveValue: number; Columns: Record<string, { Primal: number }>;
};

/** Candidates: your squad, plus the best players per position by expected points over the window. */
export function candidatePool(inp: OptInput): OptPlayer[] {
  const pool = { GKP: 8, DEF: 22, MID: 28, FWD: 14, ...(inp.pool ?? {}) };
  const own = new Set(inp.squad.map((s) => s.element));
  const total = (id: number) => inp.gws.reduce((a, g) => a + inp.xp(id, g), 0);
  const out = new Map<number, OptPlayer>();
  for (const p of inp.players) if (own.has(p.id) || inp.mustBuy?.includes(p.id)) out.set(p.id, p);
  for (const pos of Object.keys(SHAPE) as Pos[]) {
    inp.players.filter((p) => p.pos === pos && !own.has(p.id))
      .map((p) => ({ p, v: total(p.id) })).sort((a, b) => b.v - a.v).slice(0, pool[pos])
      .forEach(({ p }) => out.set(p.id, p));
    // a few cheap enablers per position, so money can be freed up elsewhere
    inp.players.filter((p) => p.pos === pos && !own.has(p.id))
      .map((p) => ({ p, v: total(p.id) / Math.max(40, p.now_cost) })).sort((a, b) => b.v - a.v).slice(0, 4)
      .forEach(({ p }) => out.set(p.id, p));
  }
  return [...out.values()];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
function terms(pairs: [number, string][]): string {
  const parts = pairs.filter(([c]) => c !== 0).map(([c, v]) => `${c >= 0 ? '+' : '-'} ${Math.abs(r3(c))} ${v}`);
  return parts.length ? parts.join(' ') : '0 dummy';
}

export function buildLp(inp: OptInput, cands: OptPlayer[]): string {
  const T = inp.gws.length;
  const own = new Map(inp.squad.map((s) => [s.element, s.selling_price]));
  const margin = inp.hitMargin ?? 2;
  const maxPerGw = inp.maxPerGw ?? 3;
  const ft0 = Math.max(0, Math.min(5, inp.freeTransfers));
  const obj: [number, string][] = [];
  const cons: string[] = [];
  const bins: string[] = [];
  const ints: string[] = [];
  const bounds: string[] = [];
  let n = 0;
  const add = (expr: string, rel: string, rhs: number) => cons.push(` c${n++}: ${expr} ${rel} ${rhs}`);

  cands.forEach((p) => {
    for (let t = 0; t < T; t++) {
      const w = DECAY ** t;
      const xp = inp.xp(p.id, inp.gws[t]);
      const [x, y, c, b, s] = ['x', 'y', 'c', 'b', 's'].map((k) => `${k}_${p.id}_${t}`);
      obj.push([w * xp, y], [w * xp, c], [w * xp * BENCH_W, x], [-w * xp * BENCH_W, y]);
      bins.push(x, y, c, b, s);
      // squad flow
      const prev = t === 0 ? (own.has(p.id) ? 1 : 0) : 0;
      if (t === 0) add(terms([[1, x], [-1, b], [1, s]]), '=', prev);
      else add(terms([[1, x], [-1, `x_${p.id}_${t - 1}`], [-1, b], [1, s]]), '=', 0);
      add(terms([[1, b], [1, s]]), '<=', 1);
      add(terms([[1, y], [-1, x]]), '<=', 0);
      add(terms([[1, c], [-1, y]]), '<=', 0);
      if (t === 0 && own.has(p.id)) add(terms([[1, b]]), '=', 0);       // can't buy who you own
      if (t === 0 && !own.has(p.id)) add(terms([[1, s]]), '=', 0);      // can't sell who you don't own
      if (inp.keep?.includes(p.id) && own.has(p.id)) add(terms([[1, s]]), '=', 0);
      if (inp.avoid?.includes(p.id)) add(terms([[1, x]]), '=', 0);
      if (t === 0 && inp.mustBuy?.includes(p.id)) add(terms([[1, x]]), '=', 1);
    }
  });
  for (let t = 0; t < T; t++) {
    // shape, clubs, formation, captain
    for (const pos of Object.keys(SHAPE) as Pos[]) {
      const ps = cands.filter((p) => p.pos === pos);
      add(terms(ps.map((p) => [1, `x_${p.id}_${t}`])), '=', SHAPE[pos]);
      add(terms(ps.map((p) => [1, `y_${p.id}_${t}`])), '>=', MIN_PLAY[pos]);
      add(terms(ps.map((p) => [1, `y_${p.id}_${t}`])), '<=', MAX_PLAY[pos]);
    }
    for (const team of new Set(cands.map((p) => p.team))) {
      add(terms(cands.filter((p) => p.team === team).map((p) => [1, `x_${p.id}_${t}`])), '<=', 3);
    }
    add(terms(cands.map((p) => [1, `y_${p.id}_${t}`])), '=', 11);
    add(terms(cands.map((p) => [1, `c_${p.id}_${t}`])), '=', 1);
    // budget: money spent so far <= bank + money raised so far
    const money: [number, string][] = [];
    for (let u = 0; u <= t; u++) {
      for (const p of cands) {
        money.push([p.now_cost, `b_${p.id}_${u}`]);
        money.push([-(own.get(p.id) ?? p.now_cost), `s_${p.id}_${u}`]);
      }
    }
    add(terms(money), '<=', inp.bank);
    // transfers and free transfers
    const nT: [number, string][] = cands.map((p) => [1, `b_${p.id}_${t}`]);
    if (inp.noTransfers || (t === 0 && inp.noTransfersFirstGw)) add(terms(nT), '=', 0);
    if (inp.freeAt?.includes(t)) {
      // Wildcard / Free Hit week: any number of transfers, no hits, saved free transfers are kept.
      add(terms(nT), '<=', 15);
      add(terms([[1, `h_${t}`]]), '=', 0);
      add(terms([[1, `k_${t}`], [-1, `ft_${t}`]]), '=', 0);
    } else {
      add(terms(nT), '<=', maxPerGw);
      add(terms([...nT, [-1, `ft_${t}`], [-1, `h_${t}`]]), '<=', 0);                 // h >= n - ft
      add(terms([[1, `k_${t}`], [-1, `ft_${t}`], ...nT, [-1, `h_${t}`]]), '=', 0);     // k = ft - n + h
    }
    if (inp.freeAt?.includes(t)) {
      add(terms([[1, `ft_${t + 1}`], [-1, `k_${t}`]]), '=', 0);   // chip week: kept, no weekly +1
    } else {
      // ft[t+1] = min(5, k[t] + 1) exactly: z[t] = 1 when the cap of 5 binds.
      add(terms([[1, `ft_${t + 1}`], [-1, `k_${t}`]]), '<=', 1);
      add(terms([[1, `ft_${t + 1}`], [-1, `k_${t}`], [5, `z_${t}`]]), '>=', 1);
      add(terms([[1, `ft_${t + 1}`], [-5, `z_${t}`]]), '>=', 0);
      bins.push(`z_${t}`);
    }
    ints.push(`h_${t}`, `k_${t}`, `ft_${t}`);
    bounds.push(` 0 <= h_${t} <= ${inp.freeAt?.includes(t) ? 0 : maxPerGw}`, ` 0 <= k_${t} <= 5`, ` 0 <= ft_${t} <= 5`);
    obj.push([-(HIT + margin), `h_${t}`]);
  }
  add(terms([[1, 'ft_0']]), '=', ft0);
  ints.push(`ft_${T}`);
  bounds.push(` 1 <= ft_${T} <= 5`);
  obj.push([FT_VALUE, `ft_${T}`]);
  for (const set of inp.excludeFirstGwSets ?? []) {
    if (set.length) add(terms(set.map((id) => [1, `b_${id}_0`])), '<=', set.length - 1);
  }
  return ['Maximize', ` obj: ${terms(obj)}`, 'Subject To', ...cons, 'Bounds', ...bounds, ' dummy = 0',
    'General', ` ${ints.join(' ')}`, 'Binary', ` ${bins.join(' ')}`, 'End'].join('\n');
}

export function optimise(inp: OptInput, solve: Solver, cands = candidatePool(inp)): OptResult {
  const t0 = Date.now();
  const lp = buildLp(inp, cands);
  const sol = solve(lp, { time_limit: inp.timeLimit ?? 20, mip_rel_gap: 0.002, presolve: 'on' });
  const ok = sol.Status === 'Optimal' || sol.Status === 'Time limit reached';
  const v = (name: string) => sol.Columns[name]?.Primal ?? 0;
  const gws: GwPlan[] = [];
  let total = 0, hits = 0;
  if (ok) {
    inp.gws.forEach((gw, t) => {
      const inSquad = cands.filter((p) => v(`x_${p.id}_${t}`) > 0.5);
      const starters = inSquad.filter((p) => v(`y_${p.id}_${t}`) > 0.5);
      const captain = starters.find((p) => v(`c_${p.id}_${t}`) > 0.5)?.id ?? starters[0]?.id;
      const byXp = [...starters].sort((a, b) => inp.xp(b.id, gw) - inp.xp(a.id, gw));
      const vice = byXp.find((p) => p.id !== captain)?.id ?? 0;
      const bench = inSquad.filter((p) => v(`y_${p.id}_${t}`) < 0.5);
      const gk = bench.filter((p) => p.pos === 'GKP');
      const out = bench.filter((p) => p.pos !== 'GKP').sort((a, b) => inp.xp(b.id, gw) - inp.xp(a.id, gw));
      const xpts = starters.reduce((s, p) => s + inp.xp(p.id, gw), 0) + inp.xp(captain, gw);
      const h = Math.abs(Math.round(v(`h_${t}`)));
      total += xpts; hits += h;
      gws.push({
        gw, buys: cands.filter((p) => v(`b_${p.id}_${t}`) > 0.5).map((p) => p.id),
        sells: cands.filter((p) => v(`s_${p.id}_${t}`) > 0.5).map((p) => p.id),
        starters: starters.map((p) => p.id), bench: [...gk, ...out].map((p) => p.id), captain, vice,
        ft: Math.abs(Math.round(v(`ft_${t}`))), hits: h, xpts,
      });
    });
  }
  return { status: sol.Status, objective: sol.ObjectiveValue, gws, totalXpts: total, hits, seconds: (Date.now() - t0) / 1000 };
}
