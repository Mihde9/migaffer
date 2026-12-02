import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Pos } from '@shared/squad.ts';
import { chanceNext, fixturesByTeam } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { lagos, money } from '@/lib/time';
import type { Player, PlayerGw } from '@/lib/types';
import { VerdictButtons } from './ClaudeCheck';
import { RuleButtons } from './PlanRules';
import { Shirt } from './Shirt';
import { NextGwProjection, NextGwsStrip } from './Projection';

const POS_NAME: Record<Pos, string> = { GKP: 'goalkeeper', DEF: 'defender', MID: 'midfielder', FWD: 'forward' };

/** Player details: header, Summary (next match, ownership, points vs position average) and Stats. */
/** advice: optional panel shown first on the Summary tab (MiGaffer's swap advice for your own players). */
export function PlayerCard({ p, gw, onClose, actions, priceLine, advice }: { p: Player; gw: number; onClose: () => void; actions?: ReactNode; priceLine?: ReactNode; advice?: ReactNode }) {
  const st = useStore();
  const [tab, setTab] = useState<'summary' | 'stats'>('summary');
  const [hist, setHist] = useState<PlayerGw[] | null>(null);
  const team = st.teams.get(p.team);

  useEffect(() => { let on = true; setHist(null); st.history(p.id).then((h) => on && setHist(h)); return () => { on = false; }; }, [p.id, st]);

  const samePos = useMemo(() => [...st.players.values()].filter((x) => x.pos === p.pos), [st.players, p.pos]);
  const rank = useMemo(() => [...samePos].sort((a, b) => b.total_points - a.total_points).findIndex((x) => x.id === p.id) + 1, [samePos, p.id]);
  const finishedGws = st.events.filter((e) => e.finished).length || 1;

  return (
    <div>
      {/* Header */}
      <div className="relative overflow-hidden rounded-t-3xl px-4 pt-4 pb-3 text-white" style={{ background: 'radial-gradient(120% 140% at 100% 0%, #6a0b78 0%, #37003c 55%, #1d0022 100%)' }}>
        <svg className="absolute -right-10 -top-10 opacity-20" width="220" height="220" viewBox="0 0 220 220" aria-hidden="true">
          {[40, 70, 100].map((r) => <circle key={r} cx="110" cy="110" r={r} fill="none" stroke="#04f5ff" strokeWidth="1" />)}
        </svg>
        <div className="flex justify-between items-start relative">
          <div className="min-w-0">
            <div className="text-xl font-black leading-tight truncate">{p.web_name}</div>
            <div className="text-xs text-white/70">{team?.short_name} · {p.pos}</div>
            <div className="flex gap-5 mt-3">
              <Stat k="Price" v={money(p.now_cost)} />
              <Stat k="Pts/match" v={(p.total_points / finishedGws).toFixed(1)} />
              <Stat k="Rank" v={`#${rank}`} sub={p.pos} />
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-white/10 grid place-items-center">✕</button>
            <div className="drop-shadow-[0_8px_16px_rgba(0,0,0,.4)]"><Shirt short={team?.short_name} gk={p.pos === 'GKP'} size={78} /></div>
          </div>
        </div>
        <div className="relative mt-3 grid grid-cols-2 text-sm">
          {(['summary', 'stats'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`pb-2 font-semibold border-b-2 ${tab === t ? 'border-pl-green text-white' : 'border-transparent text-white/60'}`}>
              {t === 'summary' ? 'Summary' : 'Stats'}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 space-y-2.5">
        {tab === 'summary' ? (
          <>
            {advice}
            <NextMatch p={p} gw={gw} />
            {p.news && <p className="text-sm text-warn">{p.news}{p.news_added && <span className="text-ink-soft"> · {lagos(p.news_added)}</span>}</p>}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
              <div className="text-[12px]"><b>Team news verdict</b> <span className="text-ink-soft">GW{gw}</span>
                {st.verdicts.get(p.id)?.gw === gw && <div className="text-[11px] text-ink-soft">recorded {lagos(st.verdicts.get(p.id)!.created_at)}</div>}
              </div>
              <VerdictButtons playerId={p.id} gw={gw} />
            </div>
            <RuleButtons playerId={p.id} />
            <NextGwProjection p={p} gw={gw} />
            <NextGwsStrip p={p} fromGw={gw} />
            {priceLine}
            <PointsChart hist={hist} p={p} />
            <VsAverage p={p} samePos={samePos} finishedGws={finishedGws} />
            {actions}
          </>
        ) : (
          <StatsTable hist={hist} p={p} />
        )}
      </div>
    </div>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-white/60">{k}</div>
      <div className="font-black text-lg leading-tight tabular">{v}{sub && <span className="text-[10px] font-semibold text-white/60 ml-1">{sub}</span>}</div>
    </div>
  );
}

export function Ring({ value, label, colour = 'var(--color-pl-green)' }: { value: number; label: string; colour?: string }) {
  const r = 22, c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-2">
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--line)" strokeWidth="5" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={colour} strokeWidth="5" strokeLinecap="round"
          strokeDasharray={`${(Math.min(100, value) / 100) * c} ${c}`} transform="rotate(-90 28 28)" />
        <text x="28" y="32" textAnchor="middle" fontSize="12" fontWeight="800" fill="currentColor">{Math.round(value)}%</text>
      </svg>
      <span className="text-[11px] leading-tight text-ink-soft w-16">{label}</span>
    </div>
  );
}

function NextMatch({ p, gw }: { p: Player; gw: number }) {
  const st = useStore();
  const fx = fixturesByTeam(st.fixtures, gw).get(p.team) ?? [];
  return (
    <div className="card p-3 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wide text-ink-soft">Next match · GW{gw}</div>
        {fx.length === 0 && <div className="font-bold">No match (blank)</div>}
        {fx.map((f) => {
          const home = f.team_h === p.team;
          const opp = st.teams.get(home ? f.team_a : f.team_h);
          return (
            <div key={f.id} className="flex items-center gap-2 mt-1">
              <Shirt short={opp?.short_name} size={26} />
              <div>
                <div className="font-bold text-sm">{home ? 'vs' : '@'} {opp?.short_name} <span className="text-ink-soft font-normal">({home ? 'H' : 'A'})</span></div>
                <div className="text-[11px] text-ink-soft">{lagos(f.kickoff_utc)}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-1">
        <Ring value={chanceNext(p) * 100} label="Chance of playing" colour={chanceNext(p) >= 1 ? 'var(--color-good)' : chanceNext(p) > 0.5 ? 'var(--color-warn)' : 'var(--color-bad)'} />
        <Ring value={p.selected_by ?? 0} label="Owned by managers" colour="var(--color-pl-cyan)" />
      </div>
    </div>
  );
}

/** Points per Gameweek for this player against the average player in the same position. */
function PointsChart({ hist, p }: { hist: PlayerGw[] | null; p: Player }) {
  const st = useStore();
  const gws = st.events.filter((e) => e.finished).map((e) => e.id).slice(-8);
  const avg = new Map(st.posAvg.filter((a) => a.pos === p.pos).map((a) => [a.gw, Number(a.avg_points)]));
  if (!gws.length) return null;
  if (hist === null) return <div className="card p-3 h-44 animate-pulse" />;
  const mine = new Map(hist.map((h) => [h.gw, h.points]));
  const pts = gws.map((g) => mine.get(g) ?? 0);
  const av = gws.map((g) => avg.get(g) ?? null);
  const max = Math.max(8, ...pts, ...av.map((x) => x ?? 0)) * 1.15;
  const W = 320, H = 130, L = 22, B = 18, T = 10;
  const x = (i: number) => L + 10 + (i * (W - L - 30)) / Math.max(1, gws.length - 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = (vals: (number | null)[]) => vals.map((v, i) => (v === null ? '' : `${i === 0 || vals[i - 1] === null ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join(' ');
  const ticks = [0, Math.round(max / 2), Math.round(max * 0.9)];
  return (
    <div className="card p-3">
      <div className="flex items-center justify-between mb-1">
        <div className="font-bold text-sm">Fantasy points</div>
        <div className="flex gap-3 text-[11px]">
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-pl-green inline-block" />{p.web_name}</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-pl-cyan inline-block" />{p.pos} average</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Points per Gameweek against the ${p.pos} average`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray="2 4" />
            <text x={L - 4} y={y(t) + 3} fontSize="8" textAnchor="end" fill="var(--ink-soft)">{t}</text>
          </g>
        ))}
        <path d={path(av)} fill="none" stroke="var(--pl-cyan)" strokeWidth="2" strokeDasharray="4 3" />
        <path d={path(pts)} fill="none" stroke="var(--pl-green)" strokeWidth="2.5" strokeLinejoin="round" />
        {pts.map((v, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(v)} r="3.5" fill="var(--surface)" stroke="var(--pl-green)" strokeWidth="2" />
            <rect x={x(i) - 9} y={y(v) - 17} width="18" height="11" rx="3" fill="var(--pl-purple)" />
            <text x={x(i)} y={y(v) - 9} fontSize="8" fontWeight="700" textAnchor="middle" fill="#fff">{v}</text>
            <text x={x(i)} y={H - 4} fontSize="8" textAnchor="middle" fill="var(--ink-soft)">GW{gws[i]}</text>
          </g>
        ))}
      </svg>
      {st.posAvg.length === 0 && <p className="text-[11px] text-ink-soft">Position averages appear after migration 0002 and the next daily run.</p>}
    </div>
  );
}

/** Per-match numbers against the average player in the same position (players with 270+ minutes). */
function VsAverage({ p, samePos, finishedGws }: { p: Player; samePos: Player[]; finishedGws: number }) {
  const pool = samePos.filter((x) => x.minutes >= 270);
  const mean = (f: (x: Player) => number) => pool.reduce((s, x) => s + f(x), 0) / Math.max(1, pool.length);
  const rows: [string, number, number, (v: number) => string][] = [
    ['Points per match', p.total_points / finishedGws, mean((x) => x.total_points / finishedGws), (v) => v.toFixed(1)],
    ['Minutes per match', p.minutes / finishedGws, mean((x) => x.minutes / finishedGws), (v) => v.toFixed(0)],
    ['xG per 90', p.xg90 ?? 0, mean((x) => x.xg90 ?? 0), (v) => v.toFixed(2)],
    ['xA per 90', p.xa90 ?? 0, mean((x) => x.xa90 ?? 0), (v) => v.toFixed(2)],
    ['Form', p.form ?? 0, mean((x) => x.form ?? 0), (v) => v.toFixed(1)],
  ];
  return (
    <div className="card p-3">
      <div className="font-bold text-sm mb-2">Against the average {POS_NAME[p.pos]}</div>
      <div className="space-y-2">
        {rows.filter(([, , a]) => a > 0).map(([k, v, a, fmt]) => {
          const max = Math.max(v, a) * 1.15 || 1;
          const better = v >= a;
          return (
            <div key={k}>
              <div className="flex justify-between text-xs"><span>{k}</span><span className="tabular"><b className={better ? 'text-good' : 'text-bad'}>{fmt(v)}</b> <span className="text-ink-soft">vs {fmt(a)}</span></span></div>
              <div className="relative h-2 mt-1 rounded-full bg-surface-2">
                <div className={`absolute inset-y-0 left-0 rounded-full ${better ? 'bg-pl-green' : 'bg-pl-pink'}`} style={{ width: `${(v / max) * 100}%` }} />
                <div className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-ink" style={{ left: `${(a / max) * 100}%` }} title="Position average" />
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-ink-soft mt-2">Average of {pool.length} {POS_NAME[p.pos]}s with 270+ minutes this season. The dark tick is the average.</p>
    </div>
  );
}

function StatsTable({ hist, p }: { hist: PlayerGw[] | null; p: Player }) {
  if (hist === null) return <div className="card p-3 h-40 animate-pulse" />;
  const sum = (k: keyof PlayerGw) => hist.reduce((s, h) => s + Number(h[k] ?? 0), 0);
  const apps = hist.filter((h) => h.minutes > 0).length;
  const goalPts: Record<Pos, number> = { GKP: 10, DEF: 6, MID: 5, FWD: 4 };
  const csPts: Record<Pos, number> = { GKP: 4, DEF: 4, MID: 1, FWD: 0 };
  const dcThr = p.pos === 'DEF' ? 10 : 12;
  const dcHits = p.pos === 'GKP' ? 0 : hist.filter((h) => h.dc >= dcThr).length;
  const rows: [string, number | string, number | string][] = [
    ['Appearances', apps, '—'],
    ['Minutes', sum('minutes'), hist.reduce((s, h) => s + (h.minutes >= 60 ? 2 : h.minutes > 0 ? 1 : 0), 0)],
    ['Goals', sum('goals'), sum('goals') * goalPts[p.pos]],
    ['Assists', sum('assists'), sum('assists') * 3],
    ['Clean sheets', sum('clean_sheets'), sum('clean_sheets') * csPts[p.pos]],
    ['Defensive contribution games', dcHits, dcHits * 2],
    ['Bonus', sum('bonus'), sum('bonus')],
    ...(p.pos === 'GKP' ? [['Saves', sum('saves'), '≈' + Math.floor(sum('saves') / 3)] as [string, number, string]] : []),
    ['Yellow cards', sum('yellow'), -sum('yellow')],
    ['Red cards', sum('red'), -3 * sum('red')],
    ['Expected goals (xG)', sum('xg').toFixed(2), '—'],
    ['Expected assists (xA)', sum('xa').toFixed(2), '—'],
  ];
  return (
    <div className="card overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-ink-soft">
          <tr><th className="text-left p-2">Action</th><th className="text-right p-2">#</th><th className="text-right p-2">Pts</th></tr>
        </thead>
        <tbody>
          {rows.map(([k, n, pts]) => (
            <tr key={k} className="border-t border-line"><td className="p-2">{k}</td><td className="p-2 text-right tabular">{n}</td><td className="p-2 text-right tabular font-semibold">{pts}</td></tr>
          ))}
          <tr className="border-t border-line bg-surface-2 font-bold"><td className="p-2">Season total</td><td /><td className="p-2 text-right tabular">{p.total_points}</td></tr>
        </tbody>
      </table>
      <p className="text-[11px] text-ink-soft p-2">Points per action are worked out from the counts; minutes points and double Gameweeks make the season total differ slightly.</p>
    </div>
  );
}
