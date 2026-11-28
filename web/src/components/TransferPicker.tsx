import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScrollLock } from './Sheet';
import type { Pos } from '@shared/squad.ts';
import { chanceNext } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { money } from '@/lib/time';
import type { SquadRow } from '@/lib/types';
import { Shirt } from './Shirt';
import { useXp } from './Projection';

const POS_TITLE: Record<Pos, string> = { GKP: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', FWD: 'Forward' };
type SortKey = 'xp5' | 'xp' | 'points' | 'price' | 'form' | 'owned' | 'xgi';

/** Full-screen "Select a Midfielder" list: budget left, search, price/club/sort filters, radio rows,
 *  and a confirm bar showing the money and the free transfer or hit. */
export function TransferPicker({ squad, outId, onClose, onConfirm, busy, confirmLabel }: {
  squad: SquadRow; outId: number | null; onClose: () => void; onConfirm: (inId: number) => void; busy: boolean; confirmLabel: string;
}) {
  const st = useStore();
  const [q, setQ] = useState('');
  const [maxPrice, setMaxPrice] = useState<'any' | 'budget' | number>('budget');
  const [club, setClub] = useState<number | 'all'>('all');
  const xp = useXp();
  const [sort, setSort] = useState<SortKey>(xp.has ? 'xp5' : 'points');
  const [chosen, setChosen] = useState<number | null>(null);

  const out = outId !== null ? st.players.get(outId) : undefined;
  const outPick = squad.picks.find((x) => x.element === outId);
  const budget = squad.bank + (outPick?.selling_price ?? 0);

  const clubCount = useMemo(() => {
    const m = new Map<number, number>();
    for (const pk of squad.picks) { if (pk.element === outId) continue; const t = st.players.get(pk.element)?.team; if (t) m.set(t, (m.get(t) ?? 0) + 1); }
    return m;
  }, [squad.picks, outId, st.players]);

  const list = useMemo(() => {
    if (!out) return [];
    const owned = new Set(squad.picks.map((x) => x.element));
    const key: Record<SortKey, (p: NonNullable<typeof out>) => number> = {
      xp5: (p) => xp.over(p.id, 5), xp: (p) => xp.next(p.id),
      points: (p) => p.total_points, price: (p) => p.now_cost, form: (p) => p.form ?? 0,
      owned: (p) => p.selected_by ?? 0, xgi: (p) => (p.xg90 ?? 0) + (p.xa90 ?? 0),
    };
    const cap = maxPrice === 'any' ? Infinity : maxPrice === 'budget' ? budget : maxPrice;
    return [...st.players.values()]
      .filter((p) => p.pos === out.pos && !owned.has(p.id) && p.status !== 'u' && p.status !== 'n')
      .filter((p) => p.now_cost <= cap && (club === 'all' || p.team === club))
      .filter((p) => !q || p.web_name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => key[sort](b) - key[sort](a))
      .slice(0, 80);
  }, [out, squad.picks, st.players, maxPrice, budget, club, q, sort, xp]);

  useScrollLock(!!out);
  if (!out) return null;
  const inP = chosen !== null ? st.players.get(chosen) : undefined;
  const bankAfter = inP ? budget - inP.now_cost : null;
  const ft = squad.free_transfers;
  const wcfh = squad.pending.some((m) => m.kind === 'chip' && (m.name === 'wildcard' || m.name === 'freehit'));
  const costNote = wcfh ? 'Free (chip active)' : ft > 0 ? `Uses 1 of ${ft} free transfer${ft > 1 ? 's' : ''}` : 'Costs a −4 points hit';
  const teamsSorted = [...st.teams.values()].sort((a, b) => a.name.localeCompare(b.name));
  const priceSteps = [45, 50, 55, 60, 65, 70, 80, 90, 100, 120];

  // Rendered at the top of the page so it always covers the header and the floating nav bar.
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <button className="absolute inset-0 bg-black/55 backdrop-blur-[2px] anim-fade" aria-label="Close" onClick={onClose} />
      <div className="anim-up relative w-full sm:max-w-md h-[94dvh] sm:h-[88dvh] bg-surface text-ink rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 pt-4 pb-3 border-b border-line">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-ink-soft">Budget left</div>
              <div className="font-black tabular">{money(budget)}</div>
            </div>
            <div className="text-center">
              <div className="font-black">Select {POS_TITLE[out.pos]}</div>
              <div className="text-[11px] text-ink-soft">replacing {out.web_name}</div>
            </div>
            <button onClick={onClose} className="justify-self-end w-8 h-8 rounded-full bg-surface-2 grid place-items-center" aria-label="Close">✕</button>
          </div>
          <div className="relative mt-3">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-soft" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input className="input !pl-9 !bg-surface-2 !border-transparent" placeholder="Search player" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-2 mt-2">
            <Filter label="Price">
              <select value={String(maxPrice)} onChange={(e) => setMaxPrice(e.target.value === 'any' || e.target.value === 'budget' ? e.target.value : Number(e.target.value))}>
                <option value="budget">Affordable</option>
                <option value="any">Unlimited</option>
                {priceSteps.map((v) => <option key={v} value={v}>Up to {money(v)}</option>)}
              </select>
            </Filter>
            <Filter label="Club">
              <select value={String(club)} onChange={(e) => setClub(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                <option value="all">All clubs</option>
                {teamsSorted.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Filter>
            <Filter label="Sort">
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                {xp.has && <option value="xp5">Next 5 GWs (xP)</option>}
                {xp.has && <option value="xp">Next GW (xP)</option>}
                <option value="points">Points</option>
                <option value="form">Form</option>
                <option value="price">Price</option>
                <option value="xgi">xG + xA per 90</option>
                <option value="owned">Ownership</option>
              </select>
            </Filter>
          </div>
        </div>

        {/* Rows */}
        <div className="sheet-scroll flex-1 min-h-0 overflow-y-auto divide-y divide-line">
          {list.length === 0 && <p className="p-6 text-center text-ink-soft text-sm">No players match these filters.</p>}
          {list.map((p) => {
            const t = st.teams.get(p.team);
            const clubFull = (clubCount.get(p.team) ?? 0) >= 3;
            const dear = p.now_cost > budget;
            const disabled = clubFull || dear;
            const on = chosen === p.id;
            const c = chanceNext(p);
            return (
              <button key={p.id} disabled={disabled} onClick={() => setChosen(on ? null : p.id)}
                className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition ${on ? 'bg-pl-green/10' : ''} disabled:opacity-40`}>
                <span className={`w-5 h-5 rounded-full border-2 grid place-items-center shrink-0 ${on ? 'border-pl-green' : 'border-line'}`}>
                  {on && <span className="w-2.5 h-2.5 rounded-full bg-pl-green" />}
                </span>
                <Shirt short={t?.short_name} gk={p.pos === 'GKP'} size={34} />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold truncate">{p.web_name}{c < 1 && <span className={`ml-1.5 text-[10px] font-bold ${c === 0 ? 'text-bad' : 'text-warn'}`}>{Math.round(c * 100)}%</span>}</div>
                  <div className="text-[11px] text-ink-soft truncate">{t?.name} | {p.pos}{clubFull ? ' · 3 from club already' : dear ? ' · over budget' : ''}</div>
                </div>
                <div className="text-right tabular">
                  <div className="text-sm font-semibold">{money(p.now_cost)}</div>
                  <div className="text-[11px] text-ink-soft">{sort === 'xp5' ? `${xp.over(p.id, 5).toFixed(1)} xP/5` : sort === 'xp' ? `${xp.next(p.id).toFixed(1)} xP` : sort === 'form' ? `form ${p.form ?? 0}` : sort === 'owned' ? `${p.selected_by ?? 0}%` : sort === 'xgi' ? `${((p.xg90 ?? 0) + (p.xa90 ?? 0)).toFixed(2)}` : `${p.total_points} pts`}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Confirm bar */}
        <div className="border-t border-line p-3 pb-[calc(.75rem+env(safe-area-inset-bottom))] bg-surface">
          {inP ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="truncate"><b className="text-bad">{out.web_name}</b> → <b className="text-good">{inP.web_name}</b></span>
                <span className="tabular text-ink-soft">Bank after {money(bankAfter!)}</span>
              </div>
              <div className={`text-xs ${!wcfh && ft <= 0 ? 'text-bad font-semibold' : 'text-ink-soft'}`}>{costNote}</div>
              <button className="btn w-full !py-3" disabled={busy} onClick={() => onConfirm(inP.id)}>{confirmLabel}</button>
            </div>
          ) : (
            <p className="text-center text-sm text-ink-soft py-2">Pick a player to bring in.</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="relative block rounded-xl bg-surface-2 px-2.5 pt-1 pb-1.5">
      <span className="block text-[9px] uppercase tracking-wide text-ink-soft">{label}</span>
      <span className="flex items-center justify-between gap-1 [&_select]:appearance-none [&_select]:bg-transparent [&_select]:w-full [&_select]:text-sm [&_select]:font-semibold [&_select]:text-ink [&_select]:outline-none [&_option]:text-black">
        {children}
        <svg className="w-3 h-3 shrink-0 pointer-events-none" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
      </span>
    </label>
  );
}
