// Matchday update (evening and morning jobs): your points so far this Gameweek with automatic
// substitutions and FPL's projected bonus, plus your mini-league table with rivals' live scores.
// Nothing polls while matches are on; this runs after each matchday.
//   node --experimental-strip-types pipeline/team/live.ts
import { all, db, setMeta } from './supa.ts';

const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
async function fpl<T>(path: string): Promise<T> {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA } });
    if (r.ok) return (await r.json()) as T;
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
  }
  throw new Error(`FPL ${path} failed`);
}

const MIN: Record<string, number> = { GKP: 1, DEF: 3, MID: 2, FWD: 1 };
const MAX: Record<string, number> = { GKP: 1, DEF: 5, MID: 5, FWD: 3 };

export interface LivePick { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }
/** FPL scoring of a squad from live player points. done(id) = all his team's matches are over (so a 0-minute
 *  starter can be auto-subbed). Same rules as the Python scoring tests. */
export function scoreLive(picks: LivePick[], pts: (id: number) => number, mins: (id: number) => number, done: (id: number) => boolean,
  pos: (id: number) => string, chip: string | null) {
  const sorted = [...picks].sort((a, b) => a.position - b.position);
  let xi = sorted.filter((p) => p.position <= 11);
  const bench = sorted.filter((p) => p.position > 11);
  const subs: [number, number][] = [];
  if (chip === 'bboost') xi = sorted;
  else {
    const used = new Set<number>();
    for (const s of [...xi]) {
      if (mins(s.element) > 0 || !done(s.element)) continue;
      for (const b of bench) {
        if (used.has(b.element) || mins(b.element) <= 0) continue;
        if ((pos(s.element) === 'GKP') !== (pos(b.element) === 'GKP')) continue;
        const trial = xi.map((x) => (x.element === s.element ? b : x));
        const cnt: Record<string, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
        for (const t of trial) cnt[pos(t.element)]++;
        if (Object.keys(MIN).every((k) => cnt[k] >= MIN[k] && cnt[k] <= MAX[k])) { xi = trial; used.add(b.element); subs.push([s.element, b.element]); break; }
      }
    }
  }
  const ids = new Set(xi.map((p) => p.element));
  const cap = sorted.find((p) => p.is_captain), vice = sorted.find((p) => p.is_vice_captain);
  const capDidntPlay = cap && mins(cap.element) <= 0 && done(cap.element);
  const captain = cap && !capDidntPlay && ids.has(cap.element) ? cap.element : vice && ids.has(vice.element) && mins(vice.element) > 0 ? vice.element : null;
  const mult = chip === '3xc' ? 3 : 2;
  const total = xi.reduce((a, p) => a + pts(p.element) * (p.element === captain ? mult : 1), 0);
  const benchPts = chip === 'bboost' ? 0 : bench.filter((b) => !subs.some(([, i]) => i === b.element)).reduce((a, b) => a + pts(b.element), 0);
  return { total, captain, subs, benchPts };
}

async function main() {
  const events = await all<{ id: number; deadline_utc: string; finished: boolean; data_checked: boolean }>('events', 'select=id,deadline_utc,finished,data_checked&order=id');
  const now = Date.now();
  const gw = [...events].reverse().find((e) => new Date(e.deadline_utc).getTime() < now)?.id;
  if (!gw) return;
  const fixtures = await fpl<{ id: number; team_h: number; team_a: number; started: boolean; finished: boolean; finished_provisional: boolean; kickoff_time: string }[]>(`fixtures/?event=${gw}`);
  const finished = fixtures.filter((f) => f.finished || f.finished_provisional);
  if (!fixtures.some((f) => f.started)) { console.log(`GW${gw}: no matches played yet`); return; }
  const live = await fpl<{ elements: { id: number; stats: { minutes: number; total_points: number; bonus: number; bps: number } }[] }>(`event/${gw}/live/`);
  const L = new Map(live.elements.map((e) => [e.id, e.stats]));
  const players = new Map((await all<{ id: number; pos: string; team: number; web_name: string }>('players', 'select=id,pos,team,web_name')).map((p) => [p.id, p]));
  const teamDone = new Map<number, boolean>();
  for (const f of fixtures) for (const t of [f.team_h, f.team_a]) teamDone.set(t, (teamDone.get(t) ?? true) && (f.finished || f.finished_provisional));
  const pts = (id: number) => L.get(id)?.total_points ?? 0;
  const mins = (id: number) => L.get(id)?.minutes ?? 0;
  const done = (id: number) => teamDone.get(players.get(id)?.team ?? 0) ?? true;
  const pos = (id: number) => players.get(id)?.pos ?? 'MID';

  const [settings] = await db<{ team_id: number | null }[]>('GET', 'settings?select=team_id&id=eq.1');
  if (!settings?.team_id) return;
  const mine = await fpl<{ picks: LivePick[]; active_chip: string | null; entry_history: { event_transfers_cost: number } }>(`entry/${settings.team_id}/event/${gw}/picks/`);
  const me = scoreLive(mine.picks, pts, mins, done, pos, mine.active_chip);

  // Mini-leagues: rivals' squads from the daily rivals cache, scored the same way.
  const [rv] = await db<{ value: { leagues: { id: number; name: string; standings: { entry: number; entry_name: string; player_name: string; total: number; event_total: number }[] }[] } }[]>('GET', 'meta?select=value&key=eq.rivals');
  const [rp] = await db<{ value: Record<string, { gw: number; picks: number[]; captain: number; vice: number; chip: string | null }> }[]>('GET', 'meta?select=value&key=eq.rival_picks');
  const leagues = (rv?.value.leagues ?? []).map((l) => {
    const table = l.standings.map((s) => {
      let live: number | null = null;
      if (s.entry === settings.team_id) live = me.total - mine.entry_history.event_transfers_cost;
      else {
        const r = rp?.value[s.entry];
        if (r && r.gw === gw) {
          const picks = r.picks.map((id, k) => ({ element: id, position: k + 1, is_captain: id === r.captain, is_vice_captain: id === r.vice }));
          live = scoreLive(picks, pts, mins, done, pos, r.chip).total;
        }
      }
      const before = s.total - s.event_total;   // total before this Gameweek
      return { entry: s.entry, name: s.entry_name, manager: s.player_name, me: s.entry === settings.team_id, live, total: live === null ? s.total : before + live };
    }).sort((a, b) => b.total - a.total).map((r, k) => ({ ...r, rank: k + 1 }));
    return { id: l.id, name: l.name, table };
  });

  await setMeta('live', {
    at: new Date().toISOString(), gw, matches_done: finished.length, matches: fixtures.length,
    me: { points: me.total, hits: mine.entry_history.event_transfers_cost, captain: me.captain, chip: mine.active_chip, subs: me.subs, bench_points: me.benchPts,
      players: mine.picks.map((p) => ({ id: p.element, position: p.position, pts: pts(p.element), mins: mins(p.element), bonus: L.get(p.element)?.bonus ?? 0, done: done(p.element) })) },
    leagues,
  });
  console.log(`GW${gw} live: ${me.total} pts (${finished.length}/${fixtures.length} matches done)${me.subs.length ? `, auto-subs ${me.subs.length}` : ''}`);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('live.ts')) {
  main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
}
