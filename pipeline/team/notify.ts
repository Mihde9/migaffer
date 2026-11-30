// Phone notifications from the GitHub jobs (Node). The rules live in supabase/functions/_shared/notify_core.ts
// and also run every 15 minutes on the Supabase scheduler; this adds the parts that need FPL itself:
// a fresh team-news refresh (--refresh-players) and the Gameweek summary.
//   node --experimental-strip-types pipeline/team/notify.ts [--refresh-players]
import { createRequire } from 'node:module';
import { restDb, runNotify, type Sender } from '../../supabase/functions/_shared/notify_core.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push');
const FPL = 'https://fantasy.premierleague.com/api/';
const UA = 'MiGaffer/0.2 (personal FPL assistant; low-volume, cached)';
const POS: Record<number, string> = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

async function fpl<T>(path: string): Promise<T> {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(FPL + path, { headers: { 'User-Agent': UA } });
    if (r.ok) return (await r.json()) as T;
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
  }
  throw new Error(`FPL ${path} failed`);
}

async function main() {
  const D = restDb(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');
  if (process.argv.includes('--refresh-players')) {
    // Deadline-day check-in: latest flags and news, so the reminders use current team news.
    const bs = await fpl<{ elements: { id: number; web_name: string; team: number; element_type: number; now_cost: number; status: string; chance_of_playing_next_round: number | null; news: string; news_added: string | null }[] }>('bootstrap-static/');
    const rows = bs.elements.map((e) => ({ id: e.id, web_name: e.web_name, team: e.team, pos: POS[e.element_type], now_cost: e.now_cost,
      status: e.status, chance_next: e.chance_of_playing_next_round, news: e.news || null, news_added: e.news_added, updated_at: new Date().toISOString() }));
    for (let i = 0; i < rows.length; i += 500) await D.db('POST', 'players?on_conflict=id', rows.slice(i, i + 500), 'resolution=merge-duplicates,return=minimal');
    console.log(`refreshed availability for ${rows.length} players`);
  }
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { console.log('VAPID keys not set: nothing sent.'); return; }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://migaffer.netlify.app', pub, priv);
  const send: Sender = async (s, payload) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: 'high' });
      return 'ok';
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      return code === 404 || code === 410 ? 'gone' : 'error';
    }
  };
  console.log(await runNotify(D, send, fpl));
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
