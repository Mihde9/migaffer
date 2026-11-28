import type { Pos, SquadPick } from '@shared/squad.ts';
import { chanceNext, fixturesByTeam } from '@/lib/plan';
import { money } from '@/lib/time';
import type { Fixture, Player, Team } from '@/lib/types';
import { Shirt } from './Shirt';
import { useXp } from './Projection';
import type { Perf } from '@/lib/perf';

const ORDER: Pos[] = ['GKP', 'DEF', 'MID', 'FWD'];

export function opponents(p: Player, gw: number, fixtures: Fixture[], teams: Map<number, Team>): string {
  const fx = fixturesByTeam(fixtures, gw).get(p.team) ?? [];
  if (!fx.length) return 'No match';
  return fx.map((f) => {
    const home = f.team_h === p.team;
    const opp = teams.get(home ? f.team_a : f.team_h)?.short_name ?? '?';
    return `${opp} (${home ? 'H' : 'A'})`;
  }).join(', ');
}

function ChanceDot({ p }: { p: Player }) {
  const c = chanceNext(p);
  if (c >= 1) return null;
  const colour = c === 0 ? 'bg-bad text-white' : c <= 0.5 ? 'bg-warn text-black' : 'bg-amber-300 text-black';
  return (
    <span className={`absolute -top-1 -left-2 ${colour} text-[9px] font-black rounded-full min-w-5 h-5 px-1 grid place-items-center shadow`} title={p.news ?? ''}>
      {Math.round(c * 100)}%
    </span>
  );
}

interface ChipProps { pick: SquadPick; p?: Player; team?: Team; gw: number; fixtures: Fixture[]; teams: Map<number, Team>; onTap: (id: number) => void; highlight?: boolean; xp?: number; sell?: boolean; perf?: Perf['level'] }

/** ▲ amber = overperforming (returns above xG+xA: may cool off); ▼ cyan = underperforming (due a return). */
export function PerfIcon({ level, className = '', size = 16 }: { level?: Perf['level']; className?: string; size?: number }) {
  if (level !== 'over' && level !== 'under') return null;
  const over = level === 'over';
  return (
    <span className={`inline-grid place-items-center rounded-full shadow ring-2 ring-black/15 ${over ? 'bg-amber-400 text-[#3a2200]' : 'bg-pl-cyan text-[#00262a]'} ${className}`}
      style={{ width: size, height: size }} title={over ? 'Overperforming: returns above his xG + xA' : 'Underperforming: returns below his xG + xA'}>
      <svg viewBox="0 0 24 24" width={size * 0.7} height={size * 0.7} fill="currentColor" aria-hidden="true">
        {over ? <path d="M12 4l8 12H4z" /> : <path d="M12 20L4 8h16z" />}
      </svg>
    </span>
  );
}

/** Red badge on players MiGaffer's plan wants you to sell this week. */
export function SellBadge({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full bg-pl-pink text-white text-[9px] font-black px-1.5 py-0.5 shadow ${className}`} title="MiGaffer suggests selling him">
      <svg viewBox="0 0 24 24" className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7" /></svg>
      SELL
    </span>
  );
}

export function PlayerChip({ pick, p, team, gw, fixtures, teams, onTap, highlight, xp, sell, perf }: ChipProps) {
  if (!p) return <div className="w-[68px] text-center text-xs text-white/70">#{pick.element}</div>;
  return (
    <button onClick={() => onTap(pick.element)}
      className={`relative w-[72px] sm:w-[84px] flex flex-col items-center transition active:scale-95 ${highlight ? 'scale-105' : ''}`}>
      <div className={`relative rounded-full ${highlight ? 'ring-2 ring-pl-cyan ring-offset-2 ring-offset-transparent' : ''}`}>
        <div className="drop-shadow-[0_4px_4px_rgba(0,0,0,.3)]"><Shirt short={team?.short_name} gk={p.pos === 'GKP'} size={42} /></div>
        <ChanceDot p={p} />
        {sell && <SellBadge className="absolute top-6 -left-3 animate-pulse" />}
        <PerfIcon level={perf} className="absolute top-6 -right-2" />
        {(pick.is_captain || pick.is_vice_captain) && (
          <span className={`absolute -top-1 -right-2 text-[10px] font-black rounded-full w-5 h-5 grid place-items-center shadow ${pick.is_captain ? 'bg-pl-purple text-pl-green' : 'bg-white text-pl-purple'}`}>
            {pick.is_captain ? 'C' : 'V'}
          </span>
        )}
      </div>
      <div className="-mt-1 w-full rounded-lg bg-white shadow-[0_2px_6px_rgba(0,0,0,.18)] px-1 py-0.5 text-center">
        <div className="display text-[13px] text-[#2a0030] truncate leading-tight">{p.web_name}</div>
        <div className="text-[9px] text-[#6b5570] truncate leading-tight tabular">{opponents(p, gw, fixtures, teams)}</div>
      </div>
      {xp !== undefined && (
        <div className="-mt-0.5 rounded-b-md bg-pl-purple px-1.5 text-[10px] font-bold text-pl-green tabular leading-4 shadow">{xp.toFixed(1)}</div>
      )}
    </button>
  );
}

export function Pitch({ picks, players, teams, fixtures, gw, onTap, selected, sells, perf }: {
  picks: SquadPick[]; players: Map<number, Player>; teams: Map<number, Team>; fixtures: Fixture[]; gw: number;
  onTap: (id: number) => void; selected?: number | null; sells?: Map<number, number>; perf?: Map<number, Perf>;
}) {
  const starters = picks.filter((p) => p.position <= 11);
  const bench = picks.filter((p) => p.position > 11).sort((a, b) => a.position - b.position);
  const xp = useXp();
  const chip = (pk: SquadPick) => {
    const p = players.get(pk.element);
    return <PlayerChip key={pk.element} pick={pk} p={p} team={p ? teams.get(p.team) : undefined} gw={gw} fixtures={fixtures} teams={teams} onTap={onTap}
      highlight={selected === pk.element} xp={xp.has ? xp.next(pk.element) * (pk.is_captain ? 2 : 1) : undefined} sell={sells?.has(pk.element)} perf={perf?.get(pk.element)?.level} />;
  };
  return (
    <div className="relative">
      {/* Pitch drawn in perspective: narrower at the far end. */}
      <div className="relative pt-3 pb-10" style={{ filter: 'drop-shadow(0 10px 18px rgba(0,0,0,.18))' }}>
        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="pitchg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--pitch-top)" />
              <stop offset="1" stopColor="var(--pitch-bottom)" />
            </linearGradient>
            <clipPath id="pitchc"><path d="M9 0 H91 L100 100 H0 Z" /></clipPath>
          </defs>
          <path d="M9 0 H91 L100 100 H0 Z" fill="url(#pitchg)" />
          <g clipPath="url(#pitchc)">
            {[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x="0" y={i * 17} width="100" height="8.5" fill="#fff" opacity=".045" />)}
          </g>
          <g fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth=".35" vectorEffect="non-scaling-stroke">
            <path d="M11 1.5 H89 L98 98.5 H2 Z" />
            <path d="M31 1.5 V13 H69 V1.5" />
            <path d="M42 1.5 V5.5 H58 V1.5" />
            <path d="M42 13 Q50 18 58 13" />
            <line x1="5.6" y1="55" x2="94.4" y2="55" />
            <ellipse cx="50" cy="55" rx="13" ry="7.5" />
            <ellipse cx="50" cy="55" rx="22" ry="12.5" strokeOpacity=".18" />
            <ellipse cx="50" cy="55" rx="31" ry="17.5" strokeOpacity=".1" />
            <circle cx="50" cy="55" r=".6" fill="#fff" />
          </g>
        </svg>
        <div className="relative space-y-2.5 px-2">
          {ORDER.map((pos) => (
            <div key={pos} className="flex justify-center gap-0.5 sm:gap-4">
              {starters.filter((pk) => players.get(pk.element)?.pos === pos).map(chip)}
            </div>
          ))}
        </div>
      </div>
      {/* Bench tray */}
      <div className="relative -mt-7 mx-1 rounded-3xl px-2 pt-2 pb-3 shadow-lg border-t-2 border-pl-cyan/70 overflow-hidden"
        style={{
          background: 'repeating-linear-gradient(115deg, rgba(255,255,255,.035) 0 10px, transparent 10px 22px), linear-gradient(135deg, #4a0b55 0%, #37003c 55%, #24002a 100%)',
        }}>
        <div className="text-[10px] font-bold uppercase tracking-widest text-pl-cyan text-center mb-1">Bench · in order</div>
        <div className="flex justify-center gap-1.5 sm:gap-4">{bench.map(chip)}</div>
      </div>
    </div>
  );
}

/** List view: every player with price, selling price, chance of playing and season points as a bar. */
export function SquadList({ picks, players, teams, fixtures, gw, onTap, sells, perf }: {
  picks: SquadPick[]; players: Map<number, Player>; teams: Map<number, Team>; fixtures: Fixture[]; gw: number; onTap: (id: number) => void;
  sells?: Map<number, number>; perf?: Map<number, Perf>;
}) {
  const xp = useXp();
  // Bar: expected points over the next 5 Gameweeks, against the best in your squad
  // (season points until the first projections exist).
  const barVal = (id: number) => (xp.has ? xp.over(id, 5) : players.get(id)?.total_points ?? 0);
  const maxBar = Math.max(1, ...picks.map((pk) => barVal(pk.element)));
  const group = (label: string, list: SquadPick[]) => (
    <div key={label}>
      <div className="text-[11px] uppercase tracking-wide text-ink-soft px-1 mb-1">{label}</div>
      <div className="card divide-y divide-line">
        {list.map((pk) => {
          const p = players.get(pk.element);
          if (!p) return null;
          const t = teams.get(p.team);
          const c = chanceNext(p);
          return (
            <button key={pk.element} onClick={() => onTap(pk.element)} className="w-full flex items-center gap-3 px-3 py-2 text-left">
              <Shirt short={t?.short_name} gk={p.pos === 'GKP'} size={32} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold truncate">{p.web_name}</span>
                  {pk.is_captain && <span className="text-[10px] font-black bg-pl-purple text-pl-green rounded px-1">C</span>}
                  {pk.is_vice_captain && <span className="text-[10px] font-black bg-surface-2 rounded px-1">V</span>}
                  {c < 1 && <span className={`text-[10px] font-bold ${c === 0 ? 'text-bad' : 'text-warn'}`}>{Math.round(c * 100)}%</span>}
                  {sells?.has(pk.element) && <SellBadge />}
                  <PerfIcon level={perf?.get(pk.element)?.level} size={15} />
                </div>
                <div className="text-[11px] text-ink-soft truncate">{t?.short_name} · {p.pos} · {opponents(p, gw, fixtures, teams)}</div>
                <div className="flex items-center gap-1.5 mt-1">
                  <div className="flex-1 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-pl-cyan to-pl-green" style={{ width: `${(barVal(pk.element) / maxBar) * 100}%` }} />
                  </div>
                  <span className="text-[10px] text-ink-soft tabular shrink-0">{xp.has ? `${barVal(pk.element).toFixed(1)} next 5` : `${p.total_points} pts`}</span>
                </div>
              </div>
              <div className="text-right">
                {xp.has
                  ? <div className="font-black text-lg leading-none text-good">{xp.next(pk.element).toFixed(1)}<span className="text-[10px] text-ink-soft font-normal"> xP</span></div>
                  : <div className="font-bold tabular">{p.total_points}<span className="text-[10px] text-ink-soft font-normal"> pts</span></div>}
                <div className="text-[11px] text-ink-soft tabular">{xp.get(pk.element) ? `${Math.round(xp.get(pk.element)!.p_return * 100)}% return · ` : ''}{money(pk.selling_price)}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
  const xi = picks.filter((p) => p.position <= 11);
  return (
    <div className="space-y-2.5">
      {xp.has && (
        <p className="text-[11px] text-ink-soft px-1">
          <b className="text-good">xP</b> = expected points next Gameweek · <b className="text-ink">% return</b> = chance of 4+ points · bar = expected points over the next 5 Gameweeks.
        </p>
      )}
      {ORDER.map((pos) => group(pos === 'GKP' ? 'Goalkeeper' : pos === 'DEF' ? 'Defenders' : pos === 'MID' ? 'Midfielders' : 'Forwards',
        xi.filter((pk) => players.get(pk.element)?.pos === pos)))}
      {group('Bench', picks.filter((p) => p.position > 11).sort((a, b) => a.position - b.position))}
    </div>
  );
}
