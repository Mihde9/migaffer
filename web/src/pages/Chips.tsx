import { useMemo, useState } from 'react';
import type { ChipAdvice as SolverChip } from '@shared/chips.ts';
import { deadlineChecklist, type CheckItem } from '@shared/checklist.ts';
import { FixtureTicker } from '@/components/FixtureTicker';
import { chipPlan, fixturesByTeam, gwShapes, type ChipAdvice as RoughChip } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { ago, countdown, lagos } from '@/lib/time';

export const CHIP_NAMES: Record<string, string> = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
const VERDICT: Record<SolverChip['verdict'], { label: string; cls: string }> = {
  'play-now': { label: 'Play this week', cls: 'bg-pl-green text-pl-purple' },
  plan: { label: 'Planned', cls: 'bg-pl-cyan/20 text-pl-cyan' },
  'use-or-lose': { label: 'Use it or lose it', cls: 'bg-pl-pink/20 text-pl-pink' },
  hold: { label: 'Hold', cls: 'bg-surface-2 text-ink-soft' },
};

type Tab = 'chips' | 'fixtures' | 'checklist';

/** Planner: chip plan, 8-week fixture ticker, deadline checklist. */
export default function Planner() {
  const st = useStore();
  const [tab, setTab] = useState<Tab>('chips');
  const squad = st.working;
  if (!squad) return <div className="card p-4">Import your team first (Settings → Sync from FPL).</div>;
  return (
    <div className="space-y-2.5">
      <PriceAlertBanner />
      <div className="grid grid-cols-3 p-1 rounded-2xl bg-surface-2 text-sm font-semibold">
        {(['chips', 'fixtures', 'checklist'] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`py-2 rounded-xl ${tab === t ? 'bg-surface shadow text-ink' : 'text-ink-soft'}`}>
            {t === 'chips' ? 'Chips' : t === 'fixtures' ? 'Fixtures' : 'Checklist'}
          </button>
        ))}
      </div>
      {tab === 'chips' && <ChipsTab />}
      {tab === 'fixtures' && <FixtureTicker fromGw={squad.gw} myTeams={new Set(squad.picks.map((p) => st.players.get(p.element)?.team ?? 0))} />}
      {tab === 'checklist' && <ChecklistTab />}
    </div>
  );
}

/** Tonight's price alerts for moves you're planning (from the 22:47 Lagos job). */
export function PriceAlertBanner() {
  const st = useStore();
  const a = st.meta.price_alerts;
  if (!a || !a.items.length || Date.now() - new Date(a.at).getTime() > 20 * 3600 * 1000) return null;
  return (
    <div className="card p-3 border-pl-pink/60 space-y-1">
      <div className="flex justify-between items-baseline">
        <div className="font-bold text-sm">Price changes tonight</div>
        <div className="text-[10px] text-ink-soft">checked {ago(a.at)} · FPL's predictor</div>
      </div>
      {a.items.map((x) => (
        <p key={`${x.kind}${x.player}`} className="text-[12.5px]">
          <span className={`font-bold ${x.kind === 'fall' ? 'text-bad' : 'text-good'}`}>{x.kind === 'fall' ? '▼' : '▲'} </span>{x.text}
        </p>
      ))}
      <p className="text-[10px] text-ink-soft">Prices change at 00:00 UK time (01:00 Lagos in winter).</p>
    </div>
  );
}

function ChipsTab() {
  const st = useStore();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const squad = st.working!;
  const nextGw = squad.gw;
  const teamShort = useMemo(() => new Map([...st.teams.values()].map((t) => [t.id, t.short_name])), [st.teams]);
  const shapes = useMemo(() => gwShapes(st.fixtures, [...st.teams.keys()], Array.from({ length: 8 }, (_, i) => nextGw + i).filter((g) => g <= 38)), [st.fixtures, st.teams, nextGw]);
  const solver = st.meta.chips && st.meta.chips.gws[0] === nextGw ? st.meta.chips : undefined;
  // Rough estimate for Gameweeks beyond the solver's window (and as a fallback before the first run).
  const rough = useMemo(() => chipPlan({ ...squad, warnings: [] }, st.players, st.fixtures, st.events, teamShort), [squad, st.players, st.fixtures, st.events, teamShort]);
  const gw19 = st.events.find((e) => e.id === 19);
  const played = squad.pending.find((m) => m.kind === 'chip') as { name: string } | undefined;
  const changed = st.meta.gw_shapes_changed && Date.now() - new Date(st.meta.gw_shapes_changed.at).getTime() < 7 * 86400000;

  const playChip = async (name: string) => {
    setBusy(true); setMsg(null);
    try { await st.addMove({ kind: 'chip', payload: { name } }, 'chip-planner'); setMsg(`${CHIP_NAMES[name]} marked as played for GW${nextGw}.`); }
    catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-2.5">
      {/* First-half deadline */}
      {gw19 && nextGw <= 19 && squad.chips_left.some((c) => c.stop_event <= 19) && (
        <div className="card p-3">
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="label">Use it or lose it</div>
              <div className="font-black text-xl leading-tight">{squad.chips_left.filter((c) => c.stop_event <= 19).length} first-half chips expire at GW19</div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-black text-2xl leading-none text-pl-pink">{countdown(gw19.deadline_utc)}</div>
              <div className="text-[11px] text-ink-soft">{lagos(gw19.deadline_utc)}</div>
            </div>
          </div>
          {solver?.firstHalf && <p className="text-[12px] mt-1">{solver.firstHalf.message}</p>}
          {solver && solver.schedule.some((s) => s.half === 1) && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {solver.schedule.filter((s) => s.half === 1).map((s) => (
                <span key={`${s.name}${s.half}`} className="text-[11px] font-semibold rounded-full bg-surface-2 px-2 py-0.5">
                  {CHIP_NAMES[s.name]}{s.half === 2 ? ' (2nd)' : ''} → GW{s.gw} <span className="text-good">+{s.value.toFixed(1)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {changed && (
        <div className="card p-3 text-sm border-pl-cyan/60">
          <b>Fixtures changed</b> {ago(st.meta.gw_shapes_changed!.at)}: double or blank Gameweeks were added or moved. The chip plan below has been redone with the new fixtures.
        </div>
      )}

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

      <p className="text-[11px] text-ink-soft px-1">
        {solver
          ? `Chip values from the optimiser for GW${solver.gws[0]}–GW${solver.gws[solver.gws.length - 1]} (made ${ago(solver.made_at)}): Free Hit and Wildcard are real one-week and five-week rebuilds within your budget. One chip per Gameweek.`
          : 'Rough values until the next daily run computes chip values with the optimiser.'}
      </p>
      {msg && <div className="card p-3 text-sm">{msg}</div>}

      {solver
        ? solver.chips.map((c) => <SolverChipCard key={`${c.name}${c.half}`} c={c} nextGw={nextGw} busy={busy} played={played?.name} onPlay={playChip}
            rough={rough.find((r) => r.chip.name === c.name && r.chip.start_event === c.start)} />)
        : rough.map((a) => <RoughChipCard key={`${a.chip.name}-${a.chip.start_event}`} a={a} nextGw={nextGw} busy={busy} onPlay={playChip} />)}
      {squad.chips_left.length === 0 && <div className="card p-3">No chips left.</div>}
    </div>
  );
}

function Bars({ values, best }: { values: { gw: number; value: number }[]; best?: number }) {
  const max = Math.max(1, ...values.map((o) => o.value));
  return (
    <>
      <div className="flex items-end gap-1 h-16">
        {values.map((o) => (
          <div key={o.gw} className="flex-1 flex flex-col items-center justify-end h-full">
            <span className="text-[9px] tabular text-ink-soft">{o.value.toFixed(1)}</span>
            <div className={`w-full rounded-t ${o.gw === best ? 'bg-pl-green' : 'bg-pl-cyan/50'}`} style={{ height: `${Math.max(4, (o.value / max) * 70)}%` }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1 -mt-1">
        {values.map((o) => <span key={o.gw} className={`flex-1 text-center text-[9px] tabular ${o.gw === best ? 'text-good font-bold' : 'text-ink-soft'}`}>{o.gw}</span>)}
      </div>
    </>
  );
}

function SolverChipCard({ c, nextGw, busy, onPlay, played, rough }: {
  c: SolverChip; nextGw: number; busy: boolean; onPlay: (n: string) => void; played?: string; rough?: RoughChip;
}) {
  const st = useStore();
  const usableNow = nextGw >= c.start && nextGw <= c.stop;
  const v = VERDICT[c.verdict];
  const deadline = st.events.find((e) => e.id === c.stop)?.deadline_utc;
  const later = rough?.options.filter((o) => o.gw > (c.values[c.values.length - 1]?.gw ?? 0)).slice(0, 6) ?? [];
  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-black text-lg leading-tight">{CHIP_NAMES[c.name]} <span className="label align-middle">{c.half === 1 ? '1st half' : '2nd half'}</span></div>
          <div className="text-[11px] text-ink-soft">Play by GW{c.stop}{deadline ? ` · ${lagos(deadline)}` : ''}</div>
        </div>
        <span className={`text-[10px] font-bold rounded-full px-2 py-0.5 shrink-0 ${v.cls}`}>{v.label}</span>
      </div>
      {c.best && (
        <p className="text-xs">
          <b className="text-good">Best GW{c.best.gw}: +{c.best.value.toFixed(1)}</b> · {c.best.note}
          {c.runnerUp && <span className="text-ink-soft"> · runner-up GW{c.runnerUp.gw} (+{c.runnerUp.value.toFixed(1)})</span>}
        </p>
      )}
      <p className="text-[12px] text-ink-soft">{c.reason}</p>
      {c.values.length > 0 && <Bars values={c.values} best={c.best?.gw} />}
      {c.beyondWindow && later.length > 0 && (
        <p className="text-[10px] text-ink-soft">Later Gameweeks (rough estimate until they come into range): {later.map((o) => `GW${o.gw} ${o.value.toFixed(1)}`).join(' · ')}</p>
      )}
      {usableNow && (
        played === c.name
          ? <div className="text-center text-sm font-semibold text-good">✓ Marked as played this Gameweek</div>
          : <button className={`btn w-full ${c.verdict === 'play-now' ? '' : 'btn-ghost'}`} disabled={busy || !!played} onClick={() => onPlay(c.name)}>
              {played ? `${CHIP_NAMES[played] ?? played} already played this Gameweek` : `Mark ${CHIP_NAMES[c.name]} as played in GW${nextGw}`}
            </button>
      )}
    </div>
  );
}

function RoughChipCard({ a, nextGw, busy, onPlay }: { a: RoughChip; nextGw: number; busy: boolean; onPlay: (name: string) => void }) {
  const usableNow = nextGw >= a.chip.start_event && nextGw <= a.chip.stop_event;
  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="font-black text-lg leading-tight">{CHIP_NAMES[a.chip.name]} <span className="label align-middle">{a.chip.stop_event <= 19 ? '1st half' : '2nd half'}</span></div>
        {usableNow && <button className="btn btn-ghost !py-1 !px-2.5 text-xs shrink-0" disabled={busy} onClick={() => onPlay(a.chip.name)}>Mark played</button>}
      </div>
      {a.best && <p className="text-xs"><b className="text-good">Best GW{a.best.gw}</b> · {a.best.note}</p>}
      {a.options.length > 0 && <Bars values={a.options} best={a.best?.gw} />}
    </div>
  );
}

function ChecklistTab() {
  const st = useStore();
  const squad = st.working!;
  const gw = squad.gw;
  const deadline = st.events.find((e) => e.id === gw)?.deadline_utc;
  const items: CheckItem[] = useMemo(() => {
    const tf = new Map<number, number>([...fixturesByTeam(st.fixtures, gw)].map(([t, f]) => [t, f.length]));
    const chipNow = st.meta.chips?.gws[0] === gw ? st.meta.chips.chips.find((c) => c.verdict === 'play-now') : undefined;
    const played = squad.pending.find((m) => m.kind === 'chip') as { name: string } | undefined;
    return deadlineChecklist({
      gw, picks: squad.picks, players: st.players as never, teamFixtures: tf,
      xp: (id) => st.proj.get(id)?.get(gw)?.xpts, pPlay: (id) => st.proj.get(id)?.get(gw)?.p_play,
      freeTransfers: squad.free_transfers, pendingTransfers: squad.pending.filter((m) => m.kind === 'transfer').length,
      chipThisWeek: chipNow ? { name: CHIP_NAMES[chipNow.name], reason: chipNow.reason } : null,
      chipPlayed: played ? CHIP_NAMES[played.name] ?? played.name : null,
    });
  }, [st.fixtures, st.players, st.proj, st.meta.chips, squad, gw]);
  const icon = { ok: '✓', warn: '!', bad: '✕' } as const;
  const tone = { ok: 'bg-good/20 text-good', warn: 'bg-warn/20 text-warn', bad: 'bg-bad/20 text-bad' } as const;
  const issues = items.filter((i) => i.level !== 'ok').length;
  return (
    <div className="space-y-2">
      <div className="card p-3 flex items-center justify-between">
        <div>
          <div className="label">GW{gw} deadline</div>
          <div className="font-black text-xl leading-tight">{issues ? `${issues} thing${issues > 1 ? 's' : ''} to check` : 'All set'}</div>
        </div>
        {deadline && <div className="text-right"><div className="font-black text-2xl leading-none text-pl-pink">{countdown(deadline)}</div><div className="text-[11px] text-ink-soft">{lagos(deadline)}</div></div>}
      </div>
      {items.map((i) => (
        <div key={i.id} className="card p-3 flex gap-2.5 items-start">
          <span className={`w-6 h-6 rounded-full grid place-items-center text-xs font-black shrink-0 ${tone[i.level]}`}>{icon[i.level]}</span>
          <div className="min-w-0">
            <div className="font-semibold text-sm">{i.title}</div>
            <div className="text-[12px] text-ink-soft">{i.detail}</div>
          </div>
        </div>
      ))}
      <Freshness />
      <p className="text-[11px] text-ink-soft px-1">Checks your squad as MiGaffer has it (including moves you've marked as made). Sent to your phone 24 hours and 2 hours before each deadline.</p>
    </div>
  );
}

/** How old each piece of data is, and whether team news arrived after the last projections. */
function Freshness() {
  const st = useStore();
  const projAt = st.meta.last_projection?.at, syncAt = st.meta.last_sync?.at, planAt = st.meta.plan?.made_at;
  const pre = st.meta.predeadline;
  const ids = new Set(st.working?.picks.map((p) => p.element));
  const newer = projAt ? [...st.players.values()].filter((p) => ids.has(p.id) && p.news_added && p.news_added > projAt) : [];
  const ageH = (t?: string) => (t ? (Date.now() - new Date(t).getTime()) / 3.6e6 : Infinity);
  const row = (label: string, t?: string, warnAfterH = 26) => (
    <div className="flex justify-between gap-2">
      <span className="text-ink-soft">{label}</span>
      <span className={`tabular ${ageH(t) > warnAfterH ? 'text-warn font-semibold' : ''}`}>{t ? `${ago(t)} · ${lagos(t)}` : 'never'}</span>
    </div>
  );
  return (
    <div className="card p-3 space-y-1 text-[12px]">
      <div className="font-bold text-sm">How fresh is this?</div>
      {row('FPL injury flags & prices', syncAt, 16)}
      {row('Projections (10,000 sims)', projAt)}
      {row('Transfer plan', planAt)}
      {pre?.last && row(`Last pre-deadline run (${pre.last.slot === 'presser' ? 'after press conferences' : pre.last.slot === 'd90' ? '90 min before' : '30 min before'})`, pre.last.at, 1e9)}
      {newer.length > 0 && (
        <p className="text-warn pt-1">News for {newer.map((p) => p.web_name).join(', ')} arrived after the last projections: record a verdict (Transfers → Check with Claude) or wait for the next run.</p>
      )}
      <p className="text-ink-soft pt-1">Extra runs happen automatically at 15:00 UK the day before deadline day (after press conferences) and about 90 and 30 minutes before each deadline.</p>
    </div>
  );
}
