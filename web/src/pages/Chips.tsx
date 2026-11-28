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
  // Real projections where the model has them (next 6 Gameweeks); the provisional estimate beyond that.
  const projected = useMemo(() => (st.proj.size ? (id: number, gw: number) => {
    const byGw = st.proj.get(id);
    if (!byGw) return gw - (squad?.gw ?? 0) < 6 ? 0 : undefined; // no row inside the window = not expected to play
    return byGw.get(gw)?.xpts ?? (gw - (squad?.gw ?? 0) < 6 ? 0 : undefined);
  } : undefined), [st.proj, squad?.gw]);
  const advice = useMemo(() => (squad ? chipPlan({ ...squad, warnings: [] }, st.players, st.fixtures, st.events, teamShort, projected) : []), [squad, st.players, st.fixtures, st.events, teamShort, projected]);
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

  if (!squad) return <div className="card p-4">Import your team first (Settings → Sync from FPL).</div>;

  return (
    <div className="space-y-2.5">
      {firstHalf.length > 0 && gw19 && nextGw <= 19 && (
        <div className={`card p-3 ${daysLeft < 14 ? 'border-bad' : 'border-warn'}`}>
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="label">Use it or lose it</div>
              <div className="font-black text-xl leading-tight">{firstHalf.length} first-half chip{firstHalf.length > 1 ? 's' : ''} expire at GW19</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-black text-2xl leading-none text-pl-pink">{countdown(gw19.deadline_utc)}</div>
              <div className="text-[11px] text-ink-soft">{lagos(gw19.deadline_utc)}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {firstHalf.map((a) => (
              <span key={a.chip.name} className="text-[11px] font-semibold rounded-full bg-surface-2 px-2 py-0.5">
                {CHIP_NAMES[a.chip.name]} → {a.best ? `GW${a.best.gw}` : 'after projections'}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Next 8 Gameweeks as a strip of tiles */}
      <div className="grid grid-cols-8 gap-1">
        {shapes.map((s) => {
          const dbl = s.double.length > 0, blk = s.blank.length > 0 && s.nFixtures > 0;
          return (
            <div key={s.gw} title={[dbl && `Double: ${s.double.map((t) => teamShort.get(t)).join(', ')}`, blk && `Blank: ${s.blank.map((t) => teamShort.get(t)).join(', ')}`].filter(Boolean).join(' · ')}
              className={`rounded-lg py-1.5 text-center border ${dbl ? 'border-good bg-good/10' : blk ? 'border-bad bg-bad/10' : 'border-line bg-surface'}`}>
              <div className="font-black text-sm leading-none">{s.gw}</div>
              <div className={`text-[9px] mt-0.5 ${dbl ? 'text-good font-bold' : blk ? 'text-bad font-bold' : 'text-ink-soft'}`}>{dbl ? 'DGW' : blk ? 'BGW' : s.nFixtures ? `${s.nFixtures}g` : '—'}</div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-ink-soft px-1">{st.proj.size
        ? `Values use MiGaffer's projections for GW${nextGw}–GW${nextGw + 5} (10,000 simulations per match) and a simpler estimate beyond that. The optimiser in Phase 4 sharpens Free Hit and Wildcard.`
        : 'Provisional values (season points per match × opponent strength × matches × availability) until the first projections arrive.'}</p>
      {msg && <div className="card p-3 text-sm">{msg}</div>}

      {advice.map((a) => <ChipCard key={`${a.chip.name}-${a.chip.start_event}`} a={a} nextGw={nextGw} busy={busy} onPlay={playChip} />)}
      {advice.length === 0 && <div className="card p-3">No chips left.</div>}
    </div>
  );
}

function ChipCard({ a, nextGw, busy, onPlay }: { a: ChipAdvice; nextGw: number; busy: boolean; onPlay: (name: string) => void }) {
  const max = Math.max(1, ...a.options.map((o) => o.value));
  const usableNow = nextGw >= a.chip.start_event && nextGw <= a.chip.stop_event;
  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-black text-lg leading-tight">{CHIP_NAMES[a.chip.name]} <span className="label align-middle">{a.chip.stop_event <= 19 ? '1st half' : '2nd half'}</span></div>
          <div className="text-[11px] text-ink-soft">Play by GW{a.lastGw}{a.deadline ? ` · ${lagos(a.deadline)}` : ''}</div>
        </div>
        {usableNow && <button className="btn btn-ghost !py-1 !px-2.5 text-xs shrink-0" disabled={busy} onClick={() => onPlay(a.chip.name)}>Mark played</button>}
      </div>
      {a.needsProjections ? (
        <p className="text-xs text-ink-soft">Needs multi-week projections and the optimiser (Phases 3–4).</p>
      ) : (
        <>
          {a.best && <p className="text-xs"><b className="text-good">Best GW{a.best.gw}</b> · {a.best.note}{a.runnerUp && <span className="text-ink-soft"> · runner-up GW{a.runnerUp.gw} ({a.runnerUp.value.toFixed(1)})</span>}</p>}
          {/* Column chart: one bar per Gameweek */}
          <div className="flex items-end gap-1 h-16">
            {a.options.map((o) => (
              <div key={o.gw} className="flex-1 flex flex-col items-center justify-end h-full">
                <span className="text-[9px] tabular text-ink-soft">{o.value.toFixed(1)}</span>
                <div className={`w-full rounded-t ${o.gw === a.best?.gw ? 'bg-pl-green' : 'bg-pl-cyan/50'}`} style={{ height: `${Math.max(4, (o.value / max) * 70)}%` }} />
              </div>
            ))}
          </div>
          <div className="flex gap-1 -mt-1">
            {a.options.map((o) => <span key={o.gw} className={`flex-1 text-center text-[9px] tabular ${o.gw === a.best?.gw ? 'text-good font-bold' : 'text-ink-soft'}`}>{o.gw}</span>)}
          </div>
        </>
      )}
    </div>
  );
}
