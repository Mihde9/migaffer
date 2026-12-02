// MiGaffer's one Edge Function. Only the owner (logged in) or the daily job (x-cron-secret) can call it.
// Actions:
//   sync-team : read your public FPL data by Team ID, rebuild the official squad, rebuild the working
//               squad (official + moves you marked as made) and, after a deadline, record differences.
//   entry     : look up a public FPL team name by ID (for Settings).
// FPL is called politely: clear User-Agent, few requests, and never with a login.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  baseGameweek, diffSquads, isSame, rebuildSquad, replayMoves, POS_BY_TYPE,
  type ChipDef, type Element, type Move, type RawPick, type Squad,
} from '../_shared/squad.ts';
import { restDb, runNotify, type Db, type Sender } from '../_shared/notify_core.ts';
import { dueSlot, type Slot } from '../_shared/predeadline.ts';

const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Prefer the new-style secret key (set as a function secret); fall back to the legacy service_role key.
const SERVICE_KEY = Deno.env.get('MIGAFFER_SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

let lastCall = 0;
async function fpl<T>(path: string): Promise<T> {
  let delay = 2000;
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = 600 - (Date.now() - lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.ok) return await r.json() as T;
    if ([429, 500, 502, 503, 504].includes(r.status) && attempt < 3) {
      const ra = Number(r.headers.get('Retry-After'));
      await new Promise((res) => setTimeout(res, ra > 0 ? ra * 1000 : delay));
      delay *= 2;
      continue;
    }
    if (r.status === 503) throw new Error('FPL is updating right now. Try again in a while.');
    throw new Error(`FPL returned ${r.status} for ${path}`);
  }
  throw new Error('FPL did not answer.');
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false }, db: { schema: 'fpl' } });

async function isAllowed(req: Request): Promise<boolean> {
  if (CRON_SECRET && req.headers.get('x-cron-secret') === CRON_SECRET) return true;
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return false;
  if (token === SERVICE_KEY) return true;   // server-side callers holding the project's secret key (e.g. the scheduler)
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return false;
  const { data } = await createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
    .from('app_owner').select('user_id').eq('user_id', u.user.id).maybeSingle();
  return Boolean(data);
}

interface Bootstrap {
  elements: { id: number; now_cost: number; cost_change_start: number; team: number; element_type: number; web_name: string }[];
  events: { id: number; is_current: boolean; deadline_time: string }[];
  chips: ChipDef[];
}

async function syncTeam(): Promise<Record<string, unknown>> {
  const { data: settings } = await admin.from('settings').select('team_id').eq('id', 1).single();
  const teamId = settings?.team_id;
  if (!teamId) throw new Error('Add your FPL Team ID in Settings first.');

  const bs = await fpl<Bootstrap>('bootstrap-static/');
  const entry = await fpl<{ started_event: number; current_event: number | null; name: string }>(`entry/${teamId}/`);
  if (!entry.current_event) throw new Error('This team has not played a Gameweek yet.');
  // deno-lint-ignore no-explicit-any
  const history = await fpl<{ current: any[]; chips: { name: string; event: number }[] }>(`entry/${teamId}/history/`);
  const transfers = await fpl<any[]>(`entry/${teamId}/transfers/`);
  const baseGw = baseGameweek(entry.current_event, history.chips);
  const picks = await fpl<{ picks: RawPick[] }>(`entry/${teamId}/event/${baseGw}/picks/`);

  const elements = new Map<number, Element>(bs.elements.map((e) => [e.id, {
    id: e.id, now_cost: e.now_cost, cost_change_start: e.cost_change_start, team: e.team,
    pos: POS_BY_TYPE[e.element_type], web_name: e.web_name,
  }]));

  // Joined after GW1: the price you paid for first-squad players is their price in that Gameweek.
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

  // Previous working squad: if a deadline has passed since, compare it with what FPL recorded.
  const { data: prevWorking } = await admin.from('squads').select('*').eq('kind', 'working').maybeSingle();
  let deadlineCheck: unknown = null;
  if (prevWorking && prevWorking.gw < official.gw) {
    const diff = diffSquads(prevWorking as Squad, official);
    deadlineCheck = { gw: prevWorking.gw, same: isSame(diff), ...diff };
    await admin.from('deadline_checks').upsert({ gw: prevWorking.gw, differences: deadlineCheck });
  }

  const { data: moves } = await admin.from('moves').select('*').eq('gw', official.gw).order('created_at');
  const { squad: working, errors } = replayMoves(official, (moves ?? []) as unknown as Move[], elements);

  const now = new Date().toISOString();
  const row = (kind: string, s: Squad) => ({
    kind, name: kind, gw: s.gw, picks: s.picks, bank: s.bank, free_transfers: s.free_transfers,
    chips_left: s.chips_left, pending: s.pending, updated_at: now,
  });
  for (const [kind, s] of [['official', official], ['working', working]] as const) {
    const { data: existing } = await admin.from('squads').select('id').eq('kind', kind).maybeSingle();
    const q = existing
      ? admin.from('squads').update(row(kind, s)).eq('id', existing.id)
      : admin.from('squads').insert(row(kind, s));
    const { error } = await q;
    if (error) throw new Error(error.message);
  }
  await admin.from('meta').upsert({ key: 'last_team_sync', value: { at: now, team: entry.name, gw: official.gw, warnings: official.warnings, replay_errors: errors }, updated_at: now });
  return { ok: true, team: entry.name, gw: official.gw, warnings: official.warnings, replayErrors: errors, deadlineCheck };
}

/** Starts GitHub's daily job in pre-deadline mode when a slot is due (presser / 90 min / 30 min before). */
async function preDeadlineRun(D: Db): Promise<string> {
  const token = Deno.env.get('GH_DISPATCH_TOKEN');
  if (!token) return 'pre-deadline: no GH_DISPATCH_TOKEN';
  const now = new Date();
  const next = (await D.all<{ id: number; deadline_utc: string }>('events', 'select=id,deadline_utc&order=id'))
    .find((e) => new Date(e.deadline_utc) > now);
  if (!next) return 'pre-deadline: season over';
  const [m] = await D.db<{ value: { gw: number; done: Slot[] } }[]>('GET', 'meta?select=value&key=eq.predeadline');
  const done = m && m.value.gw === next.id ? m.value.done : [];
  const slot = dueSlot(new Date(next.deadline_utc), now, done);
  if (!slot) return 'pre-deadline: nothing due';
  const repo = Deno.env.get('GH_REPO') ?? 'Mihde9/migaffer';
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/daily.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'MiGaffer', 'X-GitHub-Api-Version': '2022-11-28' },
    body: JSON.stringify({ ref: Deno.env.get('GH_REF') ?? 'dev', inputs: { mode: 'pre-deadline' } }),
  });
  if (!r.ok) return `pre-deadline: GitHub refused (${r.status})`;
  await D.setMeta('predeadline', { gw: next.id, done: [...done, slot], last: { slot, at: now.toISOString() } });
  return `pre-deadline: started ${slot} run for GW${next.id}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!(await isAllowed(req))) return json({ error: 'Not allowed.' }, 401);
  try {
    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case 'sync-team': {
        // FPL refuses Supabase's cloud, so ask GitHub Actions to run the team sync instead.
        const token = Deno.env.get('GH_DISPATCH_TOKEN');
        if (!token) {
          // Old direct path, kept for if FPL ever lets Supabase back in.
          try { return json(await syncTeam()); } catch (e) {
            return json({ error: `${(e as Error).message}. The daily job will sync your team at 06:17 Lagos, or run "team-sync" from GitHub Actions.` }, 502);
          }
        }
        const repo = Deno.env.get('GH_REPO') ?? 'Mihde9/migaffer';
        const ref = Deno.env.get('GH_REF') ?? 'dev';
        const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/team-sync.yml/dispatches`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'MiGaffer', 'X-GitHub-Api-Version': '2022-11-28' },
          body: JSON.stringify({ ref }),
        });
        if (!r.ok) return json({ error: `GitHub refused to start the sync (${r.status}).` }, 502);
        return json({ queued: true });
      }
      case 'notify-tick': {
        // Called every 15 minutes by the Supabase scheduler (pg_cron): deadline reminders at 24 h and 2 h,
        // held alerts released when quiet hours end, and test notifications. Database only (no FPL).
        const pub = Deno.env.get('VAPID_PUBLIC_KEY'), priv = Deno.env.get('VAPID_PRIVATE_KEY');
        if (!pub || !priv) return json({ error: 'VAPID keys not set on the function.' }, 500);
        const webpush = (await import('npm:web-push@3.6.7')).default;
        webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'https://migaffer.netlify.app', pub, priv);
        const send: Sender = async (s, payload) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: 'high' });
            return 'ok';
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode;
            return code === 404 || code === 410 ? 'gone' : 'error';
          }
        };
        const D = restDb(SUPABASE_URL, SERVICE_KEY);
        const pre = await preDeadlineRun(D).catch((e) => `pre-deadline: ${(e as Error).message}`);
        return json({ ok: true, result: await runNotify(D, send), pre });
      }
      case 'entry': {
        const id = Number(body.team_id);
        if (!Number.isInteger(id) || id <= 0) return json({ error: 'Team ID must be a number.' }, 400);
        const e = await fpl<{ name: string; player_first_name: string; player_last_name: string; summary_overall_rank: number }>(`entry/${id}/`);
        return json({ name: e.name, manager: `${e.player_first_name} ${e.player_last_name}`, rank: e.summary_overall_rank });
      }
      default:
        return json({ error: 'Unknown action.' }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
});
