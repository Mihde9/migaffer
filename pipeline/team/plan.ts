// Daily plan on GitHub Actions: projections + working squad -> optimiser (HiGHS) -> advice in fpl.meta.
//   node --experimental-strip-types pipeline/team/plan.ts
import { createRequire } from 'node:module';
import { buildAdvice, type AdvPlayer, type MatchRow, type ProjCell } from '../../supabase/functions/_shared/advice.ts';
import { all, db, setMeta } from './supa.ts';

const require = createRequire(import.meta.url);

async function main() {
  const [sq] = await db<{ gw: number; picks: { element: number; selling_price: number; position: number; is_captain: boolean; is_vice_captain: boolean }[]; bank: number; free_transfers: number }[]>(
    'GET', 'squads?select=*&kind=eq.working');
  if (!sq) { console.log('No squad yet: nothing to plan.'); return; }
  const [settings] = await db<{ plan_horizon: number; hit_margin: number }[]>('GET', 'settings?select=plan_horizon,hit_margin&id=eq.1');
  const players = await all<AdvPlayer>('players', 'select=id,web_name,pos,team,now_cost,status,chance_next,news,selected_by,xg90,xa90,form,price_change_percent,price_change_projections');
  const proj = await all<ProjCell & { player_id: number; gw: number }>('projections', 'select=player_id,gw,xpts,p_play,p_start,p10,p90,p_return,p_haul');
  const matches = await all<MatchRow>('match_model', 'select=event,team_h,team_a,xg_h,xg_a,p_cs_h,p_cs_a');
  const teams = await all<{ id: number; short_name: string }>('teams', 'select=id,short_name');
  const pm = new Map(proj.map((r) => [`${r.player_id}|${r.gw}`, {
    xpts: Number(r.xpts), p_play: Number(r.p_play), p_start: Number(r.p_start), p10: r.p10, p90: r.p90, p_return: Number(r.p_return), p_haul: Number(r.p_haul),
  }]));
  const projGws = [...new Set(proj.map((r) => r.gw))].sort((a, b) => a - b);
  const horizon = Math.max(1, Math.min(settings?.plan_horizon ?? 5, 6));
  const gws = projGws.filter((g) => g >= sq.gw).slice(0, horizon);
  if (!gws.length) { console.log('No projections for the next Gameweek yet.'); return; }

  const highs = await require('highs')();
  const advice = buildAdvice({
    squad: sq.picks, bank: sq.bank, freeTransfers: Math.max(0, sq.free_transfers), gws,
    players: players.map((p) => ({ ...p, now_cost: Number(p.now_cost), selected_by: p.selected_by === null ? null : Number(p.selected_by),
      xg90: p.xg90 === null ? null : Number(p.xg90), xa90: p.xa90 === null ? null : Number(p.xa90), form: p.form === null ? null : Number(p.form) })),
    proj: (id, gw) => pm.get(`${id}|${gw}`), matches: matches.map((m) => ({ ...m, xg_h: Number(m.xg_h), xg_a: Number(m.xg_a) })),
    teamShort: new Map(teams.map((t) => [t.id, t.short_name])), hitMargin: Number(settings?.hit_margin ?? 2),
  }, (lp, o) => highs.solve(lp, o));
  await setMeta('plan', advice);
  await setMeta(`plan_gw${advice.gw}`, advice);   // kept for the transfer review after the Gameweek
  console.log(`Plan GW${advice.gw} (${advice.seconds.toFixed(1)}s): ${advice.headline}`);
}

main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
