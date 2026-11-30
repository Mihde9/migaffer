import { useStore } from '@/lib/store';
import { ago, money } from '@/lib/time';
import { Shirt } from './Shirt';

const sign = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}`;

/** Transfer review: how each transfer and hit worked out against keeping the old player. */
export function ReviewView() {
  const st = useStore();
  const r = st.meta.transfer_review;
  const name = (id: number) => st.players.get(id)?.web_name ?? `#${id}`;
  const team = (id: number) => st.teams.get(st.players.get(id)?.team ?? 0)?.short_name;
  if (!r) return <div className="card p-3 text-sm text-ink-soft">The review appears after the next daily run.</div>;
  if (!r.gws.length) return <div className="card p-3 text-sm text-ink-soft">No transfers in finished Gameweeks yet.</div>;
  const season = r.gws.reduce((a, g) => a + g.net_since, 0);
  const hits = r.gws.reduce((a, g) => a + g.hits, 0);
  return (
    <div className="space-y-2.5">
      <div className="card p-3 grid grid-cols-3 text-center">
        <div><div className="label">Transfers</div><div className="font-black text-xl">{r.gws.reduce((a, g) => a + g.transfers.length, 0)}</div></div>
        <div><div className="label">Hits taken</div><div className={`font-black text-xl ${hits ? 'text-bad' : ''}`}>{hits ? `−${hits}` : '0'}</div></div>
        <div><div className="label">Net gain so far</div><div className={`font-black text-xl ${season >= 0 ? 'text-good' : 'text-bad'}`}>{sign(season)}</div></div>
      </div>
      <p className="text-[11px] text-ink-soft px-1">
        Each transfer against keeping the player you sold: points in that Gameweek, and every Gameweek since (to GW{r.last_gw}), with hits taken off.
        Free Hit weeks are left out. Updated {ago(r.at)}.
      </p>
      {r.gws.map((g) => (
        <div key={g.gw} className="card p-3 space-y-2">
          <div className="flex justify-between items-baseline">
            <div className="font-bold">GW{g.gw}{g.chip ? ` · ${g.chip}` : ''}{g.hits ? <span className="text-bad"> · −{g.hits} hit</span> : ''}</div>
            <div className="text-[12px]">that week <b className={g.net_gw >= 0 ? 'text-good' : 'text-bad'}>{sign(g.net_gw)}</b> · since <b className={g.net_since >= 0 ? 'text-good' : 'text-bad'}>{sign(g.net_since)}</b></div>
          </div>
          {g.transfers.map((t, k) => {
            const d = t.since_in - t.since_out;
            return (
              <div key={k} className="flex items-center gap-2 text-[12.5px] border-t border-line pt-1.5">
                <Shirt short={team(t.out)} size={20} />
                <span className="truncate"><span className="text-bad">{name(t.out)}</span> {t.since_out}</span>
                <span className="text-ink-soft">→</span>
                <Shirt short={team(t.in)} size={20} />
                <span className="truncate flex-1"><span className="text-good">{name(t.in)}</span> {t.since_in}</span>
                <span className={`font-black tabular ${d >= 0 ? 'text-good' : 'text-bad'}`}>{sign(d)}</span>
              </div>
            );
          })}
          <p className="text-[10px] text-ink-soft">{g.transfers.map((t) => `${name(t.in)} bought ${money(t.cost)}, ${name(t.out)} sold ${money(t.sold)}`).join(' · ')}</p>
        </div>
      ))}
    </div>
  );
}
