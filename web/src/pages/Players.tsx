import { useMemo, useState } from 'react';
import type { Pos } from '@shared/squad.ts';
import { PlayerCard } from '@/components/PlayerCard';
import { Sheet } from '@/components/Sheet';
import { Shirt } from '@/components/Shirt';
import { useXp } from '@/components/Projection';
import { CompareView } from '@/components/CompareView';
import { RivalsView } from '@/components/RivalsView';
import { chanceNext, priceOutlook } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { money } from '@/lib/time';

const POSITIONS: (Pos | 'ALL')[] = ['ALL', 'GKP', 'DEF', 'MID', 'FWD'];

/** Players: the full list, Compare (2–3 side by side), and Rivals (mini-leagues). */
export default function Players() {
  const [tab, setTab] = useState<'players' | 'compare' | 'rivals'>('players');
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 p-1 rounded-2xl bg-surface-2 text-sm font-semibold">
        {(['players', 'compare', 'rivals'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`py-2 rounded-xl ${tab === t ? 'bg-surface shadow text-ink' : 'text-ink-soft'}`}>
            {t === 'players' ? 'Players' : t === 'compare' ? 'Compare' : 'Rivals'}
          </button>
        ))}
      </div>
      {tab === 'players' && <PlayerList />}
      {tab === 'compare' && <CompareView />}
      {tab === 'rivals' && <RivalsView />}
    </div>
  );
}

function PlayerList() {
  const st = useStore();
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<Pos | 'ALL'>('ALL');
  const [open, setOpen] = useState<number | null>(null);
  const owned = new Set(st.working?.picks.map((p) => p.element) ?? []);
  const gw = st.working?.gw ?? st.nextEvent?.id ?? 1;
  const xp = useXp();
  const list = useMemo(() => [...st.players.values()]
    .filter((p) => (pos === 'ALL' || p.pos === pos) && p.status !== 'u')
    .filter((p) => !q || p.web_name.toLowerCase().includes(q.toLowerCase()) || st.teams.get(p.team)?.short_name.toLowerCase() === q.toLowerCase())
    .sort((a, b) => (xp.has ? xp.next(b.id) - xp.next(a.id) : 0) || b.total_points - a.total_points)
    .slice(0, 100), [st.players, st.teams, pos, q, xp]);
  const p = open !== null ? st.players.get(open) : undefined;

  return (
    <div className="space-y-2.5">
      <input className="input" placeholder="Search a player or club (e.g. LIV)" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="flex gap-2">
        {POSITIONS.map((x) => (
          <button key={x} onClick={() => setPos(x)} className={`flex-1 py-1.5 rounded-xl text-sm font-semibold ${pos === x ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-soft'}`}>{x === 'ALL' ? 'All' : x}</button>
        ))}
      </div>
      <div className="card divide-y divide-line">
        {list.map((pl) => {
          const t = st.teams.get(pl.team);
          const c = chanceNext(pl);
          return (
            <button key={pl.id} onClick={() => setOpen(pl.id)} className="w-full flex items-center gap-3 px-3 py-2 text-left">
              <Shirt short={t?.short_name} gk={pl.pos === 'GKP'} size={32} />
              <div className="flex-1 min-w-0">
                <div className="font-semibold truncate">{pl.web_name}{owned.has(pl.id) && <span className="ml-1.5 text-[10px] font-black bg-pl-green text-pl-purple rounded px-1">MINE</span>}{c < 1 && <span className={`ml-1.5 text-[10px] font-bold ${c === 0 ? 'text-bad' : 'text-warn'}`}>{Math.round(c * 100)}%</span>}</div>
                <div className="text-[11px] text-ink-soft truncate">{t?.short_name} · {pl.pos} · form {pl.form ?? 0} · {pl.selected_by ?? 0}% owned</div>
              </div>
              <div className="text-right tabular">
                {xp.has
                  ? <div className="font-black text-lg leading-none text-good">{xp.next(pl.id).toFixed(1)}<span className="text-[10px] text-ink-soft font-normal"> xP</span></div>
                  : <div className="font-black text-lg leading-none">{pl.total_points}</div>}
                <div className="text-[11px] text-ink-soft">{xp.has ? `${pl.total_points} pts · ` : ''}{money(pl.now_cost)}</div>
              </div>
            </button>
          );
        })}
      </div>
      <Sheet open={!!p} onClose={() => setOpen(null)} bare>
        {p && <PlayerCard p={p} gw={gw} onClose={() => setOpen(null)} priceLine={priceOutlook(p) ? <p className="text-xs text-ink-soft">{priceOutlook(p)} (FPL's predictor)</p> : null} />}
      </Sheet>
    </div>
  );
}
