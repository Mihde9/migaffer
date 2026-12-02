import { useState } from 'react';
import type { Advice } from '@shared/advice.ts';
import { useStore } from '@/lib/store';

type Kind = 'keep' | 'mustBuy' | 'avoid';
const LABEL: Record<Kind, string> = { keep: 'Keep', mustBuy: 'Must buy', avoid: 'Avoid' };
const STYLE: Record<Kind, string> = { keep: 'bg-good text-white', mustBuy: 'bg-pl-cyan text-pl-purple', avoid: 'bg-bad text-white' };

function useRules() {
  const st = useStore();
  const rules = { keep: [] as number[], mustBuy: [] as number[], avoid: [] as number[], ...(st.settings?.plan_rules ?? {}) };
  const save = async (next: typeof rules) => {
    try { await st.saveSettings({ plan_rules: next }); } catch (e) {
      const m = (e as Error).message;
      throw new Error(/plan_rules/.test(m) ? 'Run supabase/migrations/0007_plan_rules.sql in Supabase first.' : m);
    }
  };
  return { st, rules, save };
}

/** Keep / Must buy / Avoid buttons for one player (on the player card). */
export function RuleButtons({ playerId }: { playerId: number }) {
  const { st, rules, save } = useRules();
  const [err, setErr] = useState<string | null>(null);
  const owned = !!st.working?.picks.some((p) => p.element === playerId);
  const cur = (['keep', 'mustBuy', 'avoid'] as Kind[]).find((k) => rules[k].includes(playerId));
  const kinds: Kind[] = owned ? ['keep', 'avoid'] : ['mustBuy', 'avoid'];
  const set = async (k: Kind) => {
    setErr(null);
    const next = { keep: rules.keep.filter((x) => x !== playerId), mustBuy: rules.mustBuy.filter((x) => x !== playerId), avoid: rules.avoid.filter((x) => x !== playerId) };
    if (cur !== k) next[k] = [...next[k], playerId];
    try { await save(next); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12px]"><b>Your rule</b> <span className="text-ink-soft">{owned ? 'never sell, or sell him' : 'buy him this week, or never'}</span></div>
        <div className="flex gap-1 shrink-0">
          {kinds.map((k) => (
            <button key={k} onClick={() => set(k)} className={`rounded-full font-bold text-xs px-2.5 py-1 ${cur === k ? STYLE[k] : 'bg-surface text-ink-soft'}`}>{LABEL[k]}</button>
          ))}
        </div>
      </div>
      {err && <p className="text-[11px] text-bad">{err}</p>}
    </div>
  );
}

/** Your rules on the Advice tab, what they cost, and a re-plan button. */
export function RulesCard({ plan, onReplan, busy }: { plan?: Advice; onReplan: () => void; busy: boolean }) {
  const { st, rules, save } = useRules();
  const name = (id: number) => st.players.get(id)?.web_name ?? `#${id}`;
  const all = (['keep', 'mustBuy', 'avoid'] as Kind[]).flatMap((k) => rules[k].map((id) => ({ k, id })));
  const key = (r: { keep?: number[]; mustBuy?: number[]; avoid?: number[] } | undefined) =>
    (['keep', 'mustBuy', 'avoid'] as Kind[]).map((k) => [...(r?.[k] ?? [])].sort().join(',')).join('|');
  // The plan's rules are filtered to ones that apply; compare only rules that apply (owned / not owned).
  const own = new Set(st.working?.picks.map((p) => p.element));
  const applies = { keep: rules.keep.filter((i) => own.has(i)), mustBuy: rules.mustBuy.filter((i) => !own.has(i)), avoid: rules.avoid };
  const changed = key(applies) !== key(plan?.rules);
  if (!all.length && !plan?.rules) return null;
  const remove = (k: Kind, id: number) => save({ ...rules, [k]: rules[k].filter((x) => x !== id) }).catch(() => {});
  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-baseline justify-between">
        <div className="font-bold">Your rules</div>
        <span className="text-[11px] text-ink-soft">add or change them on any player's card</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {all.map(({ k, id }) => (
          <button key={`${k}${id}`} onClick={() => remove(k, id)} className={`rounded-full text-xs font-bold pl-2.5 pr-2 py-1 ${STYLE[k]}`}>
            {LABEL[k]}: {name(id)} ✕
          </button>
        ))}
      </div>
      {plan?.rules && !changed && (
        <p className="text-sm">
          {plan.rules.cost >= 0.05
            ? <>Your rules cost <b className="text-bad">−{plan.rules.cost.toFixed(1)} pts</b> over {plan.window.length} Gameweeks compared with MiGaffer's free choice{plan.rules.free_moves.length ? <> ({plan.rules.free_moves.map((m) => `${name(m.out)} → ${name(m.in)}`).join(', ')})</> : ' (no transfer)'}.</>
            : <span className="text-good">Your rules cost nothing: MiGaffer's best plan already fits them.</span>}
        </p>
      )}
      {changed && (
        <div className="flex items-center justify-between gap-2 text-sm rounded-lg bg-warn/15 px-2.5 py-2">
          <span>Your rules changed since this plan was made.</span>
          <button className="btn !py-1.5 shrink-0" disabled={busy} onClick={onReplan}>{busy ? 'Planning…' : 'Re-plan'}</button>
        </div>
      )}
    </div>
  );
}
