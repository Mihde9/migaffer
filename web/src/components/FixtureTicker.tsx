import { useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import { Shirt } from './Shirt';

type Mode = 'attack' | 'defence';

/** Green = good, red = bad. Attack: expected goals FOR (higher is better). Defence: expected goals AGAINST (lower is better). */
function colour(mode: Mode, v: number): string {
  const t = mode === 'attack' ? (v - 0.7) / (2.3 - 0.7) : (2.2 - v) / (2.2 - 0.5);
  const h = Math.round(Math.max(0, Math.min(1, t)) * 140);
  return `hsl(${h} 70% 42%)`;
}

/** Next 8 Gameweeks for every team, coloured by MiPred's match model (attack and defence separately). */
export function FixtureTicker({ fromGw, myTeams }: { fromGw: number; myTeams: Set<number> }) {
  const st = useStore();
  const [mode, setMode] = useState<Mode>('attack');
  const [n, setN] = useState(5);
  const gws = Array.from({ length: 8 }, (_, i) => fromGw + i).filter((g) => g <= 38);
  const short = (id: number) => st.teams.get(id)?.short_name ?? '?';

  // cell[team][gw] = list of matches: opponent, home?, xG for, xG against
  const cells = useMemo(() => {
    const model = new Map(st.matches.map((m) => [`${m.event}|${m.team_h}|${m.team_a}`, m]));
    const c = new Map<number, Map<number, { opp: number; home: boolean; xf?: number; xa?: number }[]>>();
    for (const f of st.fixtures) {
      if (!f.event || f.event < gws[0] || f.event > gws[gws.length - 1]) continue;
      const m = model.get(`${f.event}|${f.team_h}|${f.team_a}`);
      for (const [team, opp, home] of [[f.team_h, f.team_a, true], [f.team_a, f.team_h, false]] as const) {
        if (!c.has(team)) c.set(team, new Map());
        const row = c.get(team)!;
        row.set(f.event, [...(row.get(f.event) ?? []), {
          opp, home, xf: m ? Number(home ? m.xg_h : m.xg_a) : undefined, xa: m ? Number(home ? m.xg_a : m.xg_h) : undefined,
        }]);
      }
    }
    return c;
  }, [st.fixtures, st.matches, gws]);

  const score = (team: number) => {
    let s = 0;
    for (const g of gws.slice(0, n)) for (const x of cells.get(team)?.get(g) ?? []) s += mode === 'attack' ? (x.xf ?? 1.35) : -(x.xa ?? 1.35);
    return s;
  };
  const teams = [...st.teams.values()].sort((a, b) => score(b.id) - score(a.id));

  return (
    <div className="space-y-2">
      <div className="flex gap-2 items-center">
        <div className="grid grid-cols-2 p-1 rounded-xl bg-surface-2 text-sm font-semibold flex-1">
          {(['attack', 'defence'] as Mode[]).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`py-1.5 rounded-lg ${mode === m ? 'bg-surface shadow' : 'text-ink-soft'}`}>{m === 'attack' ? 'Attack' : 'Defence'}</button>
          ))}
        </div>
        <label className="text-[11px] text-ink-soft flex items-center gap-1">Sort by next
          <select className="bg-surface-2 rounded-lg px-1.5 py-1 text-ink" value={n} onChange={(e) => setN(Number(e.target.value))}>
            {[3, 5, 8].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
      </div>
      <p className="text-[11px] text-ink-soft">
        {mode === 'attack' ? 'Colour = goals each team is expected to score (MiPred). Green is good for attackers.' : 'Colour = goals each team is expected to concede (MiPred). Green is good for defenders and keepers.'}
        {' '}Capitals = home, lower case = away. <b>2×</b> = double Gameweek, — = blank. <span className="inline-block w-2 h-2 rounded-full bg-pl-green align-middle" /> = a team you own.
      </p>
      <div className="card overflow-x-auto">
        <table className="w-full text-[11px] tabular border-separate" style={{ borderSpacing: 2 }}>
          <thead>
            <tr className="text-ink-soft">
              <th className="text-left font-semibold px-1 sticky left-0 bg-surface z-10">Team</th>
              {gws.map((g) => <th key={g} className="font-semibold min-w-[44px]">GW{g}</th>)}
            </tr>
          </thead>
          <tbody>
            {teams.map((t) => (
              <tr key={t.id}>
                <td className="px-1 sticky left-0 bg-surface z-10">
                  <div className="flex items-center gap-1 font-bold whitespace-nowrap">
                    <Shirt short={t.short_name} size={16} />{t.short_name}
                    {myTeams.has(t.id) && <span className="w-1.5 h-1.5 rounded-full bg-pl-green" />}
                  </div>
                </td>
                {gws.map((g) => {
                  const ms = cells.get(t.id)?.get(g) ?? [];
                  if (!ms.length) return <td key={g} className="text-center rounded-md bg-surface-2 text-ink-soft font-bold">—</td>;
                  return (
                    <td key={g} className="p-0">
                      <div className="flex flex-col gap-0.5">
                        {ms.map((m, k) => {
                          const v = mode === 'attack' ? m.xf : m.xa;
                          return (
                            <div key={k} title={v !== undefined ? `${mode === 'attack' ? 'Expected to score' : 'Expected to concede'} ${v.toFixed(2)}` : 'No MiPred numbers yet'}
                              className="rounded-md text-center text-white font-bold leading-tight py-1 relative"
                              style={{ background: v !== undefined ? colour(mode, v) : 'var(--surface-2)', color: v !== undefined ? '#fff' : 'var(--ink-soft)' }}>
                              {m.home ? short(m.opp) : short(m.opp).toLowerCase()}
                              {v !== undefined && <div className="text-[9px] font-semibold opacity-90">{v.toFixed(1)}</div>}
                              {ms.length > 1 && k === 0 && <span className="absolute -top-1 -right-1 text-[8px] bg-pl-purple text-pl-green rounded px-0.5">2×</span>}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
