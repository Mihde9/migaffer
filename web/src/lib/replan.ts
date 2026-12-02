import { squadSignature, type Advice } from '@shared/advice.ts';
import type { Store } from './store';
import type { PlanRequest } from './planWorker';
import type { SquadRow } from './types';

/** Re-plans a squad (your working squad or a what-if) in the browser with the same optimiser as the daily job. */
export function replan(st: Store, squad: SquadRow, useRules = true): Promise<Advice> {
  const gws = [...new Set([...st.proj.values()].flatMap((m) => [...m.keys()]))].filter((g) => g >= squad.gw).sort((a, b) => a - b)
    .slice(0, Math.max(1, Math.min(st.settings?.plan_horizon ?? 5, 6)));
  const proj: PlanRequest['proj'] = [];
  for (const [id, byGw] of st.proj) for (const [gw, p] of byGw) proj.push([`${id}|${gw}`, p]);
  const req: PlanRequest = {
    squad: squad.picks, bank: squad.bank, freeTransfers: Math.max(0, squad.free_transfers), gws,
    players: [...st.players.values()].map((p) => ({ ...p })), proj, matches: st.matches,
    teamShort: [...st.teams.values()].map((t) => [t.id, t.short_name]), hitMargin: Number(st.settings?.hit_margin ?? 2),
    rules: useRules ? st.settings?.plan_rules : undefined,
  };
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./planWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { w.terminate(); e.data.ok ? resolve(e.data.advice) : reject(new Error(e.data.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Planner failed to start.')); };
    w.postMessage(req);
  });
}

export type PlanState = 'fresh' | 'partial' | 'done' | 'stale';

/** Where your squad stands against the plan: untouched (fresh), some of its moves made (partial),
 *  all made (done), or changed in another way (stale: re-plan). Undoes the plan's own transfers
 *  found in your pending moves and compares with the squad the plan was made for. */
export function planState(plan: Advice | undefined, squad: SquadRow | null): PlanState {
  if (!plan || !squad || plan.gw !== squad.gw) return 'stale';
  const sig = (picks: number[], bank: number, ft: number) => squadSignature(picks.map((element) => ({ element })), bank, Math.max(0, ft));
  if (plan.squad_signature === sig(squad.picks.map((p) => p.element), squad.bank, squad.free_transfers)) {
    return plan.moves.length ? 'fresh' : 'done';
  }
  const planned = new Set(plan.moves.map((m) => `${m.out}>${m.in}`));
  const made = squad.pending.filter((m) => m.kind === 'transfer' && planned.has(`${m.out}>${m.in}`)) as { out: number; in: number; sell: number; cost: number }[];
  if (!made.length) return 'stale';
  let picks = squad.picks.map((p) => p.element);
  let bank = squad.bank;
  for (const m of made) { picks = picks.map((e) => (e === m.in ? m.out : e)); bank += m.cost - m.sell; }
  const ft = squad.free_transfers + made.length;
  if (plan.squad_signature !== sig(picks, bank, ft)) return 'stale';
  return made.length === plan.moves.length ? 'done' : 'partial';
}

export function isStale(plan: Advice | undefined, squad: SquadRow | null): boolean {
  return planState(plan, squad) === 'stale';
}
