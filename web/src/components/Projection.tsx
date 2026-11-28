import type { Pos } from '@shared/squad.ts';
import { fixturesByTeam } from '@/lib/plan';
import { useStore } from '@/lib/store';
import type { Player, Projection } from '@/lib/types';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Expected points with a "bad day – good day" range bar (10th–90th percentile of 10,000 simulations). */
export function RangeBar({ p, max = 16 }: { p: Projection; max?: number }) {
  const x = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  return (
    <div className="relative h-3 rounded-full bg-surface-2" aria-label={`Range ${p.p10} to ${p.p90} points`}>
      <div className="absolute inset-y-0 rounded-full bg-gradient-to-r from-pl-cyan/50 to-pl-green/70" style={{ left: x(p.p10), width: `calc(${x(p.p90)} - ${x(p.p10)})` }} />
      <div className="absolute -top-0.5 -bottom-0.5 w-1 rounded bg-pl-purple dark:bg-white" style={{ left: x(p.xpts) }} title={`Expected ${p.xpts.toFixed(1)}`} />
    </div>
  );
}

function Chance({ k, v, strong = false }: { k: string; v: number; strong?: boolean }) {
  const tone = v >= 0.6 ? 'text-good' : v >= 0.3 ? 'text-ink' : 'text-ink-soft';
  return (
    <div className={`rounded-lg px-2 py-1.5 text-center ${strong ? 'bg-pl-green/15' : 'bg-surface-2'}`}>
      <div className={`font-black text-lg leading-none ${tone}`}>{pct(v)}</div>
      <div className="text-[10px] text-ink-soft mt-0.5 leading-tight">{k}</div>
    </div>
  );
}

/** Next Gameweek block for the player card. */
export function NextGwProjection({ p, gw }: { p: Player; gw: number }) {
  const st = useStore();
  const pr = st.proj.get(p.id)?.get(gw);
  if (!pr) {
    return <div className="card p-3 text-sm text-ink-soft">{st.proj.size ? 'No match this Gameweek, or not expected to feature.' : 'Projections appear after the next daily run.'}</div>;
  }
  const pos = p.pos as Pos;
  const cells: [string, number, boolean?][] = [
    ['Plays', pr.p_play], ['Starts', pr.p_start], ['60+ mins', pr.p_60],
    ['Goal', pr.p_goal], ['Assist', pr.p_assist],
    ...(pos !== 'FWD' ? [['Clean sheet', pr.p_cs] as [string, number]] : []),
    ...(pos !== 'GKP' ? [['Def. contribution', pr.p_dc] as [string, number]] : []),
    ['Bonus', pr.p_bonus],
    ['Return 4+', pr.p_return, true], ['Haul 10+', pr.p_haul, true],
  ];
  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-end justify-between">
        <div>
          <div className="label">GW{gw} projection{pr.n_matches > 1 ? ' · double Gameweek' : ''}</div>
          <div className="font-black text-3xl leading-none">{pr.xpts.toFixed(1)}<span className="text-sm text-ink-soft font-normal ml-1">expected pts</span></div>
        </div>
        <div className="text-right text-xs text-ink-soft">bad day <b className="text-ink">{pr.p10}</b> · typical <b className="text-ink">{pr.p50}</b> · good day <b className="text-ink">{pr.p90}</b></div>
      </div>
      <RangeBar p={pr} />
      <div className="grid grid-cols-5 gap-1">
        {cells.map(([k, v, s]) => <Chance key={k} k={k} v={v} strong={s} />)}
      </div>
      <p className="text-[10px] text-ink-soft">From 10,000 simulated matches using MiPred's match model, recent minutes, xG/xA and availability. Range = 10th to 90th percentile.</p>
    </div>
  );
}

/** Expected points for the next few Gameweeks, as small columns with opponents. */
export function NextGwsStrip({ p, fromGw, n = 6 }: { p: Player; fromGw: number; n?: number }) {
  const st = useStore();
  const gws = Array.from({ length: n }, (_, i) => fromGw + i).filter((g) => g <= 38);
  const vals = gws.map((g) => st.proj.get(p.id)?.get(g)?.xpts ?? 0);
  const max = Math.max(4, ...vals);
  if (!st.proj.size) return null;
  return (
    <div className="card p-3">
      <div className="flex justify-between items-baseline mb-1">
        <div className="font-bold text-sm">Next {gws.length} Gameweeks</div>
        <div className="text-xs text-ink-soft">total <b className="text-ink">{vals.reduce((a, b) => a + b, 0).toFixed(1)}</b> pts</div>
      </div>
      <div className="flex items-end gap-1.5 h-20">
        {gws.map((g, i) => (
          <div key={g} className="flex-1 flex flex-col items-center justify-end h-full">
            <span className="text-[10px] tabular">{vals[i].toFixed(1)}</span>
            <div className="w-full rounded-t bg-pl-green/70" style={{ height: `${Math.max(3, (vals[i] / max) * 75)}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-0.5">
        {gws.map((g) => {
          const fx = fixturesByTeam(st.fixtures, g).get(p.team) ?? [];
          const opp = fx.map((f) => (f.team_h === p.team ? st.teams.get(f.team_a)?.short_name : (st.teams.get(f.team_h)?.short_name ?? '').toLowerCase())).join('+') || '—';
          return <div key={g} className="flex-1 text-center leading-tight"><div className="text-[9px] text-ink-soft">GW{g}</div><div className="text-[9px] font-semibold truncate">{opp}</div></div>;
        })}
      </div>
      <p className="text-[10px] text-ink-soft mt-1">Capitals = home, lower case = away.</p>
    </div>
  );
}

/** Small helper for lists: expected points next GW and over the next n. */
export function useXp() {
  const st = useStore();
  const gw = st.working?.gw ?? st.nextEvent?.id ?? 1;
  return {
    gw,
    has: st.proj.size > 0,
    next: (id: number) => st.proj.get(id)?.get(gw)?.xpts ?? 0,
    over: (id: number, n = 5) => Array.from({ length: n }, (_, i) => st.proj.get(id)?.get(gw + i)?.xpts ?? 0).reduce((a, b) => a + b, 0),
    get: (id: number) => st.proj.get(id)?.get(gw),
  };
}
