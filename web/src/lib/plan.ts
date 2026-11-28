// Fixture helpers and the early (provisional) chip planner.
// Until Phase 3's projections exist, points per match = the player's season points per team match,
// scaled by availability and by how many matches the team has that Gameweek. Labelled "provisional" in the UI.
import type { Pos, Squad, ChipDef } from '@shared/squad.ts';
import type { Fixture, GwEvent, Player } from './types';

export function fixturesByTeam(fixtures: Fixture[], gw: number): Map<number, Fixture[]> {
  const m = new Map<number, Fixture[]>();
  for (const f of fixtures) {
    if (f.event !== gw) continue;
    for (const t of [f.team_h, f.team_a]) m.set(t, [...(m.get(t) ?? []), f]);
  }
  return m;
}

export interface GwShape { gw: number; blank: number[]; double: number[]; nFixtures: number }
/** Blank (no match) and double (2+ matches) Gameweeks per team, straight from the fixture list. */
export function gwShapes(fixtures: Fixture[], teamIds: number[], gws: number[]): GwShape[] {
  return gws.map((gw) => {
    const by = fixturesByTeam(fixtures, gw);
    return {
      gw,
      blank: teamIds.filter((t) => !by.has(t)),
      double: teamIds.filter((t) => (by.get(t)?.length ?? 0) >= 2),
      nFixtures: fixtures.filter((f) => f.event === gw).length,
    };
  });
}

/** Chance of playing in the coming Gameweek (0–1), from FPL's flag and status. */
export function chanceNext(p: Player): number {
  if (p.chance_next !== null && p.chance_next !== undefined) return p.chance_next / 100;
  return ({ a: 1, d: 0.5, i: 0, s: 0, u: 0, n: 0 } as Record<string, number>)[p.status] ?? 1;
}

/** Availability further ahead: injured players may be back, unavailable/loaned players won't. */
function chanceLater(p: Player): number {
  return ({ a: 1, d: 0.8, i: 0.4, s: 0.6, u: 0, n: 0 } as Record<string, number>)[p.status] ?? 1;
}

export interface TeamRates { scored: Map<number, number>; conceded: Map<number, number>; avg: number }

/** Goals scored / conceded per match this season, from finished fixtures (stop-gap until MiPred's model). */
export function teamRates(fixtures: Fixture[]): TeamRates {
  const g = new Map<number, { f: number; a: number; n: number }>();
  let goals = 0, n = 0;
  for (const f of fixtures) {
    if (!f.finished || f.team_h_score === null || f.team_a_score === null) continue;
    for (const [t, gf, ga] of [[f.team_h, f.team_h_score, f.team_a_score], [f.team_a, f.team_a_score, f.team_h_score]] as const) {
      const r = g.get(t) ?? { f: 0, a: 0, n: 0 };
      r.f += gf; r.a += ga; r.n += 1; g.set(t, r);
    }
    goals += f.team_h_score + f.team_a_score; n += 2;
  }
  const avg = n ? goals / n : 1.4;
  // Shrink towards the average (worth 5 average matches) so early-season numbers don't swing wildly.
  const shrink = (x: number, m: number) => (x + 5 * avg) / (m + 5);
  return {
    scored: new Map([...g].map(([t, r]) => [t, shrink(r.f, r.n)])),
    conceded: new Map([...g].map(([t, r]) => [t, shrink(r.a, r.n)])),
    avg,
  };
}

/** How kind one fixture is: >1 easier than average. Attackers care about the opponent's defence,
 *  defenders and keepers about the opponent's attack. Half-weighted, clamped to 0.7–1.4. */
function fixtureFactor(p: Player, f: Fixture, rates?: TeamRates): number {
  if (!rates) return 1;
  const opp = f.team_h === p.team ? f.team_a : f.team_h;
  const home = f.team_h === p.team ? 1.05 : 0.95;
  const raw = p.pos === 'MID' || p.pos === 'FWD'
    ? (rates.conceded.get(opp) ?? rates.avg) / rates.avg
    : rates.avg / (rates.scored.get(opp) ?? rates.avg);
  return Math.min(1.4, Math.max(0.7, (1 + raw) / 2 * home));
}

/** Provisional expected points for a player in Gameweek `gw`. */
export function provisionalPoints(p: Player, gw: number, nextGw: number, teamFix: Map<number, Fixture[]>, teamMatchesPlayed: Map<number, number>, rates?: TeamRates): number {
  const fx = teamFix.get(p.team) ?? [];
  if (!fx.length) return 0;
  const played = Math.max(1, teamMatchesPlayed.get(p.team) ?? 1);
  const perMatch = Math.max(0, p.total_points / played);
  const avail = gw === nextGw ? chanceNext(p) : chanceLater(p);
  return fx.reduce((s, f) => s + perMatch * fixtureFactor(p, f, rates), 0) * avail;
}

export function teamMatchesPlayed(fixtures: Fixture[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const f of fixtures) if (f.finished) for (const t of [f.team_h, f.team_a]) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

const MIN_PLAY: Record<Pos, number> = { GKP: 1, DEF: 3, MID: 2, FWD: 1 };
const MAX_PLAY: Record<Pos, number> = { GKP: 1, DEF: 5, MID: 5, FWD: 3 };

/** Best valid starting 11 from a list of (pos, points). Returns the chosen indexes and total. */
export function bestXI<T extends { pos: Pos; pts: number }>(cands: T[]): { xi: T[]; total: number } {
  const sorted = [...cands].sort((a, b) => b.pts - a.pts);
  const xi: T[] = [];
  const cnt: Record<Pos, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  // 1) minimums first
  for (const pos of ['GKP', 'DEF', 'MID', 'FWD'] as Pos[]) {
    for (const c of sorted) if (c.pos === pos && cnt[pos] < MIN_PLAY[pos] && !xi.includes(c)) { xi.push(c); cnt[pos]++; }
  }
  // 2) fill to 11 with the best remaining that respect maximums
  for (const c of sorted) {
    if (xi.length >= 11) break;
    if (xi.includes(c) || cnt[c.pos] >= MAX_PLAY[c.pos]) continue;
    xi.push(c); cnt[c.pos]++;
  }
  return { xi, total: xi.reduce((s, c) => s + c.pts, 0) };
}

const CHIP_ORDER = ['wildcard', 'freehit', 'bboost', '3xc'];

/** FPL's official price predictor, in words. projected_percent is progress towards a change by the
 *  next price update (±100% = change); negative = fall. Thresholds get calibrated in Phase 5. */
export function priceOutlook(p: Player): string | null {
  const t = p.price_change_projections?.find((x) => x.offset === 0);
  if (!t) return null;
  const pct = Number(t.projected_percent);
  const dir = pct >= 0 ? 'rise' : 'fall';
  const a = Math.abs(pct);
  if (a >= 100) return `Expected to ${dir} tonight`;
  if (a >= 80) return `Likely to ${dir} tonight`;
  if (a >= 60) return `Could ${dir} tonight`;
  return 'No price change expected tonight';
}

export interface ChipOption { gw: number; value: number; note: string }
export interface ChipAdvice { chip: ChipDef; options: ChipOption[]; best?: ChipOption; runnerUp?: ChipOption; lastGw: number; deadline?: string; needsProjections?: boolean }

/** projected(id, gw): the model's expected points when it has them (next 6 Gameweeks), else undefined. */
export function chipPlan(sq: Squad, players: Map<number, Player>, fixtures: Fixture[], events: GwEvent[], teamShort: Map<number, string>,
  projected?: (id: number, gw: number) => number | undefined): ChipAdvice[] {
  const nextGw = sq.gw;
  const tmp = teamMatchesPlayed(fixtures);
  const rates = teamRates(fixtures);
  const deadlineOf = new Map(events.map((e) => [e.id, e.deadline_utc]));
  const allPlayers = [...players.values()];
  const budget = sq.bank + sq.picks.reduce((s, p) => s + p.selling_price, 0);

  const chips = [...sq.chips_left].sort((a, b) => a.stop_event - b.stop_event || CHIP_ORDER.indexOf(a.name) - CHIP_ORDER.indexOf(b.name));
  return chips.map((chip) => {
    const options: ChipOption[] = [];
    if (chip.name === 'wildcard') {
      return { chip, options, lastGw: chip.stop_event, deadline: deadlineOf.get(chip.stop_event), needsProjections: true };
    }
    for (let gw = Math.max(nextGw, chip.start_event); gw <= chip.stop_event; gw++) {
      const tf = fixturesByTeam(fixtures, gw);
      const pts = (id: number) => {
        const v = projected?.(id, gw);
        if (v !== undefined) return v;
        const p = players.get(id);
        return p ? provisionalPoints(p, gw, nextGw, tf, tmp, rates) : 0;
      };
      const mine = sq.picks.map((pk) => ({ id: pk.element, pos: players.get(pk.element)?.pos ?? 'MID' as Pos, pts: pts(pk.element), position: pk.position }));
      const doubles = [...tf.entries()].filter(([, f]) => f.length >= 2).map(([t]) => teamShort.get(t) ?? t);
      const blanks = tf.size ? [...teamShort.keys()].filter((t) => !tf.has(t)).map((t) => teamShort.get(t)) : [];
      const shape = [doubles.length ? `double for ${doubles.join(', ')}` : '', blanks.length && tf.size ? `blank for ${blanks.join(', ')}` : ''].filter(Boolean).join('; ');
      if (chip.name === 'bboost') {
        const { xi } = bestXI(mine);
        const bench = mine.filter((m) => !xi.includes(m));
        const v = bench.reduce((s, m) => s + m.pts, 0);
        options.push({ gw, value: v, note: `Bench would add ${v.toFixed(1)} pts${shape ? ` (${shape})` : ''}` });
      } else if (chip.name === '3xc') {
        const { xi } = bestXI(mine);
        const top = [...xi].sort((a, b) => b.pts - a.pts)[0];
        const name = top ? players.get(top.id)?.web_name : '';
        options.push({ gw, value: top?.pts ?? 0, note: `${name}: +${(top?.pts ?? 0).toFixed(1)} pts${shape ? ` (${shape})` : ''}` });
      } else if (chip.name === 'freehit') {
        const mineXI = bestXI(mine).total;
        const fh = freeHitXI(allPlayers.map((p) => ({ id: p.id, pos: p.pos, team: p.team, cost: p.now_cost, pts: pts(p.id) })), budget);
        const v = Math.max(0, fh - mineXI); // your own team is always a valid Free Hit team
        options.push({ gw, value: v, note: `One-week team +${v.toFixed(1)} pts over yours${shape ? ` (${shape})` : ''}` });
      }
    }
    const ranked = [...options].sort((a, b) => b.value - a.value);
    return { chip, options, best: ranked[0], runnerUp: ranked[1], lastGw: chip.stop_event, deadline: deadlineOf.get(chip.stop_event) };
  });
}

/** Greedy best one-week 11 within budget (leaves room for the cheapest possible bench). Provisional. */
export function freeHitXI(cands: { id: number; pos: Pos; team: number; cost: number; pts: number }[], budget: number): number {
  const pos = cands.filter((c) => c.pts > 0);
  return Math.max(
    greedyXI([...pos].sort((a, b) => b.pts - a.pts), budget),
    greedyXI([...pos].sort((a, b) => b.pts / Math.sqrt(b.cost) - a.pts / Math.sqrt(a.cost)), budget),
  );
}

function greedyXI(sorted: { id: number; pos: Pos; team: number; cost: number; pts: number }[], budget: number): number {
  const benchReserve = 40 + 40 + 40 + 45; // one GKP + three cheapest outfielders, roughly
  let left = budget - benchReserve;
  const perTeam = new Map<number, number>();
  const picked: typeof sorted = [];
  const cnt: Record<Pos, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  const need = (): number => Object.entries(MIN_PLAY).reduce((s, [p, n]) => s + Math.max(0, n - cnt[p as Pos]), 0);
  for (const c of sorted) {
    if (picked.length >= 11) break;
    if (cnt[c.pos] >= MAX_PLAY[c.pos] || (perTeam.get(c.team) ?? 0) >= 3) continue;
    const slotsLeft = 11 - picked.length - 1;
    const stillNeeded = need() - (cnt[c.pos] < MIN_PLAY[c.pos] ? 1 : 0);
    if (slotsLeft < stillNeeded) continue;
    if (c.cost > left - slotsLeft * 40) continue;
    picked.push(c); cnt[c.pos]++; perTeam.set(c.team, (perTeam.get(c.team) ?? 0) + 1); left -= c.cost;
  }
  return picked.reduce((s, c) => s + c.pts, 0);
}
