// Swap advice for one player in your squad: the plan's suggested replacement if the plan sells him,
// otherwise the best like-for-like replacement you can afford. Reasons come from the same code as the
// Advice tab (moveCard), so they always agree.
import { moveCard, type AdvPlayer, type AdviceCtx, type MoveCard } from '@shared/advice.ts';
import { planState } from './replan';
import type { Store } from './store';
import type { SquadRow } from './types';

export interface SwapAdvice {
  source: 'plan' | 'best';          // plan = MiGaffer's plan sells him; best = like-for-like if you want to
  card: MoveCard;
  sell: number; cost: number; bankAfter: number;
  free: boolean;                    // uses a free transfer (else −4)
  alternatives: { id: number; gain_window: number; cost: number }[];
}

function windowGws(st: Store, squad: SquadRow): number[] {
  return [...new Set([...st.proj.values()].flatMap((m) => [...m.keys()]))].filter((g) => g >= squad.gw).sort((a, b) => a - b)
    .slice(0, Math.max(1, Math.min(st.settings?.plan_horizon ?? 5, 6)));
}

export function adviceCtx(st: Store, squad: SquadRow): AdviceCtx {
  return {
    squad: squad.picks, bank: squad.bank, freeTransfers: Math.max(0, squad.free_transfers), gws: windowGws(st, squad),
    players: [...st.players.values()] as unknown as AdvPlayer[],
    proj: (id, gw) => st.proj.get(id)?.get(gw),
    matches: st.matches, teamShort: new Map([...st.teams.values()].map((t) => [t.id, t.short_name])),
    hitMargin: Number(st.settings?.hit_margin ?? 2),
  };
}

/** Players the plan sells this week (not yet marked as made), for the SELL badges. */
export function planSells(st: Store, squad: SquadRow | null, real: boolean): Map<number, number> {
  const out = new Map<number, number>();
  const plan = st.meta.plan;
  if (!real || !plan || !squad) return out;
  const state = planState(plan, squad);
  if (state === 'stale') return out;
  const owned = new Set(squad.picks.map((p) => p.element));
  for (const m of plan.moves) if (owned.has(m.out)) out.set(m.out, m.in);
  return out;
}

export function swapAdvice(st: Store, squad: SquadRow, outId: number, real: boolean): SwapAdvice | null {
  if (!st.proj.size) return null;
  const ctx = adviceCtx(st, squad);
  if (!ctx.gws.length) return null;
  const players = new Map(ctx.players.map((p) => [p.id, p]));
  const out = players.get(outId);
  const pick = squad.picks.find((p) => p.element === outId);
  if (!out || !pick) return null;
  const budget = squad.bank + pick.selling_price;
  const owned = new Set(squad.picks.map((p) => p.element));
  const clubCount = new Map<number, number>();
  for (const p of squad.picks) {
    if (p.element === outId) continue;
    const t = players.get(p.element)?.team;
    if (t) clubCount.set(t, (clubCount.get(t) ?? 0) + 1);
  }
  const total = (id: number) => ctx.gws.reduce((a, g) => a + (ctx.proj(id, g)?.xpts ?? 0), 0);
  const options = ctx.players
    .filter((p) => p.pos === out.pos && !owned.has(p.id) && p.status !== 'u' && p.status !== 'n'
      && p.now_cost <= budget && (clubCount.get(p.team) ?? 0) < 3)
    .map((p) => ({ id: p.id, v: total(p.id), cost: p.now_cost }))
    .sort((a, b) => b.v - a.v);
  const base = total(outId);

  const planIn = planSells(st, squad, real).get(outId);
  const inId = planIn ?? options[0]?.id;
  if (!inId) return null;
  const card = moveCard(ctx, outId, inId, players);
  const cost = players.get(inId)?.now_cost ?? 0;
  const wcfh = squad.pending.some((m) => m.kind === 'chip' && (m.name === 'wildcard' || m.name === 'freehit'));
  return {
    source: planIn ? 'plan' : 'best', card,
    sell: pick.selling_price, cost, bankAfter: squad.bank + pick.selling_price - cost,
    free: wcfh || squad.free_transfers > 0,
    alternatives: options.filter((o) => o.id !== inId).slice(0, 2).map((o) => ({ id: o.id, gain_window: o.v - base, cost: o.cost })),
  };
}
