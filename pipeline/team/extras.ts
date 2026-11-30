// Daily extras (GitHub Actions): rivals & mini-leagues, transfer review, rate my team.
//   node --experimental-strip-types pipeline/team/extras.ts
// Rivals' squads are public only after a deadline and don't change during a Gameweek, so each rival's
// picks are fetched once per Gameweek (cached in fpl.meta) to keep FPL requests low.
import { createRequire } from 'node:module';
import { optimise, type Pos } from '../../supabase/functions/_shared/optimiser.ts';
import { all, db, setMeta } from './supa.ts';

const require = createRequire(import.meta.url);
const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
const MAX_RIVALS = 40;
let last = 0;
async function fpl<T>(path: string): Promise<T> {
  let delay = 3000;
  for (let i = 0; i < 4; i++) {
    const wait = 1500 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA } });
    if (r.ok) return (await r.json()) as T;
    if ([429, 500, 502, 503, 504].includes(r.status) && i < 3) { await new Promise((res) => setTimeout(res, delay)); delay *= 2; continue; }
    throw new Error(`FPL ${r.status} for ${path}`);
  }
  throw new Error(`FPL ${path} failed`);
}
const meta = async <T>(key: string): Promise<T | undefined> => (await db<{ value: T }[]>('GET', `meta?select=value&key=eq.${key}`))[0]?.value;

interface RivalPicks { entry: number; gw: number; picks: number[]; captain: number; vice: number; chip: string | null; chips_used: { name: string; event: number }[]; event_points: number; total: number }

async function rivals(teamId: number, leagueIds: number[], currentEvent: number, myPicks: number[]) {
  if (!leagueIds.length) return;
  const leagues: { id: number; name: string; standings: { entry: number; entry_name: string; player_name: string; rank: number; last_rank: number; total: number; event_total: number }[] }[] = [];
  for (const id of leagueIds) {
    try {
      const s = await fpl<{ league: { name: string }; standings: { results: { entry: number; entry_name: string; player_name: string; rank: number; last_rank: number; total: number; event_total: number }[] } }>(`leagues-classic/${id}/standings/`);
      leagues.push({ id, name: s.league.name, standings: s.standings.results.slice(0, 50) });
    } catch (e) { console.warn(`league ${id}: ${(e as Error).message}`); }
  }
  // Rivals: everyone in your leagues (top of each table first), excluding you.
  const entries = [...new Set(leagues.flatMap((l) => l.standings.map((r) => r.entry)))].filter((e) => e !== teamId).slice(0, MAX_RIVALS);
  const cache = (await meta<Record<string, RivalPicks>>('rival_picks')) ?? {};
  for (const entry of entries) {
    const c = cache[entry];
    if (c && c.gw === currentEvent) continue;   // already have this Gameweek's squad
    try {
      const p = await fpl<{ picks: { element: number; is_captain: boolean; is_vice_captain: boolean }[]; active_chip: string | null; entry_history: { points: number; total_points: number } }>(`entry/${entry}/event/${currentEvent}/picks/`);
      const h = await fpl<{ chips: { name: string; event: number }[] }>(`entry/${entry}/history/`);
      cache[entry] = { entry, gw: currentEvent, picks: p.picks.map((x) => x.element), captain: p.picks.find((x) => x.is_captain)?.element ?? 0,
        vice: p.picks.find((x) => x.is_vice_captain)?.element ?? 0, chip: p.active_chip, chips_used: h.chips, event_points: p.entry_history.points, total: p.entry_history.total_points };
    } catch (e) { console.warn(`rival ${entry}: ${(e as Error).message}`); }
  }
  await setMeta('rival_picks', cache);
  const rs = entries.map((e) => cache[e]).filter((x): x is RivalPicks => Boolean(x) && x.gw === currentEvent);
  const n = rs.length || 1;
  const owned: Record<number, number> = {}, captained: Record<number, number> = {};
  for (const r of rs) {
    for (const id of r.picks) owned[id] = (owned[id] ?? 0) + 1;
    if (r.captain) captained[r.captain] = (captained[r.captain] ?? 0) + 1;
  }
  const share = (m: Record<number, number>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round((v / n) * 1000) / 1000]));
  const mine = new Set(myPicks);
  const myDiffs = myPicks.filter((id) => (owned[id] ?? 0) / n < 0.25);
  const theirs = Object.entries(owned).filter(([id, v]) => !mine.has(Number(id)) && v / n >= 0.5).map(([id]) => Number(id));
  await setMeta('rivals', {
    at: new Date().toISOString(), gw: currentEvent, n_rivals: rs.length, leagues,
    rivals: Object.fromEntries(rs.map((r) => [r.entry, r])),
    ownership: share(owned), captaincy: share(captained),
    differentials: { mine: myDiffs, theirs },
  });
  console.log(`rivals: ${leagues.length} league(s), ${rs.length} rivals for GW${currentEvent}`);
}

async function transferReview(teamId: number) {
  const transfers = await fpl<{ element_in: number; element_out: number; element_in_cost: number; element_out_cost: number; event: number; time: string }[]>(`entry/${teamId}/transfers/`);
  const hist = await fpl<{ current: { event: number; event_transfers_cost: number; points: number }[]; chips: { name: string; event: number }[] }>(`entry/${teamId}/history/`);
  const events = await all<{ id: number; finished: boolean }>('events', 'select=id,finished&order=id');
  const lastDone = Math.max(0, ...events.filter((e) => e.finished).map((e) => e.id));
  const ids = [...new Set(transfers.flatMap((t) => [t.element_in, t.element_out]))];
  if (!ids.length) { await setMeta('transfer_review', { at: new Date().toISOString(), gws: [] }); return; }
  const pts = new Map<string, number>();
  for (const r of await all<{ player_id: number; gw: number; points: number }>('player_gw', `select=player_id,gw,points&player_id=in.(${ids.join(',')})`)) pts.set(`${r.player_id}|${r.gw}`, r.points);
  const p = (id: number, gw: number) => pts.get(`${id}|${gw}`) ?? 0;
  const chipAt = new Map(hist.chips.map((c) => [c.event, c.name]));
  const byGw = new Map<number, typeof transfers>();
  for (const t of transfers) if (t.event <= lastDone && chipAt.get(t.event) !== 'freehit') byGw.set(t.event, [...(byGw.get(t.event) ?? []), t]);
  const gws = [...byGw.entries()].sort((a, b) => b[0] - a[0]).map(([gw, ts]) => {
    const hits = hist.current.find((h) => h.event === gw)?.event_transfers_cost ?? 0;
    const rows = ts.map((t) => {
      let sinceIn = 0, sinceOut = 0;
      for (let g = gw; g <= lastDone; g++) { sinceIn += p(t.element_in, g); sinceOut += p(t.element_out, g); }
      return { in: t.element_in, out: t.element_out, cost: t.element_in_cost, sold: t.element_out_cost, gw_in: p(t.element_in, gw), gw_out: p(t.element_out, gw), since_in: sinceIn, since_out: sinceOut };
    });
    const netGw = rows.reduce((a, r) => a + r.gw_in - r.gw_out, 0) - hits;
    const netSince = rows.reduce((a, r) => a + r.since_in - r.since_out, 0) - hits;
    return { gw, chip: chipAt.get(gw) ?? null, hits, transfers: rows, net_gw: netGw, net_since: netSince };
  });
  await setMeta('transfer_review', { at: new Date().toISOString(), last_gw: lastDone, gws });
  console.log(`transfer review: ${gws.length} Gameweeks with transfers`);
}

async function rateMyTeam() {
  const [sq] = await db<{ gw: number; picks: { element: number; selling_price: number }[]; bank: number; free_transfers: number }[]>('GET', 'squads?select=gw,picks,bank,free_transfers&kind=eq.working');
  if (!sq) return;
  const players = await all<{ id: number; pos: Pos; team: number; now_cost: number }>('players', 'select=id,pos,team,now_cost');
  const proj = await all<{ player_id: number; gw: number; xpts: number }>('projections', `select=player_id,gw,xpts&gw=gte.${sq.gw}`);
  const pm = new Map(proj.map((r) => [`${r.player_id}|${r.gw}`, Number(r.xpts)]));
  const gws = [...new Set(proj.map((r) => r.gw))].sort((a, b) => a - b).slice(0, 5);
  if (!gws.length) return;
  const highs = await require('highs')();
  const solve = (lp: string, o: Record<string, number | string>) => highs.solve(lp, o);
  const xp = (id: number, gw: number) => pm.get(`${id}|${gw}`) ?? 0;
  const base = { squad: sq.picks, bank: sq.bank, freeTransfers: 0, gws, players: players.map((p) => ({ ...p, now_cost: Number(p.now_cost) })), xp, hitMargin: 2 };
  const mine = optimise({ ...base, noTransfers: true, timeLimit: 10 }, solve);           // your squad, best 11 + captain each week
  const best = optimise({ ...base, freeAt: [0], timeLimit: 20 }, solve);                // best squad your budget can buy
  if (!mine.gws.length || !best.gws.length) return;
  const score = Math.round((mine.totalXpts / best.totalXpts) * 100);
  // Weakest spots: the biggest gap between each of your players and the best affordable like-for-like.
  const owned = new Set(sq.picks.map((p) => p.element));
  const total = (id: number) => gws.reduce((a, g) => a + xp(id, g), 0);
  const byPos = new Map(players.map((p) => [p.id, p]));
  const clubs = new Map<number, number>();
  for (const pk of sq.picks) { const t = byPos.get(pk.element)?.team; if (t) clubs.set(t, (clubs.get(t) ?? 0) + 1); }
  const gaps = sq.picks.map((pk) => {
    const me = byPos.get(pk.element)!;
    const budget = sq.bank + pk.selling_price;
    const alt = players.filter((p) => p.pos === me.pos && !owned.has(p.id) && Number(p.now_cost) <= budget
      && ((clubs.get(p.team) ?? 0) - (p.team === me.team ? 1 : 0)) < 3).map((p) => ({ id: p.id, v: total(p.id) })).sort((a, b) => b.v - a.v)[0];
    return { id: pk.element, xp5: total(pk.element), best: alt?.id ?? null, best_xp5: alt?.v ?? 0, gap: (alt?.v ?? 0) - total(pk.element) };
  }).sort((a, b) => b.gap - a.gap);
  await setMeta('rating', {
    at: new Date().toISOString(), gws, score, mine: mine.totalXpts, best: best.totalXpts,
    best_squad: best.gws[0] ? { starters: best.gws[0].starters, bench: best.gws[0].bench, captain: best.gws[0].captain } : null,
    weakest: gaps.slice(0, 5),
  });
  console.log(`rate my team: ${score}/100 (${mine.totalXpts.toFixed(1)} vs best ${best.totalXpts.toFixed(1)} over GW${gws[0]}–${gws[gws.length - 1]})`);
}

async function main() {
  const [settings] = await db<{ team_id: number | null; league_ids: number[] }[]>('GET', 'settings?select=team_id,league_ids&id=eq.1');
  const [sq] = await db<{ gw: number; picks: { element: number }[] }[]>('GET', 'squads?select=gw,picks&kind=eq.official');
  const tasks: [string, () => Promise<void>][] = [['rate my team', rateMyTeam]];
  if (settings?.team_id) tasks.push(['transfer review', () => transferReview(settings.team_id!)]);
  if (settings?.team_id && sq) tasks.push(['rivals', () => rivals(settings.team_id!, settings.league_ids ?? [], sq.gw - 1, sq.picks.map((p) => p.element))]);
  for (const [name, fn] of tasks) {
    try { await fn(); } catch (e) { console.warn(`${name}: ${(e as Error).message}`); }
  }
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
