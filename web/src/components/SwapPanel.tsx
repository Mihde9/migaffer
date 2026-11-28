import { useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import { swapAdvice } from '@/lib/swap';
import { money } from '@/lib/time';
import type { Player, SquadRow } from '@/lib/types';
import { Shirt } from './Shirt';

const sign = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
const CONF: Record<string, string> = { High: 'bg-good/20 text-good', Medium: 'bg-warn/20 text-warn', Low: 'bg-surface-2 text-ink-soft' };

/** On a player's profile: who MiGaffer would swap him for, why, the money and points, and a Swap button. */
export function SwapPanel({ p, squad, real, busy, onSwap }: {
  p: Player; squad: SquadRow; real: boolean; busy: boolean; onSwap: (inId: number) => void;
}) {
  const st = useStore();
  const [more, setMore] = useState(false);
  const adv = useMemo(() => swapAdvice(st, squad, p.id, real), [st, squad, p.id, real]);
  if (!adv) return null;
  const inP = st.players.get(adv.card.in);
  if (!inP) return null;
  const team = st.teams.get(inP.team);
  const gw = squad.gw;
  const pin = st.proj.get(inP.id)?.get(gw);
  const isPlan = adv.source === 'plan';
  const reasons = adv.card.reasons.slice(1); // the first line repeats the gains shown above
  const shown = more ? reasons : reasons.slice(0, 3);

  return (
    <div className={`rounded-2xl border p-3 space-y-2 ${isPlan ? 'border-pl-pink/60 bg-pl-pink/10' : 'border-line bg-surface-2'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] uppercase tracking-wide font-bold">
          {isPlan ? <span className="text-pl-pink">MiGaffer's advice: sell {p.web_name}</span> : <span className="text-ink-soft">MiGaffer's plan keeps {p.web_name} · best swap if you want one</span>}
        </div>
        <span className={`text-[10px] font-bold rounded-full px-1.5 ${CONF[adv.card.confidence]}`}>{adv.card.confidence}</span>
      </div>

      {/* The player to bring in */}
      <div className="flex items-center gap-2.5">
        <Shirt short={team?.short_name} gk={inP.pos === 'GKP'} size={40} />
        <div className="flex-1 min-w-0">
          <div className="font-black text-lg leading-tight">{inP.web_name}</div>
          <div className="text-[11px] text-ink-soft">{team?.name} · {inP.pos} · {money(inP.now_cost)}{pin ? ` · plays ${Math.round(pin.p_play * 100)}%` : ''}</div>
        </div>
        <div className="text-right">
          <div className="font-black text-xl leading-none text-good">{sign(adv.card.gain_window)}</div>
          <div className="text-[10px] text-ink-soft">pts over next {st.settings?.plan_horizon ?? 5} GWs</div>
          <div className="text-[10px] text-ink-soft">{sign(adv.card.gain_next)} next GW</div>
        </div>
      </div>

      {/* Money and points */}
      <div className="grid grid-cols-2 gap-x-3 text-[12px] rounded-lg bg-surface px-2.5 py-1.5">
        <span className="text-ink-soft">{p.web_name} sells for</span><span className="text-right tabular font-semibold">{money(adv.sell)}</span>
        <span className="text-ink-soft">{inP.web_name} costs</span><span className="text-right tabular font-semibold">{money(adv.cost)}</span>
        <span className="text-ink-soft">Bank {money(squad.bank)} → after</span><span className="text-right tabular font-black">{money(adv.bankAfter)}</span>
        <span className="text-ink-soft">Transfer</span>
        <span className={`text-right font-semibold ${adv.free ? 'text-good' : 'text-bad'}`}>{adv.free ? `free (${Math.max(0, squad.free_transfers)} left)` : '−4 points hit'}</span>
      </div>

      {/* Why */}
      <div>
        <div className="label mb-0.5">{adv.card.gain_window > 0 || isPlan ? 'Why swap' : 'For and against the swap'}</div>
        <ul className="list-disc pl-4 space-y-0.5 text-[12.5px]">{shown.map((r) => <li key={r}>{r}</li>)}</ul>
        {reasons.length > 3 && <button className="text-[11px] underline text-ink-soft" onClick={() => setMore(!more)}>{more ? 'Less' : `${reasons.length - 3} more reasons`}</button>}
        {more && adv.card.risks.length > 0 && (
          <>
            <div className="label mt-1 mb-0.5">Risks</div>
            <ul className="list-disc pl-4 space-y-0.5 text-[12.5px]">{adv.card.risks.map((r) => <li key={r}>{r}</li>)}</ul>
          </>
        )}
        {more && <p className="text-[11px] text-ink-soft mt-1">Don't do it if {adv.card.dont_if[0]}</p>}
      </div>

      <button className={`btn w-full !py-2.5 ${isPlan ? '!bg-pl-pink !text-white' : ''}`} disabled={busy || adv.card.gain_window <= 0 && !isPlan}
        onClick={() => onSwap(inP.id)}>
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7" /></svg>
        Swap {p.web_name} → {inP.web_name}{real ? ' (mark as made)' : ''}
      </button>
      {adv.card.gain_window <= 0 && !isPlan && <p className="text-[11px] text-ink-soft text-center">No affordable replacement beats him over the window: keep him.</p>}

      {adv.alternatives.length > 0 && (
        <div className="text-[11px] text-ink-soft">
          Other options:{' '}
          {adv.alternatives.map((a, k) => (
            <button key={a.id} className="underline mr-2" disabled={busy} onClick={() => onSwap(a.id)}>
              {st.players.get(a.id)?.web_name} ({money(a.cost)}, {sign(a.gain_window)}){k < adv.alternatives.length - 1 ? '' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
