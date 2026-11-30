import { Link } from 'react-router-dom';
import { useStore } from '@/lib/store';
import { ago } from '@/lib/time';
import { Shirt } from './Shirt';

const CHIP: Record<string, string> = { wildcard: 'WC', freehit: 'FH', bboost: 'BB', '3xc': 'TC', manager: 'AM' };

/** Mini-leagues: tables, rivals' captains and chips (after each deadline), ownership and differentials. */
export function RivalsView() {
  const st = useStore();
  const r = st.meta.rivals;
  const name = (id: number) => st.players.get(id)?.web_name ?? `#${id}`;
  const team = (id: number) => st.teams.get(st.players.get(id)?.team ?? 0)?.short_name;
  const myId = st.settings?.team_id;
  if (!st.settings?.league_ids?.length) {
    return <div className="card p-3 text-sm space-y-1.5"><div className="font-bold">Add your mini-leagues</div>
      <p className="text-ink-soft">Put your mini-league IDs in <Link className="underline" to="/settings">Settings → Planning</Link>. The ID is the number in the league's address on the FPL site (…/leagues/<b>123456</b>/standings/c). Rivals update with the next daily run.</p></div>;
  }
  if (!r) return <div className="card p-3 text-sm text-ink-soft">Rivals appear after the next daily run.</div>;
  const caps = Object.entries(r.captaincy).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const owned = Object.entries(r.ownership).sort((a, b) => b[1] - a[1]).slice(0, 10);
  return (
    <div className="space-y-2.5">
      <p className="text-[11px] text-ink-soft px-1">Rivals' squads for GW{r.gw} ({r.n_rivals} rivals). FPL only shows squads after each deadline. Updated {ago(r.at)}.</p>

      <div className="card p-3 space-y-1.5">
        <div className="font-bold text-sm">Your differentials</div>
        <div className="text-[12.5px]"><span className="text-good font-semibold">Yours, owned by under 25% of rivals:</span> {r.differentials.mine.map(name).join(', ') || 'none'}</div>
        <div className="text-[12.5px]"><span className="text-bad font-semibold">Theirs, owned by half or more, not by you:</span> {r.differentials.theirs.map(name).join(', ') || 'none'}</div>
      </div>

      <div className="card p-3">
        <div className="font-bold text-sm mb-1">Rivals' captains (GW{r.gw})</div>
        {caps.map(([id, s]) => (
          <div key={id} className="flex items-center gap-2 text-[13px] py-0.5">
            <Shirt short={team(Number(id))} size={20} /><span className="flex-1">{name(Number(id))}</span>
            <div className="w-24 h-1.5 rounded-full bg-surface-2 overflow-hidden"><div className="h-full bg-pl-pink" style={{ width: `${s * 100}%` }} /></div>
            <b className="tabular w-10 text-right">{Math.round(s * 100)}%</b>
          </div>
        ))}
      </div>

      <div className="card p-3">
        <div className="font-bold text-sm mb-1">Most owned by your rivals</div>
        {owned.map(([id, s]) => (
          <div key={id} className="flex items-center gap-2 text-[13px] py-0.5">
            <Shirt short={team(Number(id))} size={20} /><span className="flex-1">{name(Number(id))}{st.working?.picks.some((p) => p.element === Number(id)) ? <span className="ml-1 text-[10px] font-black bg-pl-green text-pl-purple rounded px-1">MINE</span> : ''}</span>
            <div className="w-24 h-1.5 rounded-full bg-surface-2 overflow-hidden"><div className="h-full bg-pl-cyan" style={{ width: `${s * 100}%` }} /></div>
            <b className="tabular w-10 text-right">{Math.round(s * 100)}%</b>
          </div>
        ))}
      </div>

      {r.leagues.map((lg) => (
        <div key={lg.id} className="card p-3">
          <div className="font-bold text-sm mb-1">{lg.name}</div>
          <table className="w-full text-[12px] tabular">
            <thead className="text-[10px] uppercase text-ink-soft"><tr><th className="text-left">#</th><th className="text-left">Team</th><th className="text-left">Capt.</th><th className="text-left">Chips used</th><th className="text-right">Total</th></tr></thead>
            <tbody>
              {lg.standings.slice(0, 25).map((s) => {
                const rv = r.rivals[s.entry];
                const me = s.entry === myId;
                return (
                  <tr key={s.entry} className={`border-t border-line ${me ? 'font-bold text-good' : ''}`}>
                    <td>{s.rank}{s.rank < s.last_rank ? <span className="text-good">▲</span> : s.rank > s.last_rank ? <span className="text-bad">▼</span> : ''}</td>
                    <td className="truncate max-w-[110px]">{s.entry_name}</td>
                    <td className="truncate max-w-[70px]">{rv ? name(rv.captain) : me ? 'you' : '–'}</td>
                    <td>{rv ? rv.chips_used.map((c) => CHIP[c.name] ?? c.name).join(' ') || '–' : '–'}</td>
                    <td className="text-right">{s.total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
