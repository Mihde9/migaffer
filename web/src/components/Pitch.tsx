import type { Pos, SquadPick } from '@shared/squad.ts';
import { chanceNext, fixturesByTeam } from '@/lib/plan';
import { money } from '@/lib/time';
import type { Fixture, Player, Team } from '@/lib/types';
import { Shirt } from './Shirt';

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
  const colour = c === 0 ? 'bg-bad' : c <= 0.5 ? 'bg-warn' : 'bg-amber-300';
  return (
    <span className={`absolute -top-1 -left-1 ${colour} text-[10px] font-bold text-black rounded-full min-w-5 h-5 px-1 grid place-items-center ring-2 ring-black/20`} title={p.news ?? ''}>
      {Math.round(c * 100)}
    </span>
  );
}

export function PlayerChip({ pick, p, team, gw, fixtures, teams, onTap, highlight }: {
  pick: SquadPick; p?: Player; team?: Team; gw: number; fixtures: Fixture[]; teams: Map<number, Team>;
  onTap: (id: number) => void; highlight?: boolean;
}) {
  if (!p) return <div className="w-[72px] text-center text-xs text-white/70">#{pick.element}</div>;
  return (
    <button onClick={() => onTap(pick.element)}
      className={`relative w-[72px] sm:w-[84px] flex flex-col items-center rounded-xl pt-1 transition ${highlight ? 'ring-2 ring-pl-cyan bg-white/10' : ''}`}>
      <div className="relative">
        <Shirt short={team?.short_name} gk={p.pos === 'GKP'} size={46} />
        <ChanceDot p={p} />
        {(pick.is_captain || pick.is_vice_captain) && (
          <span className={`absolute -top-1 -right-1 text-[10px] font-black rounded-full w-5 h-5 grid place-items-center ring-2 ring-black/20 ${pick.is_captain ? 'bg-pl-green text-pl-purple' : 'bg-white text-pl-purple'}`}>
            {pick.is_captain ? 'C' : 'V'}
          </span>
        )}
      </div>
      <div className="w-full mt-0.5 rounded-t-md bg-pl-purple text-white text-[11px] font-semibold truncate px-1">{p.web_name}</div>
      <div className="w-full rounded-b-md bg-white/90 text-pl-purple text-[10px] truncate px-1 tabular">{opponents(p, gw, fixtures, teams)}</div>
      <div className="text-[10px] text-white/80 tabular">{money(pick.selling_price)}</div>
    </button>
  );
}

export function Pitch({ picks, players, teams, fixtures, gw, onTap, selected }: {
  picks: SquadPick[]; players: Map<number, Player>; teams: Map<number, Team>; fixtures: Fixture[]; gw: number;
  onTap: (id: number) => void; selected?: number | null;
}) {
  const starters = picks.filter((p) => p.position <= 11);
  const bench = picks.filter((p) => p.position > 11).sort((a, b) => a.position - b.position);
  const chip = (pk: SquadPick) => {
    const p = players.get(pk.element);
    return <PlayerChip key={pk.element} pick={pk} p={p} team={p ? teams.get(p.team) : undefined} gw={gw} fixtures={fixtures} teams={teams} onTap={onTap} highlight={selected === pk.element} />;
  };
  return (
    <div className="rounded-3xl overflow-hidden border border-line">
      <div className="relative px-1 py-3 space-y-3" style={{ background: 'repeating-linear-gradient(180deg, var(--pitch-a) 0 48px, var(--pitch-b) 48px 96px)' }}>
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
          <g fill="none" stroke="white" strokeOpacity=".28" strokeWidth=".5">
            <rect x="3" y="2" width="94" height="136" />
            <rect x="25" y="2" width="50" height="18" />
            <rect x="38" y="2" width="24" height="7" />
            <line x1="3" y1="138" x2="97" y2="138" />
            <path d="M40 20 Q50 27 60 20" />
          </g>
        </svg>
        {ORDER.map((pos) => (
          <div key={pos} className="relative flex justify-center gap-1 sm:gap-3">
            {starters.filter((pk) => players.get(pk.element)?.pos === pos).map(chip)}
          </div>
        ))}
      </div>
      <div className="bg-surface-2 px-1 py-2">
        <div className="text-[11px] uppercase tracking-wide text-ink-soft text-center mb-1">Bench (in order)</div>
        <div className="flex justify-center gap-1 sm:gap-3 [&_.text-white\/80]:text-ink-soft">{bench.map(chip)}</div>
      </div>
    </div>
  );
}
