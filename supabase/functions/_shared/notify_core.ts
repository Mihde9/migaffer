// Phone notification rules, shared by the Supabase scheduler (every 15 minutes, Deno) and the GitHub
// jobs (Node). Decides what is due, respects your alert switches and quiet hours, never sends the same
// alert twice (fpl.notifications_log keys), holds alerts in quiet hours and sends them when they end.
// Parts that need FPL itself (the Gameweek summary) only run where an FPL fetcher is given (GitHub),
// because FPL refuses requests from Supabase's servers.
import { deadlineChecklist, type CheckPlayer } from './checklist.ts';
import { planSignature } from './predeadline.ts';

export interface Db {
  db<T = unknown>(method: string, path: string, body?: unknown, prefer?: string): Promise<T>;
  all<T = unknown>(table: string, query: string): Promise<T[]>;
  setMeta(key: string, value: unknown): Promise<void>;
}
export interface Sub { endpoint: string; p256dh: string; auth: string }
/** Sends one push; returns 'ok', 'gone' (phone unsubscribed: forget it) or 'error'. */
export type Sender = (sub: Sub, payload: string) => Promise<'ok' | 'gone' | 'error'>;
export type Fpl = <T>(path: string) => Promise<T>;
interface Msg { key: string; kind: string; title: string; body: string; url: string }

const TZ = 'Africa/Lagos';
const lagosHM = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const lagosWhen = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export function inQuiet(start: string, end: string, now = new Date()): boolean {
  const t = lagosHM(now), s = start.slice(0, 5), e = end.slice(0, 5);
  return s <= e ? t >= s && t < e : t >= s || t < e;   // window may cross midnight (23:00–07:00)
}

/** REST helper for the fpl schema using the project's secret key (works in Deno and Node). */
export function restDb(baseUrl: string, key: string): Db {
  const base = baseUrl.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const H: Record<string, string> = { apikey: key, 'Content-Type': 'application/json', 'Accept-Profile': 'fpl', 'Content-Profile': 'fpl',
    ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const db = async <T>(method: string, path: string, body?: unknown, prefer?: string): Promise<T> => {
    const r = await fetch(`${base}/rest/v1/${path}`, { method, headers: { ...H, ...(prefer ? { Prefer: prefer } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`Supabase ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const t = await r.text();
    return (t ? JSON.parse(t) : null) as T;
  };
  return {
    db,
    all: async <T>(table: string, query: string) => {
      const out: T[] = [];
      for (let from = 0; ; from += 1000) {
        const rows = await db<T[]>('GET', `${table}?${query}&limit=1000&offset=${from}`);
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    },
    setMeta: async (k: string, value: unknown) => {
      await db('POST', 'meta?on_conflict=key', { key: k, value, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
    },
  };
}

async function buildMessages(D: Db, fpl?: Fpl): Promise<Msg[]> {
  const { db, all, setMeta } = D;
  const out: Msg[] = [];
  const now = new Date();
  const events = await all<{ id: number; deadline_utc: string; finished: boolean; data_checked: boolean; average_score: number | null; highest_score: number | null }>('events', 'select=id,deadline_utc,finished,data_checked,average_score,highest_score&order=id');
  const [sq] = await db<{ gw: number; picks: { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }[]; free_transfers: number; pending: { kind: string; name?: string }[]; chips_left: { name: string; stop_event: number }[] }[]>('GET', 'squads?select=*&kind=eq.working');
  if (!sq) return out;
  const ids = sq.picks.map((p) => p.element);
  const players = new Map((await all<CheckPlayer>('players', `select=id,web_name,pos,team,status,chance_next,news&id=in.(${ids.join(',')})`)).map((p) => [p.id, p]));

  // 1. Deadline reminders: 24 hours and 2 hours before (the scheduler runs every 15 minutes)
  const next = events.find((e) => new Date(e.deadline_utc) > now);
  if (next) {
    const h = (new Date(next.deadline_utc).getTime() - now.getTime()) / 3.6e6;
    const which = h <= 2.25 && h >= 0.2 ? '2' : h >= 22 && h <= 24.25 ? '24' : null;
    if (which) {
      const fx = await all<{ event: number; team_h: number; team_a: number }>('fixtures', `select=event,team_h,team_a&event=eq.${next.id}`);
      const tf = new Map<number, number>();
      for (const f of fx) for (const t of [f.team_h, f.team_a]) tf.set(t, (tf.get(t) ?? 0) + 1);
      const proj = new Map((await all<{ player_id: number; xpts: number; p_play: number }>('projections', `select=player_id,xpts,p_play&gw=eq.${next.id}&player_id=in.(${ids.join(',')})`)).map((r) => [r.player_id, r]));
      const [chips] = await db<{ value: { gws: number[]; chips: { name: string; verdict: string; reason: string }[] } }[]>('GET', 'meta?select=value&key=eq.chips');
      const chipNow = chips?.value.gws[0] === next.id ? chips.value.chips.find((c) => c.verdict === 'play-now') : undefined;
      const items = deadlineChecklist({
        gw: next.id, picks: sq.picks, players, teamFixtures: tf,
        xp: (id) => (proj.get(id) ? Number(proj.get(id)!.xpts) : undefined), pPlay: (id) => (proj.get(id) ? Number(proj.get(id)!.p_play) : undefined),
        freeTransfers: sq.free_transfers, pendingTransfers: sq.pending.filter((m) => m.kind === 'transfer').length,
        chipThisWeek: chipNow ? { name: chipNow.name, reason: chipNow.reason } : null,
        chipPlayed: sq.pending.find((m) => m.kind === 'chip')?.name ?? null,
      });
      const issues = items.filter((i) => i.level !== 'ok');
      out.push({
        key: `deadline${which}_gw${next.id}`, kind: 'deadline', url: '/chips',
        title: `GW${next.id} deadline ${which === '2' ? 'in 2 hours' : 'in 24 hours'}: ${lagosWhen(next.deadline_utc)}`,
        body: issues.length ? `${issues.length} to check: ${issues.slice(0, 3).map((i) => i.title).join(' · ')}` : 'All set: no problems found in your team.',
      });
    }
  }

  // 1b. The plan changed in the last day before the deadline (e.g. after a pre-deadline refresh run)
  if (next && new Date(next.deadline_utc).getTime() - now.getTime() < 30 * 3.6e6) {
    const [pm] = await db<{ value: { gw: number; headline: string; moves: { out: number; in: number }[]; captain: { captain: number } } }[]>('GET', 'meta?select=value&key=eq.plan');
    const [ps] = await db<{ value: { sig: string } }[]>('GET', 'meta?select=value&key=eq.notify_plan_sig');
    if (pm && pm.value.gw === next.id) {
      const sig = planSignature(pm.value);
      if (ps && ps.value.sig !== sig && ps.value.sig.startsWith(`${next.id}|`)) {
        const names = new Map((await all<{ id: number; web_name: string }>('players', `select=id,web_name&id=in.(${[...pm.value.moves.flatMap((m) => [m.out, m.in]), pm.value.captain.captain].join(',')})`)).map((p) => [p.id, p.web_name]));
        const mv = pm.value.moves.map((m) => `${names.get(m.out)} → ${names.get(m.in)}`).join(', ');
        out.push({ key: `plan_${sig}`, kind: 'deadline', url: '/transfers', title: `GW${next.id} plan changed before the deadline`,
          body: `${mv ? `Now: ${mv}. ` : 'Now: no transfer. '}Captain ${names.get(pm.value.captain.captain)}. ${pm.value.headline}` });
      }
      if (!ps || ps.value.sig !== sig) await setMeta('notify_plan_sig', { sig });
    }
  }

  // 2. Injury / availability changes for your players (compared with the last check)
  const [snap] = await db<{ value: Record<string, string> }[]>('GET', 'meta?select=value&key=eq.notify_status');
  const nowSnap: Record<string, string> = {};
  const changes: string[] = [];
  for (const id of ids) {
    const p = players.get(id);
    if (!p) continue;
    const key = `${p.status}|${p.chance_next ?? 100}`;
    nowSnap[id] = key;
    const before = snap?.value[id];
    if (snap && before && before !== key) {
      const fit = p.status === 'a' && (p.chance_next ?? 100) === 100;
      changes.push(fit ? `${p.web_name} is back to full fitness` : `${p.web_name}: ${p.chance_next ?? 0}% to play${p.news ? ` (${p.news})` : ''}`);
    }
  }
  await setMeta('notify_status', nowSnap);
  if (changes.length) {
    out.push({ key: `injury_${now.toISOString().slice(0, 13)}_${changes.length}`, kind: 'injury', url: '/team',
      title: changes.length === 1 ? 'Team news for one of your players' : `Team news for ${changes.length} of your players`, body: changes.join(' · ') });
  }

  // 3. Price alerts (from tonight's evening job)
  const [pa] = await db<{ value: { at: string; items: { text: string }[] } }[]>('GET', 'meta?select=value&key=eq.price_alerts');
  if (pa && pa.value.items.length && now.getTime() - new Date(pa.value.at).getTime() < 3 * 3.6e6) {
    out.push({ key: `price_${pa.value.at.slice(0, 10)}`, kind: 'price', url: '/transfers',
      title: `Price changes tonight affect ${pa.value.items.length} planned move${pa.value.items.length > 1 ? 's' : ''}`, body: pa.value.items.map((i) => i.text).join(' ') });
  }

  // 4. New double / blank Gameweeks
  const [sc] = await db<{ value: { at: string; after: Record<string, { double: string[]; blank: string[] }> } }[]>('GET', 'meta?select=value&key=eq.gw_shapes_changed');
  if (sc && now.getTime() - new Date(sc.value.at).getTime() < 2 * 86400000) {
    const lines = Object.entries(sc.value.after).map(([gw, s]) => `GW${gw}: ${[s.double.length ? `double for ${s.double.join(', ')}` : '', s.blank.length ? `blank for ${s.blank.join(', ')}` : ''].filter(Boolean).join('; ')}`);
    out.push({ key: `fixtures_${sc.value.at}`, kind: 'fixtures', url: '/chips', title: 'Double or blank Gameweeks changed', body: `${lines.slice(0, 3).join(' · ')}. Your chip plan has been redone.` });
  }

  // 5. First-half chip deadline (7, 3 and 1 day before GW19)
  const firstHalf = (sq.chips_left ?? []).filter((c) => c.stop_event <= 19);
  const gw19 = events.find((e) => e.id === 19);
  if (firstHalf.length && gw19 && new Date(gw19.deadline_utc) > now) {
    const days = (new Date(gw19.deadline_utc).getTime() - now.getTime()) / 86400000;
    const mark = days <= 1 ? 1 : days <= 3 ? 3 : days <= 7 ? 7 : null;
    if (mark) {
      const names: Record<string, string> = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
      out.push({ key: `chips${mark}d_gw19`, kind: 'chips', url: '/chips',
        title: `${firstHalf.length} first-half chip${firstHalf.length > 1 ? 's' : ''} expire in ${mark === 1 ? 'under a day' : `${mark} days`}`,
        body: `${firstHalf.map((c) => names[c.name] ?? c.name).join(', ')} must be played by the GW19 deadline (${lagosWhen(gw19.deadline_utc)} Lagos). See the chip plan.` });
    }
  }

  // 6. Gameweek summary once scores are final (needs FPL: GitHub jobs only)
  const final = [...events].reverse().find((e) => e.finished && e.data_checked);
  if (final && fpl) {
    const [st] = await db<{ team_id: number | null }[]>('GET', 'settings?select=team_id&id=eq.1');
    if (st?.team_id) {
      const done = await db<{ key: string }[]>('GET', `notifications_log?select=key&key=eq.summary_gw${final.id}`);
      if (!done.length) {
        const hist = await fpl<{ current: { event: number; points: number; overall_rank: number; event_transfers_cost: number }[] }>(`entry/${st.team_id}/history/`);
        const g = hist.current.find((x) => x.event === final.id), prev = hist.current.find((x) => x.event === final.id - 1);
        if (g) {
          const move = prev ? (g.overall_rank < prev.overall_rank ? '▲' : g.overall_rank > prev.overall_rank ? '▼' : '=') : '';
          out.push({ key: `summary_gw${final.id}`, kind: 'summary', url: '/team',
            title: `GW${final.id} final: ${g.points - g.event_transfers_cost} points`,
            body: `Average ${final.average_score ?? '?'}, highest ${final.highest_score ?? '?'}. Overall rank ${g.overall_rank.toLocaleString('en-GB')} ${move}${g.event_transfers_cost ? ` (after a −${g.event_transfers_cost} hit)` : ''}.` });
        }
      }
    }
  }
  return out;
}

/** Log new alerts, then deliver everything not yet sent. Returns a one-line summary. */
export async function runNotify(D: Db, send: Sender, fpl?: Fpl, now = new Date()): Promise<string> {
  const { db, all } = D;
  let subs: Sub[];
  try { subs = await all<Sub>('push_subscriptions', 'select=endpoint,p256dh,auth'); } catch {
    return 'Notification tables not set up yet (run supabase/migrations/0004_push.sql): nothing sent.';
  }
  const [settings] = await db<{ alerts: Record<string, boolean> | null; quiet_start: string; quiet_end: string }[]>('GET', 'settings?select=alerts,quiet_start,quiet_end&id=eq.1');
  const alerts = settings?.alerts ?? {};
  const quiet = inQuiet(settings?.quiet_start ?? '23:00', settings?.quiet_end ?? '07:00', now);

  for (const m of await buildMessages(D, fpl)) {
    if (alerts[m.kind] === false) continue;
    const seen = await db<{ key: string }[]>('GET', `notifications_log?select=key&key=eq.${encodeURIComponent(m.key)}`);
    if (seen.length) continue;
    await db('POST', 'notifications_log', { key: m.key, kind: m.kind, title: m.title, body: m.body, url: m.url }, 'return=minimal');
  }

  const pending = await db<{ key: string; kind: string; title: string; body: string; url: string | null; created_at: string }[]>('GET', 'notifications_log?select=*&sent_at=is.null&order=created_at');
  let sent = 0;
  for (const n of pending) {
    const urgent = n.key.startsWith('deadline2_') || n.key.startsWith('chips1d_') || n.kind === 'test';
    if (quiet && !urgent) continue;
    if (now.getTime() - new Date(n.created_at).getTime() > 36 * 3.6e6) {   // too old to be useful: skip it
      await db('PATCH', `notifications_log?key=eq.${encodeURIComponent(n.key)}`, { sent_at: now.toISOString(), delivered: 0 }, 'return=minimal');
      continue;
    }
    let ok = 0;
    for (const s of subs) {
      const r = await send(s, JSON.stringify({ title: n.title, body: n.body, url: n.url ?? '/team', tag: n.kind }));
      if (r === 'ok') { ok++; await db('PATCH', `push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { last_ok: now.toISOString() }, 'return=minimal'); }
      else if (r === 'gone') await db('DELETE', `push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`);
    }
    await db('PATCH', `notifications_log?key=eq.${encodeURIComponent(n.key)}`, { sent_at: now.toISOString(), delivered: ok }, 'return=minimal');
    sent++;
  }
  return `notify: ${sent} sent, ${pending.length - sent} held${quiet ? ' (quiet hours)' : ''}, ${subs.length} device(s)`;
}
