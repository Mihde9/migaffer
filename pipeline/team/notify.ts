// Phone notifications (Web Push / VAPID), run at the end of each scheduled job.
// Decides what is due, respects your alert switches and quiet hours, never sends the same alert twice
// (fpl.notifications_log keys), holds alerts during quiet hours and sends them once they end.
//   node --experimental-strip-types pipeline/team/notify.ts [--refresh-players]
// --refresh-players: first refresh availability (status / chance / news) from FPL (deadline-day check-ins).
import { createRequire } from 'node:module';
import { deadlineChecklist, type CheckPlayer } from '../../supabase/functions/_shared/checklist.ts';
import { all, db, setMeta } from './supa.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push');
const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
const TZ = 'Africa/Lagos';
const POS: Record<number, string> = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

interface Msg { key: string; kind: string; title: string; body: string; url: string; urgent?: boolean }
interface Sub { endpoint: string; p256dh: string; auth: string }

const lagosHM = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const lagosWhen = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
function inQuiet(start: string, end: string, now = new Date()): boolean {
  const t = lagosHM(now), s = start.slice(0, 5), e = end.slice(0, 5);
  return s <= e ? t >= s && t < e : t >= s || t < e;   // window may cross midnight (23:00–07:00)
}

async function fpl<T>(path: string): Promise<T> {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA } });
    if (r.ok) return (await r.json()) as T;
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
  }
  throw new Error(`FPL ${path} failed`);
}

/** Deadline-day check-ins: refresh flags and news from FPL so the reminders use the latest team news. */
async function refreshPlayers() {
  const bs = await fpl<{ elements: { id: number; web_name: string; team: number; element_type: number; now_cost: number; status: string; chance_of_playing_next_round: number | null; news: string; news_added: string | null }[] }>('bootstrap-static/');
  const rows = bs.elements.map((e) => ({ id: e.id, web_name: e.web_name, team: e.team, pos: POS[e.element_type], now_cost: e.now_cost,
    status: e.status, chance_next: e.chance_of_playing_next_round, news: e.news || null, news_added: e.news_added, updated_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += 500) await db('POST', 'players?on_conflict=id', rows.slice(i, i + 500), 'resolution=merge-duplicates,return=minimal');
  console.log(`refreshed availability for ${rows.length} players`);
}

async function buildMessages(): Promise<Msg[]> {
  const out: Msg[] = [];
  const now = new Date();
  const events = await all<{ id: number; deadline_utc: string; finished: boolean; data_checked: boolean; average_score: number | null; highest_score: number | null }>('events', 'select=id,deadline_utc,finished,data_checked,average_score,highest_score&order=id');
  const [sq] = await db<{ gw: number; picks: { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }[]; free_transfers: number; pending: { kind: string; name?: string }[]; chips_left: { name: string; stop_event: number }[] }[]>('GET', 'squads?select=*&kind=eq.working');
  if (!sq) return out;
  const ids = sq.picks.map((p) => p.element);
  const players = new Map((await all<CheckPlayer & { now_cost: number }>('players', `select=id,web_name,pos,team,status,chance_next,news&id=in.(${ids.join(',')})`)).map((p) => [p.id, p]));
  const name = (id: number) => players.get(id)?.web_name ?? `#${id}`;

  // 1. Deadline reminders (24 h and ~2 h before), with the checklist
  const next = events.find((e) => new Date(e.deadline_utc) > now);
  if (next) {
    const h = (new Date(next.deadline_utc).getTime() - now.getTime()) / 3.6e6;
    const which = h <= 3.5 && h >= 0.25 ? '2' : h >= 18 && h <= 30 ? '24' : null;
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
        key: `deadline${which}_gw${next.id}`, kind: 'deadline', urgent: which === '2', url: '/chips',
        title: `GW${next.id} deadline ${which === '2' ? 'in about 2 hours' : 'tomorrow'}: ${lagosWhen(next.deadline_utc)}`,
        body: issues.length ? `${issues.length} to check: ${issues.slice(0, 3).map((i) => i.title).join(' · ')}` : 'All set: no problems found in your team.',
      });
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
      out.push({ key: `chips${mark}d_gw19`, kind: 'chips', url: '/chips', urgent: mark === 1,
        title: `${firstHalf.length} first-half chip${firstHalf.length > 1 ? 's' : ''} expire in ${mark === 1 ? 'under a day' : `${mark} days`}`,
        body: `${firstHalf.map((c) => names[c.name] ?? c.name).join(', ')} must be played by the GW19 deadline (${lagosWhen(gw19.deadline_utc)} Lagos). See the chip plan.` });
    }
  }

  // 6. Gameweek summary once scores are final
  const final = [...events].reverse().find((e) => e.finished && e.data_checked);
  if (final) {
    const [st] = await db<{ team_id: number | null }[]>('GET', 'settings?select=team_id&id=eq.1');
    if (st?.team_id) {
      const done = await db<{ key: string }[]>('GET', `notifications_log?select=key&key=eq.summary_gw${final.id}`);
      if (!done.length) {
        const hist = await fpl<{ current: { event: number; points: number; overall_rank: number; event_transfers_cost: number; rank: number | null }[] }>(`entry/${st.team_id}/history/`);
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

async function main() {
  if (process.argv.includes('--refresh-players')) await refreshPlayers();
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { console.log('VAPID keys not set: nothing sent.'); return; }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://migaffer.netlify.app', pub, priv);

  const [settings] = await db<{ alerts: Record<string, boolean> | null; quiet_start: string; quiet_end: string }[]>('GET', 'settings?select=alerts,quiet_start,quiet_end&id=eq.1');
  const alerts = settings?.alerts ?? {};
  const quiet = inQuiet(settings?.quiet_start ?? '23:00', settings?.quiet_end ?? '07:00');
  let subs: Sub[];
  try {
    subs = await all<Sub>('push_subscriptions', 'select=endpoint,p256dh,auth');
  } catch {
    console.log('Notification tables not set up yet (run supabase/migrations/0004_push.sql): nothing sent.');
    return;
  }

  // New alerts -> the log (skipping ones already logged and switched-off kinds).
  for (const m of await buildMessages()) {
    if (alerts[m.kind] === false) continue;
    const seen = await db<{ key: string }[]>('GET', `notifications_log?select=key&key=eq.${encodeURIComponent(m.key)}`);
    if (seen.length) continue;
    await db('POST', 'notifications_log', { key: m.key, kind: m.kind, title: m.title, body: m.body, url: m.url }, 'return=minimal');
  }

  // Deliver everything not yet sent (held items wait for quiet hours to end; urgent ones go now).
  const pending = await db<{ key: string; kind: string; title: string; body: string; url: string | null; created_at: string }[]>('GET', 'notifications_log?select=*&sent_at=is.null&order=created_at');
  let sent = 0;
  for (const n of pending) {
    const urgent = n.key.startsWith('deadline2_') || n.key.startsWith('chips1d_') || n.kind === 'test';
    if (quiet && !urgent) continue;
    if (Date.now() - new Date(n.created_at).getTime() > 36 * 3.6e6) {   // too old to be useful: mark skipped
      await db('PATCH', `notifications_log?key=eq.${encodeURIComponent(n.key)}`, { sent_at: new Date().toISOString(), delivered: 0 }, 'return=minimal');
      continue;
    }
    let ok = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: n.title, body: n.body, url: n.url ?? '/team', tag: n.kind }), { TTL: 6 * 3600, urgency: 'high' });
        ok++;
        await db('PATCH', `push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { last_ok: new Date().toISOString() }, 'return=minimal');
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db('DELETE', `push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`);   // phone dropped it
        else console.warn('push failed', code);
      }
    }
    await db('PATCH', `notifications_log?key=eq.${encodeURIComponent(n.key)}`, { sent_at: new Date().toISOString(), delivered: ok }, 'return=minimal');
    sent++;
    console.log(`sent "${n.title}" to ${ok}/${subs.length} device(s)`);
  }
  console.log(`notify: ${sent} sent, ${pending.length - sent} held${quiet ? ' (quiet hours)' : ''}, ${subs.length} device(s)`);
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
