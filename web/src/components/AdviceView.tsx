import { useState } from 'react';
import type { Advice, MoveCard } from '@shared/advice.ts';
import type { Move } from '@shared/squad.ts';
import { planState, replan } from '@/lib/replan';
import { useStore } from '@/lib/store';
import { ago, money } from '@/lib/time';
import type { SquadRow } from '@/lib/types';
import { explainMoveMessage } from '@/lib/claude';
import { ClaudeCheck, CopyButton } from './ClaudeCheck';
import { RulesCard } from './PlanRules';
import { Shirt } from './Shirt';

const sign = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
const CONF: Record<string, string> = { High: 'bg-good/20 text-good', Medium: 'bg-warn/20 text-warn', Low: 'bg-surface-2 text-ink-soft' };

/** Swaps (Mark-as-made "bench" moves) that turn the current slots into the suggested 11 and bench order. */
export function lineupSwaps(squad: SquadRow, bench: number[]): Move[] {
  const slots = new Map(squad.picks.map((p) => [p.position, p.element]));
  const moves: Move[] = [];
  bench.forEach((target, k) => {
    const pos = 12 + k;
    const cur = slots.get(pos)!;
    if (cur === target) return;
    const where = [...slots].find(([, e]) => e === target)?.[0];
    if (where === undefined) return;
    slots.set(pos, target); slots.set(where, cur);
    moves.push({ kind: 'bench', payload: { a: cur, b: target } });
  });
  return moves;
}

/** readOnly: a what-if plan (no Mark as made). plan/onPlan default to your real squad's daily plan. */
export function AdviceView({ squad, plan: planProp, onPlan, readOnly = false }: {
  squad: SquadRow; plan?: Advice; onPlan?: (a: Advice) => void; readOnly?: boolean;
}) {
  const st = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<number | null>(0);
  const plan = readOnly ? planProp : st.meta.plan;
  const savePlan = onPlan ?? st.setPlan;
  const state = planState(plan, squad);
  const stale = state === 'stale';
  const madeSet = new Set(squad.pending.filter((m) => m.kind === 'transfer').map((m) => `${(m as { out: number }).out}>${(m as { in: number }).in}`));
  // Captain and lineup are for the squad after this week's moves: available once they're all made.
  const afterMoves = state === 'done';
  const name = (id: number) => st.players.get(id)?.web_name ?? `#${id}`;
  const team = (id: number) => st.teams.get(st.players.get(id)?.team ?? 0)?.short_name;

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  const doReplan = () => run(async () => { savePlan(await replan(st, squad)); }, readOnly ? 'Planned this what-if squad.' : 'Re-planned for your current squad.');
  const markAll = (ms: Move[], ok: string) => run(async () => {
    if (readOnly) throw new Error('This is a what-if plan: make the moves in the what-if squad on My Team.');
    for (const m of ms) await st.addMove(m, 'suggestion');
  }, ok);

  // ---- Money: what each move sells for, costs, and does to the bank; free transfer or −4 hit.
  const pick = new Map(squad.picks.map((p) => [p.element, p]));
  const pendingT = new Map(squad.pending.filter((m) => m.kind === 'transfer')
    .map((m) => { const t = m as { out: number; in: number; sell: number; cost: number }; return [`${t.out}>${t.in}`, t] as const; }));
  const nowCost = (id: number) => st.players.get(id)?.now_cost ?? 0;
  const priceOf = (out: number, inn: number) => {
    const done = pendingT.get(`${out}>${inn}`);
    const pk = pick.get(out);
    return {
      sell: done ? done.sell : pk?.selling_price ?? nowCost(out),
      paid: done ? undefined : pk?.purchase_price,
      nowOut: nowCost(out),
      cost: done ? done.cost : nowCost(inn),
    };
  };
  const ledger = (moves: { out: number; in: number }[], startBank: number, freeTf: number): MoneyRow[] => {
    let bank = startBank;
    return moves.map((m, k) => {
      const p = priceOf(m.out, m.in);
      const before = bank;
      bank = bank + p.sell - p.cost;
      return { ...p, net: p.cost - p.sell, bankBefore: before, bankAfter: bank, free: k < freeTf, k: k + 1, of: freeTf };
    });
  };

  if (!st.proj.size) return <div className="card p-3 text-sm text-ink-soft">Advice appears after the first projections.</div>;
  if (!plan) {
    return (
      <div className="card p-3 space-y-2">
        <div className="font-bold">No plan yet</div>
        <p className="text-sm text-ink-soft">{readOnly ? 'Plan this what-if squad in your browser (about 30 seconds).' : 'The daily job makes one each morning. You can make one now in your browser (about 30 seconds).'}</p>
        <button className="btn" disabled={busy} onClick={doReplan}>{busy ? 'Planning…' : 'Plan now'}</button>
        {msg && <p className={`text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</p>}
      </div>
    );
  }
  const s = plan.summary;
  // Bank when the plan was made = today's bank with any of the plan's moves you've already made undone.
  const startBank = squad.bank + plan.moves.reduce((a, m) => {
    const d = pendingT.get(`${m.out}>${m.in}`);
    return d ? a + d.cost - d.sell : a;
  }, 0);
  const rows = ledger(plan.moves, startBank, s.ft_now);
  const sold = rows.reduce((a, r) => a + r.sell, 0), bought = rows.reduce((a, r) => a + r.cost, 0);
  const endBank = startBank + sold - bought;
  const hitPts = 4 * s.hits;
  return (
    <div className="space-y-2.5">
      {/* Headline */}
      <div className="rounded-3xl p-4 text-white space-y-2" style={{ background: 'linear-gradient(135deg, #37003c 0%, #5a0a66 55%, #e90052 140%)' }}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider text-white/70">MiGaffer's plan · GW{plan.gw}</span>
          <span className="text-[11px] text-white/60">made {ago(plan.made_at)}</span>
        </div>
        <div className="font-black text-xl leading-tight">{plan.action === 'transfer' ? 'Make these moves' : plan.action === 'save' ? 'Save your transfer' : 'Hold'}</div>
        <p className="text-sm text-white/85">{plan.headline}</p>
        <div className="grid grid-cols-3 gap-2 pt-1">
          <div><div className="text-[10px] uppercase text-white/60">Next GW</div><div className="font-black text-2xl leading-none">{sign(s.gain_next)}</div></div>
          <div><div className="text-[10px] uppercase text-white/60">{plan.window.length} GWs, after hits</div><div className="font-black text-2xl leading-none text-pl-green">{sign(s.gain_window)}</div></div>
          <div><div className="text-[10px] uppercase text-white/60">Hits</div><div className="font-black text-2xl leading-none">{s.hits ? `−${4 * s.hits}` : '0'}</div></div>
        </div>
      </div>

      {stale && (
        <div className="card p-3 flex items-center justify-between gap-2 text-sm">
          <span>Your squad has changed since this plan was made.</span>
          <button className="btn !py-1.5 shrink-0" disabled={busy} onClick={doReplan}>{busy ? 'Planning…' : 'Re-plan now'}</button>
        </div>
      )}
      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}

      {!readOnly && <ClaudeCheck squad={squad} plan={plan} onReplan={doReplan} busy={busy} />}
      {!readOnly && <RulesCard plan={plan} onReplan={doReplan} busy={busy} />}

      {/* Money and points for the whole plan */}
      {plan.moves.length > 0 && (
        <div className="card p-3">
          <div className="font-bold text-sm mb-2">Money and points</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <span className="text-ink-soft">Bank now</span><span className="text-right tabular font-semibold">{money(startBank)}</span>
            <span className="text-ink-soft">You sell for</span><span className="text-right tabular font-semibold text-good">+{money(sold)}</span>
            <span className="text-ink-soft">You buy for</span><span className="text-right tabular font-semibold text-bad">−{money(bought)}</span>
            <span className="border-t border-line pt-1 font-semibold">Bank after</span>
            <span className={`border-t border-line pt-1 text-right tabular font-black text-lg leading-none ${endBank < 0 ? 'text-bad' : ''}`}>{money(endBank)}</span>
            <span className="text-ink-soft">Transfers</span>
            <span className="text-right tabular">{rows.length} ({Math.min(rows.length, s.ft_now)} free of {s.ft_now})</span>
            <span className="text-ink-soft">Points deduction</span>
            <span className={`text-right tabular font-semibold ${hitPts ? 'text-bad' : 'text-good'}`}>{hitPts ? `−${hitPts} pts` : 'none'}</span>
          </div>
          <p className="text-[11px] text-ink-soft mt-2">
            Selling prices follow FPL's rule: you keep half of any rise, rounded down to £0.1m. Free transfers left after this: {Math.max(0, s.ft_now - rows.length)} (+1 next Gameweek, up to 5).
          </p>
        </div>
      )}

      {/* Moves */}
      {plan.moves.map((m, k) => (
        <MoveCardView key={`${m.out}-${m.in}`} m={m} open={open === k} onToggle={() => setOpen(open === k ? null : k)} name={name} team={team}
          made={madeSet.has(`${m.out}>${m.in}`)} money={rows[k]} explain={() => explainMoveMessage(st, plan, m)}
          busy={busy || stale} onMark={() => markAll([{ kind: 'transfer', payload: { out: m.out, in: m.in } }], `${name(m.out)} → ${name(m.in)} marked as made.`)} />
      ))}
      {plan.action === 'save' && (
        <div className="card p-3 text-sm space-y-1">
          <div className="font-bold">Why save?</div>
          <p className="text-ink-soft">Moving now would score {(s.plan_total - s.save_total >= 0 ? 'only ' : '')}{Math.abs(s.plan_total - s.save_total).toFixed(1)} points more than waiting, and a saved transfer gives more options next week (up to 5 can be saved).</p>
        </div>
      )}

      {/* Alternatives */}
      {plan.alternatives.length > 0 && (
        <div className="card p-3 space-y-2">
          <div className="font-bold text-sm">Next best options</div>
          {plan.alternatives.map((a, k) => {
            const ar = ledger(a.moves, startBank, s.ft_now);
            const after = ar.length ? ar[ar.length - 1].bankAfter : startBank;
            return (
            <div key={k} className="flex items-center justify-between gap-2 text-sm border-t border-line pt-2 first:border-0 first:pt-0">
              <div className="min-w-0">
                <div className="truncate">{a.moves.map((mv) => `${name(mv.out)} → ${name(mv.in)}`).join(', ')}</div>
                <div className="text-[11px] text-ink-soft">{sign(a.gain_next)} next GW · {sign(a.gain_window)} over {plan.window.length} · {a.hits ? <span className="text-bad">−{4 * a.hits} pts hit</span> : 'no hit'}</div>
                <div className="text-[11px] text-ink-soft">{a.moves.map((mv, j) => `${name(mv.in)} ${money(ar[j].cost)} for ${name(mv.out)} ${money(ar[j].sell)}`).join(' · ')} · bank after {money(after)}</div>
              </div>
              <button className="btn btn-ghost !py-1 !px-2 text-xs shrink-0" disabled={busy || stale}
                onClick={() => markAll(a.moves.map((mv) => ({ kind: 'transfer', payload: { out: mv.out, in: mv.in } })), 'Alternative marked as made.')}>Mark as made</button>
            </div>
            );
          })}
        </div>
      )}

      {/* Later */}
      {plan.later.length > 0 && (
        <div className="card p-3 text-sm space-y-1">
          <div className="font-bold">Planned for later</div>
          {plan.later.map((l) => (
            <div key={l.gw} className="flex justify-between"><span>GW{l.gw}: {l.moves.map((mv) => `${name(mv.out)} → ${name(mv.in)}`).join(', ')}</span>{l.hits ? <span className="text-bad">−{4 * l.hits}</span> : <span className="text-ink-soft">free</span>}</div>
          ))}
          <p className="text-[11px] text-ink-soft">These can change as news and projections update; only this week's moves need deciding now.</p>
        </div>
      )}

      {/* Captain */}
      <div className="card p-3 space-y-2">
        <div className="flex justify-between items-baseline">
          <div className="font-bold">Captain{plan.action === 'transfer' ? ' (after these moves)' : ''}</div>
          <div className="text-[11px] text-ink-soft">{st.meta.rivals ? `vs ${st.meta.rivals.n_rivals} mini-league rivals` : 'add mini-leagues in Settings for rivals\' ownership'}</div>
        </div>
        {plan.captain.ranked.map((c, k) => (
          <div key={c.id} className="flex items-center gap-2.5">
            <span className={`w-6 h-6 rounded-full grid place-items-center text-xs font-black ${k === 0 ? 'bg-pl-green text-pl-purple' : 'bg-surface-2'}`}>{k + 1}</span>
            <Shirt short={team(c.id)} size={26} />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm">{name(c.id)} <span className="text-ink-soft font-normal">{c.tag && `· ${c.tag}`}</span></div>
              <div className="text-[11px] text-ink-soft">{(c.xpts * 2).toFixed(1)} pts as captain · haul {Math.round(c.p_haul * 100)}% · plays {Math.round(c.p_play * 100)}% · {c.owned}% owned overall</div>
              {st.meta.rivals && (
                <div className="text-[11px]">
                  <span className="text-ink-soft">Your rivals: </span>
                  <b>{Math.round((st.meta.rivals.ownership[c.id] ?? 0) * 100)}%</b> own him, <b className="text-pl-pink">{Math.round((st.meta.rivals.captaincy[c.id] ?? 0) * 100)}%</b> captained him last week
                  {(st.meta.rivals.captaincy[c.id] ?? 0) >= 0.5 ? ' · safe pick vs your league' : (st.meta.rivals.ownership[c.id] ?? 0) < 0.2 ? ' · bold: few rivals have him' : ''}
                </div>
              )}
            </div>
          </div>
        ))}
        <button className="btn w-full" disabled={busy || !afterMoves}
          onClick={() => markAll([{ kind: 'captain', payload: { captain: plan.captain.captain, vice: plan.captain.vice } }], `${name(plan.captain.captain)} captain, ${name(plan.captain.vice)} vice: marked as made.`)}>
          Mark as made: {name(plan.captain.captain)} (C), {name(plan.captain.vice)} (V)
        </button>
      </div>

      {/* Lineup */}
      <div className="card p-3 space-y-2">
        <div className="font-bold">Starting 11 and bench order</div>
        <div className="text-sm">{plan.lineup.starters.map(name).join(', ')}</div>
        <div className="text-sm text-ink-soft">Bench: {plan.lineup.bench.map((id, k) => `${k + 1}. ${name(id)}`).join('  ')}</div>
        {plan.lineup.notes.map((n) => <p key={n} className="text-xs text-warn">{n}</p>)}
        <p className="text-[11px] text-ink-soft">Expected {plan.lineup.xpts.toFixed(1)} points with the captain. Bench order puts the likeliest points first, for automatic substitutions.</p>
        <button className="btn btn-ghost w-full" disabled={busy || !afterMoves}
          onClick={() => { const sw = lineupSwaps(squad, plan.lineup.bench); return sw.length ? markAll(sw, 'Lineup and bench order marked as made.') : setMsg({ ok: true, text: 'Your lineup already matches.' }); }}>
          Mark lineup as made
        </button>
        {!afterMoves && !stale && plan.moves.length > 0 && <p className="text-[11px] text-ink-soft">The captain and lineup are for your squad after this week's moves: mark the moves first.</p>}
      </div>
    </div>
  );
}

interface MoneyRow { sell: number; paid?: number; nowOut: number; cost: number; net: number; bankBefore: number; bankAfter: number; free: boolean; k: number; of: number }

function MoveCardView({ m, open, onToggle, name, team, busy, onMark, made, money: mo, explain }: {
  m: MoveCard; open: boolean; onToggle: () => void; name: (id: number) => string; team: (id: number) => string | undefined; busy: boolean; onMark: () => void; made: boolean; money: MoneyRow;
  explain: () => string;
}) {
  return (
    <div className="card overflow-hidden">
      {/* Always-visible price line */}
      <div className="flex items-center justify-between gap-2 px-3 pt-2 text-[11px]">
        <span className="tabular">
          <span className="text-ink-soft">Sell</span> <b>{money(mo.sell)}</b>
          <span className="text-ink-soft"> · Buy</span> <b>{money(mo.cost)}</b>
          <span className="text-ink-soft"> · {mo.net > 0 ? 'costs' : 'frees'}</span> <b className={mo.net > 0 ? 'text-bad' : 'text-good'}>{money(Math.abs(mo.net))}</b>
          <span className="text-ink-soft"> · bank after</span> <b>{money(mo.bankAfter)}</b>
        </span>
        <span className={`shrink-0 rounded-full px-1.5 font-bold ${mo.free ? 'bg-good/15 text-good' : 'bg-bad/15 text-bad'}`}>
          {mo.free ? `Free ${mo.k}/${mo.of}` : '−4 pts'}
        </span>
      </div>
      <button className="w-full px-3 pb-3 pt-1.5 flex items-center gap-2 text-left" onClick={onToggle}>
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <Shirt short={team(m.out)} size={30} />
          <div className="min-w-0"><div className="text-[10px] text-bad font-bold uppercase">Out</div><div className="font-semibold truncate">{name(m.out)}</div></div>
          <svg className="w-5 h-5 text-ink-soft shrink-0 mx-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          <Shirt short={team(m.in)} size={30} />
          <div className="min-w-0"><div className="text-[10px] text-good font-bold uppercase">In</div><div className="font-semibold truncate">{name(m.in)}</div></div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-black text-xl leading-none text-good">{sign(m.gain_window)}</div>
          {made
            ? <span className="text-[10px] font-bold rounded-full px-1.5 bg-good/20 text-good">Made</span>
            : <span className={`text-[10px] font-bold rounded-full px-1.5 ${CONF[m.confidence]}`}>{m.confidence}</span>}
        </div>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2 text-sm">
          <div>
            <div className="label mb-0.5">Money</div>
            <div className="grid grid-cols-2 gap-x-3 text-[13px] rounded-lg bg-surface-2 px-2.5 py-1.5">
              <span>{name(m.out)} sells for</span><span className="text-right tabular font-semibold">{money(mo.sell)}</span>
              {mo.paid !== undefined && <><span className="text-ink-soft">you paid · price now</span><span className="text-right tabular text-ink-soft">{money(mo.paid)} · {money(mo.nowOut)}</span></>}
              <span>{name(m.in)} costs</span><span className="text-right tabular font-semibold">{money(mo.cost)}</span>
              <span className="text-ink-soft">Bank before → after</span><span className="text-right tabular">{money(mo.bankBefore)} → <b>{money(mo.bankAfter)}</b></span>
              <span className="text-ink-soft">Transfer</span>
              <span className={`text-right font-semibold ${mo.free ? 'text-good' : 'text-bad'}`}>{mo.free ? `free (${mo.k} of ${mo.of})` : '−4 points hit'}</span>
            </div>
            {mo.paid !== undefined && mo.nowOut > mo.paid && mo.sell < mo.nowOut && (
              <p className="text-[11px] text-ink-soft mt-0.5">{name(m.out)} has risen {money(mo.nowOut - mo.paid)} since you bought him; FPL lets you keep half of that, rounded down.</p>
            )}
          </div>
          <Section title="Why">{m.reasons.map((r) => <li key={r}>{r}</li>)}</Section>
          <Section title="Risks">{m.risks.length ? m.risks.map((r) => <li key={r}>{r}</li>) : <li>None stand out.</li>}</Section>
          <Section title="Don't do it if…">{m.dont_if.map((r) => <li key={r}>{r}</li>)}</Section>
          <p className="text-[11px] text-ink-soft">Confidence comes from how wide both players' projection ranges are compared with the gain.</p>
          <div className="flex gap-2">
            <CopyButton className="btn btn-ghost flex-1" label="Explain this move (copy for Claude)" text={explain} />
          </div>
          {made
            ? <div className="text-center text-sm font-semibold text-good">✓ Marked as made</div>
            : <button className="btn w-full" disabled={busy} onClick={onMark}>Mark as made</button>}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label mb-0.5">{title}</div>
      <ul className="list-disc pl-4 space-y-0.5 text-[13px]">{children}</ul>
    </div>
  );
}
