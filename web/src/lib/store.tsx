import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { replayMoves, type Element, type Move, type Squad } from '@shared/squad.ts';
import type { Advice, MatchRow } from '@shared/advice.ts';
import type { ChipsPlan } from '@shared/chips.ts';
import { applyVerdict, type Verdict } from '@shared/verdicts.ts';

export interface VerdictRow { player_id: number; gw: number; verdict: Verdict; note: string | null; created_at: string }
import { callFn, db } from './supabase';
import type { AccuracyRow, Fixture, GwEvent, MoveRow, Player, PlayerGw, PosAvg, Projection, RulesMeta, Settings, SquadRow, Team } from './types';

interface Meta {
  last_sync?: { at: string };
  last_team_sync?: { at: string; team: string; gw: number; warnings: string[]; replay_errors: string[] };
  last_projection?: { at: string; from_mipred: number; fixtures: number; next_gw: number };
  predeadline?: { gw: number; done: string[]; last?: { slot: 'presser' | 'd90' | 'd30'; at: string } };
  backtest?: { season: string; summary: Record<string, { mae: number; rmse: number; corr: number; top20_return: number }>; mg1_beats_by_mae: Record<string, number>; gws: [number, number] };
  plan?: Advice;
  chips?: ChipsPlan;
  price_alerts?: { at: string; items: { kind: 'fall' | 'rise'; player: number; name: string; pct: number; gw: number; move: [number, number]; text: string }[] };
  live?: {
    at: string; gw: number; matches_done: number; matches: number;
    me: { points: number; hits: number; captain: number | null; chip: string | null; subs: [number, number][]; bench_points: number;
      players: { id: number; position: number; pts: number; mins: number; bonus: number; done: boolean }[] };
    leagues: { id: number; name: string; table: { entry: number; name: string; manager: string; me: boolean; live: number | null; total: number; rank: number }[] }[];
  };
  rivals?: {
    at: string; gw: number; n_rivals: number;
    leagues: { id: number; name: string; standings: { entry: number; entry_name: string; player_name: string; rank: number; last_rank: number; total: number; event_total: number }[] }[];
    rivals: Record<string, { entry: number; gw: number; picks: number[]; captain: number; vice: number; chip: string | null; chips_used: { name: string; event: number }[]; event_points: number; total: number }>;
    ownership: Record<string, number>; captaincy: Record<string, number>;
    differentials: { mine: number[]; theirs: number[] };
  };
  transfer_review?: {
    at: string; last_gw: number;
    gws: { gw: number; chip: string | null; hits: number; net_gw: number; net_since: number;
      transfers: { in: number; out: number; cost: number; sold: number; gw_in: number; gw_out: number; since_in: number; since_out: number }[] }[];
  };
  rating?: {
    at: string; gws: number[]; score: number; mine: number; best: number;
    best_squad: { starters: number[]; bench: number[]; captain: number } | null;
    weakest: { id: number; xp5: number; best: number | null; best_xp5: number; gap: number }[];
  };
  gw_shapes_changed?: { at: string; before: Record<string, { double: string[]; blank: string[] }>; after: Record<string, { double: string[]; blank: string[] }> };
  rules?: RulesMeta;
}

/** player -> gw -> projection */
export type ProjMap = Map<number, Map<number, Projection>>;
const PROJ_COLS = 'player_id,gw,n_matches,p_play,p_start,p_60,x_mins,p_goal,p_assist,p_cs,p_dc,p_bonus,xg,xa,xpts,p10,p50,p90,p_return,p_haul';

export interface Store {
  loading: boolean;
  error: string | null;
  players: Map<number, Player>;
  elements: Map<number, Element>;
  teams: Map<number, Team>;
  events: GwEvent[];
  fixtures: Fixture[];
  settings: Settings | null;
  official: SquadRow | null;
  working: SquadRow | null;
  whatifs: SquadRow[];
  moves: MoveRow[];
  meta: Meta;
  nextEvent: GwEvent | null;
  posAvg: PosAvg[];
  proj: ProjMap;                 // with your verdicts applied
  rawProj: ProjMap;              // as the model made them
  verdicts: Map<number, VerdictRow>;
  setVerdict: (playerId: number, gw: number, verdict: Verdict | null, note?: string) => Promise<void>;
  accuracy: AccuracyRow[];
  matches: MatchRow[];
  setPlan: (a: Advice) => void;
  history: (playerId: number) => Promise<PlayerGw[]>;
  /** Recent per-Gameweek rows for several players at once (for the over/under icons). */
  recentHistory: (ids: number[], fromGw: number) => Promise<Map<number, PlayerGw[]>>;
  reload: () => Promise<void>;
  syncTeam: () => Promise<{ team: string; gw: number; warnings: string[] }>;
  addMove: (m: Move, source?: string) => Promise<void>;
  revertMove: (id: string) => Promise<void>;
  saveWhatif: (sq: SquadRow) => Promise<void>;
  newWhatif: (name: string) => Promise<SquadRow>;
  deleteWhatif: (id: string) => Promise<void>;
  saveSettings: (s: Partial<Settings>) => Promise<void>;
}

/** Preview without Supabase: `VITE_DEMO=1 npm run dev` (needs web/public/demo.json from pipeline/scripts/make_demo.py). */
const DEMO = import.meta.env.VITE_DEMO === '1';

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store missing');
  return s;
};

const PLAYER_COLS = 'id,web_name,first_name,second_name,team,pos,now_cost,cost_change_start,status,chance_next,news,news_added,selected_by,form,points_per_game,total_points,minutes,starts,ep_next,xg90,xa90,pen_order,corner_order,fk_order,price_change_percent,price_change_projections';

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

const toSquad = (r: SquadRow): Squad => ({ gw: r.gw, picks: r.picks, bank: r.bank, free_transfers: r.free_transfers, chips_left: r.chips_left, pending: r.pending, warnings: [] });

export function StoreProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<Map<number, Player>>(new Map());
  const [teams, setTeams] = useState<Map<number, Team>>(new Map());
  const [events, setEvents] = useState<GwEvent[]>([]);
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [squads, setSquads] = useState<SquadRow[]>([]);
  const [moves, setMoves] = useState<MoveRow[]>([]);
  const [meta, setMeta] = useState<Meta>({});
  const [posAvg, setPosAvg] = useState<PosAvg[]>([]);
  const [rawProj, setProj] = useState<ProjMap>(new Map());
  const [verdicts, setVerdicts] = useState<Map<number, VerdictRow>>(new Map());
  // Projections with your recorded verdicts applied (only for the Gameweek each verdict is for).
  const proj = useMemo(() => {
    if (!verdicts.size) return rawProj;
    const m: ProjMap = new Map(rawProj);
    for (const v of verdicts.values()) {
      const byGw = rawProj.get(v.player_id);
      const row = byGw?.get(v.gw);
      if (!byGw || !row) continue;
      const copy = new Map(byGw);
      copy.set(v.gw, applyVerdict(row, v.verdict));
      m.set(v.player_id, copy);
    }
    return m;
  }, [rawProj, verdicts]);
  const [accuracy, setAccuracy] = useState<AccuracyRow[]>([]);
  const [matches, setMatches] = useState<MatchRow[]>([]);
  const toProjMap = (rows: Projection[]): ProjMap => {
    const m: ProjMap = new Map();
    for (const r of rows) {
      const n = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' ? Number(v) : v])) as unknown as Projection;
      if (!m.has(n.player_id)) m.set(n.player_id, new Map());
      m.get(n.player_id)!.set(n.gw, n);
    }
    return m;
  };
  const [demoHistory, setDemoHistory] = useState<PlayerGw[]>([]);

  const reload = useCallback(async () => {
    setError(null);
    try {
      if (DEMO) {
        const d = await (await fetch('/demo.json')).json();
        setPlayers(new Map((d.players as Player[]).map((x) => [x.id, x])));
        setTeams(new Map((d.teams as Team[]).map((x) => [x.id, x])));
        setEvents(d.events);
        setFixtures(d.fixtures);
        setSettings({ id: 1, team_id: null, league_ids: [], plan_horizon: 5, hit_margin: 2, alerts: {}, quiet_start: '23:00', quiet_end: '07:00' });
        const now = new Date().toISOString();
        setSquads([{ ...d.squad, id: 'off', kind: 'official', name: 'official', updated_at: now }, { ...d.squad, id: 'work', kind: 'working', name: 'working', updated_at: now }]);
        setMeta({ last_sync: { at: now }, last_team_sync: { at: now, team: 'Demo XI', gw: d.squad.gw, warnings: ['Demo mode: made-up squad, real FPL players and fixtures.'], replay_errors: [] }, rules: d.rules });
        const hist = d.player_gw as PlayerGw[];
        setDemoHistory(hist);
        const pos = new Map((d.players as Player[]).map((x) => [x.id, x.pos]));
        const acc = new Map<string, { s: number; n: number }>();
        for (const r of hist) {
          if (!r.minutes) continue;
          const k = `${r.gw}|${pos.get(r.player_id)}`;
          const a = acc.get(k) ?? { s: 0, n: 0 }; a.s += r.points; a.n += 1; acc.set(k, a);
        }
        setPosAvg([...acc].map(([k, a]) => { const [gw, p] = k.split('|'); return { gw: Number(gw), pos: p, avg_points: a.s / a.n }; }));
        if (d.projections) setProj(toProjMap(d.projections as Projection[]));
        if (d.backtest) setMeta((m) => ({ ...m, backtest: d.backtest }));
        if (d.plan) setMeta((m) => ({ ...m, plan: d.plan }));
        if (d.chips) setMeta((m) => ({ ...m, chips: d.chips }));
        if (d.price_alerts) setMeta((m) => ({ ...m, price_alerts: d.price_alerts }));
        for (const k of ['live', 'rating', 'transfer_review', 'rivals'] as const) if (d[k]) setMeta((m) => ({ ...m, [k]: d[k] }));
        if (d.match_model) setMatches(d.match_model);
        return;
      }
      const [p, t, e, f, s, sq, mt] = await Promise.all([
        db.from('players').select(PLAYER_COLS).limit(2000),
        db.from('teams').select('*'),
        db.from('events').select('*').order('id'),
        db.from('fixtures').select('*').limit(1000),
        db.from('settings').select('*').eq('id', 1).maybeSingle(),
        db.from('squads').select('*').order('updated_at', { ascending: false }),
        db.from('meta').select('key,value'),
      ]);
      setPlayers(new Map(must(p as never as { data: Player[]; error: null }).map((x) => [x.id, x])));
      setTeams(new Map(must(t as never as { data: Team[]; error: null }).map((x) => [x.id, x])));
      setEvents(must(e as never as { data: GwEvent[]; error: null }));
      setFixtures(must(f as never as { data: Fixture[]; error: null }));
      setSettings(must(s as never as { data: Settings | null; error: null }));
      const sqRows = must(sq as never as { data: SquadRow[]; error: null });
      setSquads(sqRows);
      const m: Meta = {};
      for (const r of must(mt as never as { data: { key: string; value: unknown }[]; error: null })) (m as Record<string, unknown>)[r.key] = r.value;
      setMeta(m);
      // Position averages (tiny). Missing until migration 0002 has run: not an error.
      const pa = await db.from('position_gw_avg').select('gw,pos,avg_points');
      if (!pa.error) setPosAvg(pa.data as PosAvg[]);
      // Projections (Phase 3) and accuracy. Missing before migration 0003: not an error.
      // Supabase returns at most 1,000 rows per request, so page through (~3,500 rows).
      const projRows: Projection[] = [];
      for (let from = 0; from < 12000; from += 1000) {
        const pr = await db.from('projections').select(PROJ_COLS).order('player_id').order('gw').range(from, from + 999);
        if (pr.error) break;
        projRows.push(...(pr.data as Projection[]));
        if ((pr.data as Projection[]).length < 1000) break;
      }
      setProj(toProjMap(projRows));
      // Verdicts for upcoming Gameweeks (missing until migration 0006: not an error).
      const firstGw = (must(e as never as { data: GwEvent[]; error: null }).find((x) => new Date(x.deadline_utc).getTime() > Date.now())?.id) ?? 0;
      const vr = await db.from('verdicts').select('*').gte('gw', firstGw);
      if (!vr.error) setVerdicts(new Map((vr.data as VerdictRow[]).map((v) => [v.player_id, v])));
      const mm = await db.from('match_model').select('event,team_h,team_a,xg_h,xg_a,p_cs_h,p_cs_a');
      if (!mm.error) setMatches((mm.data as MatchRow[]).map((m) => ({ ...m, xg_h: Number(m.xg_h), xg_a: Number(m.xg_a) })));
      const ac = await db.from('accuracy').select('gw,model,n_players,mae,rmse,corr,top_hits').order('gw');
      if (!ac.error) setAccuracy((ac.data as AccuracyRow[]).map((r) => ({ ...r, mae: Number(r.mae), rmse: Number(r.rmse), corr: Number(r.corr), top_hits: Number(r.top_hits) })));
      const w = sqRows.find((r) => r.kind === 'working');
      if (w) setMoves(must(await db.from('moves').select('*').eq('gw', w.gw).order('created_at')) as MoveRow[]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const elements = useMemo(() => new Map<number, Element>([...players.values()].map((p) => [p.id, {
    id: p.id, now_cost: p.now_cost, cost_change_start: p.cost_change_start, team: p.team, pos: p.pos, web_name: p.web_name,
  }])), [players]);

  const official = squads.find((s) => s.kind === 'official') ?? null;
  const working = squads.find((s) => s.kind === 'working') ?? null;
  const whatifs = squads.filter((s) => s.kind === 'whatif');
  // The next deadline still to come (FPL's own is_next flag lags while the game updates after a deadline).
  const nextEvent = events.find((e) => new Date(e.deadline_utc).getTime() > Date.now()) ?? events.find((e) => e.is_next) ?? null;

  /** Recompute the working squad from the official one plus the move log, and save it. */
  const rebuildWorking = useCallback(async (allMoves: MoveRow[]) => {
    if (!official || !working) return;
    const { squad, errors } = replayMoves(toSquad(official), allMoves as unknown as Move[], elements);
    if (errors.length) throw new Error(errors.join(' '));
    const upd = { picks: squad.picks, bank: squad.bank, free_transfers: squad.free_transfers, chips_left: squad.chips_left, pending: squad.pending, updated_at: new Date().toISOString() };
    if (!DEMO) must(await db.from('squads').update(upd).eq('id', working.id));
    setSquads((prev) => prev.map((r) => (r.id === working.id ? { ...r, ...upd } : r)));
  }, [official, working, elements]);

  const addMove = useCallback(async (m: Move, source = 'manual') => {
    if (!working || !official) throw new Error('Import your team first.');
    // Check it applies before saving.
    const trial = [...moves, { id: 'trial', gw: working.gw, kind: m.kind, payload: m.payload, source, created_at: new Date().toISOString(), reverted: false }];
    const { errors } = replayMoves(toSquad(official), trial as unknown as Move[], elements);
    if (errors.length) throw new Error(errors[errors.length - 1]);
    const row = DEMO
      ? { id: crypto.randomUUID(), gw: working.gw, kind: m.kind, payload: m.payload, source, created_at: new Date().toISOString(), reverted: false } as MoveRow
      : must(await db.from('moves').insert({ gw: working.gw, kind: m.kind, payload: m.payload, source }).select('*').single()) as MoveRow;
    const next = [...moves, row];
    setMoves(next);
    await rebuildWorking(next);
  }, [working, official, moves, elements, rebuildWorking]);

  const revertMove = useCallback(async (id: string) => {
    if (!DEMO) must(await db.from('moves').update({ reverted: true }).eq('id', id));
    const next = moves.map((m) => (m.id === id ? { ...m, reverted: true } : m));
    setMoves(next);
    await rebuildWorking(next);
  }, [moves, rebuildWorking]);

  /** Starts a sync on GitHub Actions, then waits (up to ~2.5 minutes) for it to finish. */
  const syncTeam = useCallback(async () => {
    const before = meta.last_team_sync?.at ?? '';
    const r = await callFn<{ queued?: boolean; team?: string; gw?: number; warnings?: string[] }>('sync-team');
    if (!r.queued) { await reload(); return { team: r.team ?? '', gw: r.gw ?? 0, warnings: r.warnings ?? [] }; }
    for (let i = 0; i < 30; i++) {
      await new Promise((res) => setTimeout(res, 5000));
      const m = await db.from('meta').select('value').eq('key', 'last_team_sync').maybeSingle();
      const v = m.data?.value as Meta['last_team_sync'] | undefined;
      if (v && v.at !== before) { await reload(); return { team: v.team, gw: v.gw, warnings: v.warnings ?? [] }; }
    }
    throw new Error('Sync started on GitHub but has not finished yet. Check back in a minute.');
  }, [reload, meta.last_team_sync?.at]);

  const newWhatif = useCallback(async (name: string) => {
    const base = working ?? official;
    if (!base) throw new Error('Import your team first.');
    const { id: _id, updated_at: _u, ...rest } = base;
    void _id; void _u;
    const row = DEMO
      ? { ...rest, id: crypto.randomUUID(), kind: 'whatif', name, updated_at: new Date().toISOString() } as SquadRow
      : must(await db.from('squads').insert({ ...rest, kind: 'whatif', name }).select('*').single()) as SquadRow;
    setSquads((prev) => [row, ...prev]);
    return row;
  }, [working, official]);

  const saveWhatif = useCallback(async (sq: SquadRow) => {
    const upd = { name: sq.name, picks: sq.picks, bank: sq.bank, free_transfers: sq.free_transfers, chips_left: sq.chips_left, pending: sq.pending, updated_at: new Date().toISOString() };
    if (!DEMO) must(await db.from('squads').update(upd).eq('id', sq.id));
    setSquads((prev) => prev.map((r) => (r.id === sq.id ? { ...r, ...upd } : r)));
  }, []);

  const deleteWhatif = useCallback(async (id: string) => {
    if (!DEMO) must(await db.from('squads').delete().eq('id', id));
    setSquads((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const saveSettings = useCallback(async (s: Partial<Settings>) => {
    if (!DEMO) must(await db.from('settings').update({ ...s, updated_at: new Date().toISOString() }).eq('id', 1));
    setSettings((prev) => (prev ? { ...prev, ...s } : prev));
  }, []);

  const history = useCallback(async (playerId: number): Promise<PlayerGw[]> => {
    if (DEMO) return demoHistory.filter((r) => r.player_id === playerId).sort((a, b) => a.gw - b.gw);
    const r = await db.from('player_gw').select('*').eq('player_id', playerId).order('gw');
    return r.error ? [] : (r.data as PlayerGw[]);
  }, [demoHistory]);

  const recentHistory = useCallback(async (ids: number[], fromGw: number): Promise<Map<number, PlayerGw[]>> => {
    const out = new Map<number, PlayerGw[]>(ids.map((id) => [id, []]));
    const rows = DEMO
      ? demoHistory.filter((r) => out.has(r.player_id) && r.gw >= fromGw)
      : ((await db.from('player_gw').select('player_id,gw,minutes,points,goals,assists,xg,xa').in('player_id', ids).gte('gw', fromGw)).data ?? []) as PlayerGw[];
    for (const r of rows) out.get(r.player_id)?.push(r);
    return out;
  }, [demoHistory]);

  const setVerdict = useCallback(async (playerId: number, gw: number, verdict: Verdict | null, note?: string) => {
    if (!DEMO) {
      if (verdict) must(await db.from('verdicts').upsert({ player_id: playerId, gw, verdict, note: note ?? null, source: 'claude', created_at: new Date().toISOString() }));
      else must(await db.from('verdicts').delete().eq('player_id', playerId).eq('gw', gw));
    }
    setVerdicts((prev) => {
      const m = new Map(prev);
      if (verdict) m.set(playerId, { player_id: playerId, gw, verdict, note: note ?? null, created_at: new Date().toISOString() });
      else m.delete(playerId);
      return m;
    });
  }, []);

  const value: Store = {
    loading, error, players, elements, teams, events, fixtures, settings, official, working, whatifs, moves, meta, nextEvent, posAvg, proj, accuracy, matches, history, recentHistory,
    rawProj, verdicts, setVerdict,
    setPlan: (a: Advice) => setMeta((m) => ({ ...m, plan: a })),
    reload, syncTeam, addMove, revertMove, saveWhatif, newWhatif, deleteWhatif, saveSettings,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
