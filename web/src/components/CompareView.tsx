import { useMemo, useState } from 'react';
import { chanceNext, fixturesByTeam } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { money } from '@/lib/time';
import type { Player } from '@/lib/types';
import { Shirt } from './Shirt';

const COLOURS = ['#00ff85', '#04f5ff', '#e90052'];

/** Two or three players side by side over the next 5 Gameweeks. */
export function CompareView() {
  const st = useStore();
  const [ids, setIds] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const gw = st.working?.gw ?? st.nextEvent?.id ?? 1;
  const gws = Array.from({ length: 5 }, (_, i) => gw + i).filter((g) => g <= 38);
  const xp = (id: number, g: number) => st.proj.get(id)?.get(g)?.xpts ?? 0;
  const ps = ids.map((id) => st.players.get(id)).filter((p): p is Player => Boolean(p));
  const results = useMemo(() => (q.length < 2 ? [] : [...st.players.values()]
    .filter((p) => p.web_name.toLowerCase().includes(q.toLowerCase()) && !ids.includes(p.id))
    .sort((a, b) => b.total_points - a.total_points).slice(0, 8)), [q, st.players, ids]);
  const max = Math.max(1, ...ps.flatMap((p) => gws.map((g) => xp(p.id, g))));
  const opp = (p: Player, g: number) => (fixturesByTeam(st.fixtures, g).get(p.team) ?? [])
    .map((f) => (f.team_h === p.team ? st.teams.get(f.team_a)?.short_name : (st.teams.get(f.team_h)?.short_name ?? '').toLowerCase())).join('+') || '—';

  const rows: [string, (p: Player) => string | number, 'high' | 'low' | null][] = [
    ['Price', (p) => money(p.now_cost), null],
    ['Expected points next GW', (p) => xp(p.id, gw).toFixed(1), 'high'],
    [`Expected points GW${gws[0]}–${gws[gws.length - 1]}`, (p) => gws.reduce((a, g) => a + xp(p.id, g), 0).toFixed(1), 'high'],
    ['Points per £m (next 5)', (p) => (gws.reduce((a, g) => a + xp(p.id, g), 0) / (p.now_cost / 10)).toFixed(2), 'high'],
    ['Chance of playing', (p) => `${Math.round(chanceNext(p) * 100)}%`, 'high'],
    ['Return 4+ next GW', (p) => `${Math.round((st.proj.get(p.id)?.get(gw)?.p_return ?? 0) * 100)}%`, 'high'],
    ['Haul 10+ next GW', (p) => `${Math.round((st.proj.get(p.id)?.get(gw)?.p_haul ?? 0) * 100)}%`, 'high'],
    ['xG + xA per 90', (p) => ((p.xg90 ?? 0) + (p.xa90 ?? 0)).toFixed(2), 'high'],
    ['Form', (p) => p.form ?? 0, 'high'],
    ['Season points', (p) => p.total_points, 'high'],
    ['Owned by', (p) => `${p.selected_by ?? 0}%`, null],
  ];
  const best = (fn: (p: Player) => string | number, dir: 'high' | 'low' | null) => {
    if (!dir || ps.length < 2) return null;
    const vals = ps.map((p) => parseFloat(String(fn(p)).replace(/[£m%]/g, '')));
    const b = dir === 'high' ? Math.max(...vals) : Math.min(...vals);
    return vals.filter((v) => v === b).length === 1 ? ps[vals.indexOf(b)].id : null;
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1.5">
        {ps.map((p, k) => (
          <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 pl-1 pr-2 py-0.5 text-sm font-semibold" style={{ boxShadow: `inset 0 0 0 2px ${COLOURS[k]}` }}>
            <Shirt short={st.teams.get(p.team)?.short_name} size={22} />{p.web_name}
            <button className="text-ink-soft ml-0.5" aria-label={`Remove ${p.web_name}`} onClick={() => setIds(ids.filter((x) => x !== p.id))}>✕</button>
          </span>
        ))}
      </div>
      {ids.length < 3 && (
        <div className="relative">
          <input className="input" placeholder={ids.length ? 'Add another player (up to 3)' : 'Search a player to compare'} value={q} onChange={(e) => setQ(e.target.value)} />
          {results.length > 0 && (
            <div className="card mt-1 divide-y divide-line">
              {results.map((p) => (
                <button key={p.id} className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm" onClick={() => { setIds([...ids, p.id]); setQ(''); }}>
                  <Shirt short={st.teams.get(p.team)?.short_name} size={22} />
                  <span className="flex-1">{p.web_name} <span className="text-ink-soft">{st.teams.get(p.team)?.short_name} · {p.pos}</span></span>
                  <span className="tabular text-ink-soft">{money(p.now_cost)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {ps.length < 2 && <p className="text-[12px] text-ink-soft px-1">Pick two or three players to compare them over the next 5 Gameweeks.</p>}

      {ps.length >= 1 && (
        <div className="card p-3">
          <div className="font-bold text-sm mb-1">Expected points by Gameweek</div>
          <div className="flex items-end gap-2 h-28">
            {gws.map((g) => (
              <div key={g} className="flex-1 flex flex-col items-center justify-end h-full">
                <div className="flex items-end gap-0.5 h-full w-full justify-center">
                  {ps.map((p, k) => (
                    <div key={p.id} className="w-3 rounded-t" title={`${p.web_name} ${xp(p.id, g).toFixed(1)}`}
                      style={{ height: `${Math.max(3, (xp(p.id, g) / max) * 100)}%`, background: COLOURS[k] }} />
                  ))}
                </div>
                <div className="text-[9px] text-ink-soft mt-0.5">GW{g}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-0.5 mt-1" style={{ gridTemplateColumns: `repeat(${gws.length}, minmax(0,1fr))` }}>
            {gws.map((g) => (
              <div key={g} className="text-center leading-tight">
                {ps.map((p, k) => <div key={p.id} className="text-[9px] truncate" style={{ color: COLOURS[k] }}>{opp(p, g)}</div>)}
              </div>
            ))}
          </div>
        </div>
      )}

      {ps.length >= 2 && (
        <div className="card overflow-hidden">
          <table className="w-full text-[12.5px] tabular">
            <thead className="bg-surface-2 text-[10px] uppercase text-ink-soft">
              <tr><th className="text-left p-2"> </th>{ps.map((p, k) => <th key={p.id} className="p-2 text-right" style={{ color: COLOURS[k] }}>{p.web_name}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map(([k, fn, dir]) => {
                const b = best(fn, dir);
                return (
                  <tr key={k} className="border-t border-line">
                    <td className="p-2 text-ink-soft">{k}</td>
                    {ps.map((p) => <td key={p.id} className={`p-2 text-right ${b === p.id ? 'font-black text-good' : ''}`}>{fn(p)}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
