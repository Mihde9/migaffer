import { useMemo, useState } from 'react';
import { chipPlan, gwShapes, type ChipAdvice } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { countdown, lagos } from '@/lib/time';

export const CHIP_NAMES: Record<string, string> = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };

export default function Chips() {
  const st = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const squad = st.working;
  const teamShort = useMemo(() => new Map([...st.teams.values()].map((t) => [t.id, t.short_name])), [st.teams]);
  const advice = useMemo(() => (squad ? chipPlan({ ...squad, warnings: [] }, st.players, st.fixtures, st.events, teamShort) : []), [squad, st.players, st.fixtures, st.events, teamShort]);
  const nextGw = squad?.gw ?? st.nextEvent?.id ?? 1;
  const shapes = useMemo(() => gwShapes(st.fixtures, [...st.teams.keys()], Array.from({ length: 8 }, (_, i) => nextGw + i).filter((g) => g <= 38)), [st.fixtures, st.teams, nextGw]);

  const firstHalf = advice.filter((a) => a.chip.stop_event <= 19);
  const gw19 = st.events.find((e) => e.id === 19);
  const daysLeft = gw19 ? (new Date(gw19.deadline_utc).getTime() - Date.now()) / 86400000 : Infinity;

  const playChip = async (name: string) => {
    setBusy(true); setMsg(null);
    try { await st.addMove({ kind: 'chip', payload: { name } }, 'chip-planner'); setMsg(`${CHIP_NAMES[name]} marked as played for GW${nextGw}.`); }
    catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  if (!squad) return <div className="card p-5">Import your team first (Settings → Sync from FPL).</div>;

  return (
    <div className="space-y-3">
      {firstHalf.length > 0 && gw19 && nextGw <= 19 && (
        <div className={`card p-4 ${daysLeft < 14 ? 'border-bad' : 'border-warn'}`}>
          <div className="text-xs uppercase tracking-wide text-ink-soft">Use it or lose it</div>
          <div className="text-lg font-bold">{firstHalf.length} first-half chip{firstHalf.length > 1 ? 's' : ''} expire at the GW19 deadline</div>
          <div className="tabular">{lagos(gw19.deadline_utc)} Lagos · <b>{countdown(gw19.deadline_utc)}</b> left</div>
          <p className="text-sm text-ink-soft mt-1">Chips you haven't played by then are lost. They do not carry into the second half. Plan below: {firstHalf.map((a) => `${CHIP_NAMES[a.chip.name]} ${a.best ? `GW${a.best.gw}` : '(wildcard: after projections)'}`).join(' · ')}.</p>
        </div>
      )}

      <div className="card p-4">
        <h3 className="font-bold mb-2">Next 8 Gameweeks</h3>
        <div className="space-y-1 text-sm">
          {shapes.map((s) => (
            <div key={s.gw} className="flex items-center gap-2">
              <span className="w-12 font-semibold tabular">GW{s.gw}</span>
              <span className="text-ink-soft tabular w-16">{s.nFixtures} games</span>
              {s.double.length > 0 && <span className="px-2 rounded-full bg-good/20 text-good text-xs font-bold">Double: {s.double.map((t) => teamShort.get(t)).join(', ')}</span>}
              {s.blank.length > 0 && s.nFixtures > 0 && <span className="px-2 rounded-full bg-bad/20 text-bad text-xs font-bold">Blank: {s.blank.map((t) => teamShort.get(t)).join(', ')}</span>}
              {s.nFixtures === 0 && <span className="text-ink-soft text-xs">fixtures not set yet</span>}
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-ink-soft px-1">Provisional values: each player's season points per match, adjusted for how many goals each opponent scores and concedes this season, the number of matches and availability. Phase 3 replaces these with full projections built on MiPred's match model.</p>
      {msg && <div className="card p-3 text-sm">{msg}</div>}

      {advice.map((a) => <ChipCard key={`${a.chip.name}-${a.chip.start_event}`} a={a} nextGw={nextGw} busy={busy} onPlay={playChip} />)}
      {advice.length === 0 && <div className="card p-4">No chips left.</div>}
    </div>
  );
}

function ChipCard({ a, nextGw, busy, onPlay }: { a: ChipAdvice; nextGw: number; busy: boolean; onPlay: (name: string) => void }) {
  const max = Math.max(1, ...a.options.map((o) => o.value));
  const usableNow = nextGw >= a.chip.start_event && nextGw <= a.chip.stop_event;
  return (
    <div className="card p-4 space-y-2">
      <div className="flex items-center justify-between">
        <div>
          <div className="font-bold">{CHIP_NAMES[a.chip.name]} <span className="text-ink-soft font-normal text-sm">· {a.chip.stop_event <= 19 ? 'first half' : 'second half'}</span></div>
          <div className="text-xs text-ink-soft">Must be played by the GW{a.lastGw} deadline{a.deadline ? ` (${lagos(a.deadline)})` : ''}</div>
        </div>
        {usableNow && <button className="btn btn-ghost !py-1 text-sm" disabled={busy} onClick={() => onPlay(a.chip.name)}>Mark as played GW{nextGw}</button>}
      </div>
      {a.needsProjections ? (
        <p className="text-sm text-ink-soft">The Wildcard's value needs the full multi-week projections and optimiser (Phases 3–4).</p>
      ) : (
        <>
          {a.best && <p className="text-sm"><b className="text-good">Best: GW{a.best.gw}</b>: {a.best.note}.{a.runnerUp && <> Runner-up: GW{a.runnerUp.gw} ({a.runnerUp.value.toFixed(1)} pts).</>}</p>}
          <div className="space-y-1">
            {a.options.map((o) => (
              <div key={o.gw} className="flex items-center gap-2 text-xs">
                <span className="w-10 tabular">GW{o.gw}</span>
                <div className="flex-1 h-3 rounded bg-surface-2 overflow-hidden">
                  <div className={`h-full ${o.gw === a.best?.gw ? 'bg-pl-green' : 'bg-pl-cyan/60'}`} style={{ width: `${Math.max(2, (o.value / max) * 100)}%` }} />
                </div>
                <span className="w-10 text-right tabular">{o.value.toFixed(1)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
