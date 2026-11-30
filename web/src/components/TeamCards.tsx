import { useState } from 'react';
import { useStore } from '@/lib/store';
import { ago } from '@/lib/time';
import { Shirt } from './Shirt';

/** Matchday update: points so far this Gameweek, auto-subs, bench, and mini-league tables (after each matchday). */
export function LiveCard() {
  const st = useStore();
  const [open, setOpen] = useState(false);
  const l = st.meta.live;
  if (!l || Date.now() - new Date(l.at).getTime() > 4 * 86400000) return null;
  const name = (id: number | null) => (id ? st.players.get(id)?.web_name ?? `#${id}` : '—');
  const finished = l.matches_done === l.matches;
  const net = l.me.points - l.me.hits;
  return (
    <div className="card overflow-hidden">
      <button className="w-full p-3 text-left" onClick={() => setOpen(!open)}>
        <div className="flex items-center justify-between">
          <div>
            <div className="label">GW{l.gw} {finished ? 'all matches played' : `so far · ${l.matches_done}/${l.matches} matches`}</div>
            <div className="font-black text-3xl leading-none">{net}<span className="text-sm font-normal text-ink-soft ml-1">pts{l.me.hits ? ` (−${l.me.hits} hit)` : ''}</span></div>
          </div>
          <div className="text-right text-[11px] text-ink-soft">
            <div>Captain {name(l.me.captain)}{l.me.chip ? ` · ${l.me.chip}` : ''}</div>
            <div>Bench {l.me.bench_points} pts{l.me.subs.length ? ` · ${l.me.subs.length} auto-sub${l.me.subs.length > 1 ? 's' : ''}` : ''}</div>
            <div>updated {ago(l.at)}</div>
          </div>
        </div>
        {l.leagues.slice(0, 1).map((lg) => {
          const me = lg.table.find((r) => r.me);
          return me ? <div key={lg.id} className="text-[12px] mt-1.5">{lg.name}: <b>{me.rank}{['st', 'nd', 'rd'][((me.rank + 90) % 100 - 10) % 10 - 1] ?? 'th'}</b> of {lg.table.length} {open ? '▴' : '▾'}</div> : null;
        })}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3">
          {l.me.subs.length > 0 && <p className="text-[12px]">Automatic subs: {l.me.subs.map(([o, i]) => `${name(o)} → ${name(i)}`).join(', ')}</p>}
          <div className="grid grid-cols-3 gap-1 text-[11px]">
            {[...l.me.players].sort((a, b) => a.position - b.position).map((p) => (
              <div key={p.id} className={`rounded-lg px-2 py-1 flex justify-between ${p.position > 11 ? 'bg-surface-2 text-ink-soft' : 'bg-surface-2'}`}>
                <span className="truncate">{name(p.id)}{p.id === l.me.captain ? ' (C)' : ''}</span>
                <b className="tabular">{p.pts}{p.bonus ? <span className="text-pl-cyan">*</span> : ''}</b>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-ink-soft">* includes bonus (projected until FPL confirms). Bench players shown greyed.</p>
          {l.leagues.map((lg) => (
            <div key={lg.id}>
              <div className="font-bold text-sm mb-1">{lg.name}</div>
              <table className="w-full text-[12px] tabular">
                <thead className="text-ink-soft text-[10px] uppercase"><tr><th className="text-left">#</th><th className="text-left">Team</th><th className="text-right">GW</th><th className="text-right">Total</th></tr></thead>
                <tbody>
                  {lg.table.slice(0, 20).map((r) => (
                    <tr key={r.entry} className={`border-t border-line ${r.me ? 'font-bold text-good' : ''}`}>
                      <td>{r.rank}</td><td className="truncate max-w-[150px]">{r.name}</td><td className="text-right">{r.live ?? '–'}</td><td className="text-right">{r.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {l.leagues.length === 0 && <p className="text-[12px] text-ink-soft">Add mini-league IDs in Settings to see live tables.</p>}
        </div>
      )}
    </div>
  );
}

/** Rate my team: your squad's expected points over the next 5 Gameweeks against the best squad your budget can buy. */
export function RatingCard() {
  const st = useStore();
  const [open, setOpen] = useState(false);
  const r = st.meta.rating;
  if (!r) return null;
  const name = (id: number | null) => (id ? st.players.get(id)?.web_name ?? `#${id}` : '—');
  const team = (id: number) => st.teams.get(st.players.get(id)?.team ?? 0)?.short_name;
  const tone = r.score >= 92 ? 'text-good' : r.score >= 82 ? 'text-warn' : 'text-bad';
  return (
    <div className="card overflow-hidden">
      <button className="w-full p-3 flex items-center gap-3 text-left" onClick={() => setOpen(!open)}>
        <div className={`w-14 h-14 rounded-full grid place-items-center border-4 ${r.score >= 92 ? 'border-pl-green' : r.score >= 82 ? 'border-warn' : 'border-bad'}`}>
          <span className={`font-black text-xl ${tone}`}>{r.score}</span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-bold">Rate my team: {r.score}/100</div>
          <div className="text-[12px] text-ink-soft">Your squad: {r.mine.toFixed(0)} expected points over GW{r.gws[0]}–{r.gws[r.gws.length - 1]}. The best squad your budget can buy: {r.best.toFixed(0)}.</div>
        </div>
        <span className="text-ink-soft">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-1.5">
          <div className="label">Weakest spots (gap to the best affordable like-for-like, next 5 GWs)</div>
          {r.weakest.filter((w) => w.gap > 0.5).map((w) => (
            <div key={w.id} className="flex items-center gap-2 text-[13px]">
              <Shirt short={team(w.id)} size={22} />
              <span className="flex-1 min-w-0 truncate"><b>{name(w.id)}</b> {w.xp5.toFixed(1)} → <b>{name(w.best)}</b> {w.best_xp5.toFixed(1)}</span>
              <span className="font-black text-bad tabular">−{w.gap.toFixed(1)}</span>
            </div>
          ))}
          <p className="text-[10px] text-ink-soft">The score is your squad's expected points as a share of the best possible squad within your budget (a full rebuild). Above 90 is excellent. Updated {ago(r.at)}.</p>
        </div>
      )}
    </div>
  );
}
