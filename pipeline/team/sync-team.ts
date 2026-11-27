// Team sync, run on GitHub Actions (FPL blocks requests from Supabase's cloud, but not GitHub's).
// Same steps as the Edge Function used to do, with the same shared squad code:
// read your public FPL data by Team ID -> rebuild the official squad -> replay your "Mark as made"
// moves into the working squad -> after a deadline, record differences with the official picks.
//
//   node --experimental-strip-types pipeline/team/sync-team.ts
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. No npm packages.
import {
  baseGameweek, diffSquads, isSame, rebuildSquad, replayMoves, POS_BY_TYPE,
  type ChipDef, type Element, type Move, type RawPick, type Squad,
} from '../../supabase/functions/_shared/squad.ts';

const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
const BASE = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!BASE || !KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function fpl<T>(path: string): Promise<T> {
  let delay = 3000;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = 1500 - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.ok) return (await r.json()) as T;
    if ([429, 500, 502, 503, 504].includes(r.status) && attempt < 4) {
      const ra = Number(r.headers.get('Retry-After'));
      await sleep(ra > 0 ? ra * 1000 : delay);
      delay *= 2;
      continue;
    }
    if (r.status === 503) throw new Error('FPL is updating right now. The next run will catch up.');
    throw new Error(`FPL returned ${r.status} for ${path}`);
  }
  throw new Error('FPL did not answer.');
}

// --- tiny PostgREST client for the fpl schema
const H = { apikey: KEY, 'Content-Type': 'application/json', 'Accept-Profile': 'fpl', 'Content-Profile': 'fpl',
  ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}) };
async function db<T = unknown>(method: string, path: string, body?: unknown, prefer?: string): Promise<T> {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { method, headers: { ...H, ...(prefer ? { Prefer: prefer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Supabase ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : null) as T;
}

interface Bootstrap {
  elements: { id: number; now_cost: number; cost_change_start: number; team: number; element_type: number; web_name: string }[];
  chips: ChipDef[];
}

async function main() {
  const [settings] = await db<{ team_id: number | null }[]>('GET', 'settings?select=team_id&id=eq.1');
  const teamId = settings?.team_id;
  if (!teamId) { console.log('No Team ID in Settings yet: nothing to sync.'); return; }

  const bs = await fpl<Bootstrap>('bootstrap-static/');
  const entry = await fpl<{ started_event: number; current_event: number | null; name: string }>(`entry/${teamId}/`);
  if (!entry.current_event) { console.log('This team has not played a Gameweek yet.'); return; }
  // deno-lint-ignore no-explicit-any
  const history = await fpl<{ current: any[]; chips: { name: string; event: number }[] }>(`entry/${teamId}/history/`);
  // deno-lint-ignore no-explicit-any
  const transfers = await fpl<any[]>(`entry/${teamId}/transfers/`);
  const baseGw = baseGameweek(entry.current_event, history.chips);
  const picks = await fpl<{ picks: RawPick[] }>(`entry/${teamId}/event/${baseGw}/picks/`);

  const elements = new Map<number, Element>(bs.elements.map((e) => [e.id, {
    id: e.id, now_cost: e.now_cost, cost_change_start: e.cost_change_start, team: e.team,
    pos: POS_BY_TYPE[e.element_type], web_name: e.web_name,
  }]));

  let startPrices: Map<number, number> | undefined;
  if (entry.started_event > 1) {
    const boughtLater = new Set(transfers.map((t) => t.element_in));
    startPrices = new Map();
    for (const p of picks.picks.filter((p) => !boughtLater.has(p.element))) {
      const s = await fpl<{ history: { round: number; value: number }[] }>(`element-summary/${p.element}/`);
      const row = s.history.find((h) => h.round === entry.started_event);
      if (row) startPrices.set(p.element, row.value);
    }
  }

  const official = rebuildSquad({
    currentEvent: entry.current_event, startedEvent: entry.started_event, basePicks: picks.picks,
    history: history.current, chips: history.chips, transfers, elements, chipDefs: bs.chips, startPrices,
  });

  const [prevWorking] = await db<(Squad & { id: string })[]>('GET', 'squads?select=*&kind=eq.working');
  if (prevWorking && prevWorking.gw < official.gw) {
    const diff = diffSquads(prevWorking, official);
    await db('POST', 'deadline_checks?on_conflict=gw', { gw: prevWorking.gw, differences: { gw: prevWorking.gw, same: isSame(diff), ...diff } },
      'resolution=merge-duplicates,return=minimal');
    console.log(`Deadline check GW${prevWorking.gw}: ${isSame(diff) ? 'matches FPL' : 'differences recorded'}`);
  }

  const moves = await db<Move[]>('GET', `moves?select=*&gw=eq.${official.gw}&order=created_at`);
  const { squad: working, errors } = replayMoves(official, moves, elements);

  const now = new Date().toISOString();
  const row = (kind: string, s: Squad) => ({ kind, name: kind, gw: s.gw, picks: s.picks, bank: s.bank, free_transfers: s.free_transfers,
    chips_left: s.chips_left, pending: s.pending, updated_at: now });
  for (const [kind, s] of [['official', official], ['working', working]] as const) {
    const [existing] = await db<{ id: string }[]>('GET', `squads?select=id&kind=eq.${kind}`);
    if (existing) await db('PATCH', `squads?id=eq.${existing.id}`, row(kind, s), 'return=minimal');
    else await db('POST', 'squads', row(kind, s), 'return=minimal');
  }
  await db('POST', 'meta?on_conflict=key', { key: 'last_team_sync', value: { at: now, team: entry.name, gw: official.gw, warnings: official.warnings, replay_errors: errors }, updated_at: now },
    'resolution=merge-duplicates,return=minimal');
  console.log(`Synced "${entry.name}" for GW${official.gw}: bank ${official.bank / 10}m, ${official.free_transfers} free transfers, ${official.chips_left.length} chips left.`);
  for (const w of official.warnings) console.log('warning:', w);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
