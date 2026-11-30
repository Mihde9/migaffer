import { useEffect, useMemo, useState } from 'react';
import { PERF_WINDOW, perfFor, perfSentence, type Perf } from '@/lib/perf';
import { Link } from 'react-router-dom';
import { applyTransfer, pendingHits, setCaptain, swapSlots, validateSquad, type Move, type Squad } from '@shared/squad.ts';
import { PerfIcon, Pitch, SellBadge, SquadList } from '@/components/Pitch';
import { SwapPanel } from '@/components/SwapPanel';
import { PriceAlertBanner } from './Chips';
import { LiveCard, RatingCard } from '@/components/TeamCards';
import { planSells } from '@/lib/swap';
import { PlayerCard } from '@/components/PlayerCard';
import { Sheet } from '@/components/Sheet';
import { TransferPicker } from '@/components/TransferPicker';
import { priceOutlook } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { ago, lagos, money } from '@/lib/time';
import type { Player, SquadRow } from '@/lib/types';

type Mode = { kind: 'real' } | { kind: 'whatif'; id: string };

export function describeMove(kind: string, payload: Record<string, unknown>, players: Map<number, Player>): string {
  const n = (id: unknown) => players.get(Number(id))?.web_name ?? `#${id}`;
  if (kind === 'transfer') return `${n(payload.out)} → ${n(payload.in)}`;
  if (kind === 'captain') return `Captain ${n(payload.captain)}, vice ${n(payload.vice)}`;
  if (kind === 'chip') return `Chip: ${String(payload.name)}`;
  if (kind === 'bench') return `Swapped ${n(payload.a)} and ${n(payload.b)}`;
  return kind;
}

export default function MyTeam() {
  const st = useStore();
  const [mode, setMode] = useState<Mode>({ kind: 'real' });
  const [view, setView] = useState<'pitch' | 'list'>('pitch');
  const [open, setOpen] = useState<number | null>(null);
  const [swapFrom, setSwapFrom] = useState<number | null>(null);
  const [transferOut, setTransferOut] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const squad: SquadRow | null = mode.kind === 'real' ? st.working : st.whatifs.find((w) => w.id === mode.id) ?? null;
  const errors = useMemo(() => (squad ? validateSquad({ ...squad, warnings: [] }, st.elements) : []), [squad, st.elements]);

  // Over/underperformance: last 6 finished Gameweeks of goals + assists vs xG + xA for these 15 players.
  const [perf, setPerf] = useState<Map<number, Perf>>(new Map());
  const lastGw = [...st.events].reverse().find((e) => e.finished)?.id ?? 0;
  const idsKey = squad ? squad.picks.map((p) => p.element).sort((a, b) => a - b).join(',') : '';
  useEffect(() => {
    if (!idsKey || !lastGw) return;
    let on = true;
    const ids = idsKey.split(',').map(Number);
    st.recentHistory(ids, lastGw - PERF_WINDOW + 1).then((rows) => {
      if (!on) return;
      setPerf(new Map(ids.map((id) => [id, perfFor(rows.get(id) ?? [], st.players.get(id)?.pos ?? 'MID', lastGw)])));
    });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, lastGw]);

  if (!st.official || !squad) {
    return (
      <div className="card p-4 space-y-2.5">
        <h2 className="text-xl font-bold">Import your team</h2>
        <p className="text-ink-soft">Add your FPL Team ID in Settings, then tap “Sync from FPL”. MiGaffer only reads public data, so no FPL password is needed.</p>
        <Link to="/settings" className="btn">Go to Settings</Link>
      </div>
    );
  }

  const run = async (fn: () => Promise<void> | void, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };

  /** Real squad: record a move ("Mark as made"). What-if: change the sandbox only. */
  const doMove = (m: Move, ok: string) => run(async () => {
    if (mode.kind === 'real') return st.addMove(m);
    const base: Squad = { ...squad, warnings: [] };
    let next: Squad = base;
    if (m.kind === 'transfer') next = applyTransfer(base, m.payload.out, m.payload.in, st.elements);
    if (m.kind === 'captain') next = setCaptain(base, m.payload.captain, m.payload.vice);
    if (m.kind === 'bench') next = swapSlots(base, m.payload.a, m.payload.b);
    await st.saveWhatif({ ...squad, ...next });
  }, ok);

  const tap = (id: number) => {
    if (swapFrom !== null) {
      if (swapFrom !== id) {
        const trial = swapSlots({ ...squad, warnings: [] }, swapFrom, id);
        const bad = validateSquad(trial, st.elements).filter((e) => e.startsWith('Starting 11'));
        if (bad.length) setMsg({ ok: false, text: bad[0] });
        else void doMove({ kind: 'bench', payload: { a: swapFrom, b: id } }, 'Swapped.');
      }
      setSwapFrom(null);
      return;
    }
    setOpen(id);
  };

  const p = open !== null ? st.players.get(open) : undefined;
  const pick = open !== null ? squad.picks.find((x) => x.element === open) : undefined;
  const captain = squad.picks.find((x) => x.is_captain)?.element;
  const vice = squad.picks.find((x) => x.is_vice_captain)?.element;
  const hits = pendingHits({ ...squad, warnings: [] });
  const value = squad.picks.reduce((s, x) => s + x.selling_price, 0) + squad.bank;
  const activeMoves = st.moves.filter((m) => !m.reverted);
  const sells = planSells(st, squad, mode.kind === 'real');

  return (
    <div className="space-y-2.5">
      {mode.kind === 'real' && <PriceAlertBanner />}
      {mode.kind === 'real' && <LiveCard />}
      {/* Squad selector */}
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        <button className={`btn shrink-0 ${mode.kind === 'real' ? '' : 'btn-ghost'}`} onClick={() => setMode({ kind: 'real' })}>My team</button>
        {st.whatifs.map((w) => (
          <button key={w.id} className={`btn shrink-0 ${mode.kind === 'whatif' && mode.id === w.id ? '' : 'btn-ghost'}`} onClick={() => setMode({ kind: 'whatif', id: w.id })}>{w.name}</button>
        ))}
        <button className="btn btn-ghost shrink-0" disabled={busy}
          onClick={() => run(async () => { const w = await st.newWhatif(`What-if ${st.whatifs.length + 1}`); setMode({ kind: 'whatif', id: w.id }); }, 'What-if created from your team. Changes here never touch the real one.')}>
          + What-if
        </button>
      </div>

      {/* Money and transfers */}
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {[
          ['Bank', money(squad.bank)],
          ['Value', money(value)],
          ['Free transfers', squad.free_transfers < 0 ? '0' : String(squad.free_transfers)],
          ['Hits', hits ? `−${hits}` : '0'],
        ].map(([k, v]) => (
          <div key={k} className="card py-1.5"><div className="label">{k}</div><div className={`font-black text-xl leading-none mt-0.5 ${k === 'Hits' && hits ? 'text-bad' : ''}`}>{v}</div></div>
        ))}
      </div>

      {/* List / Pitch toggle */}
      <div className="grid grid-cols-2 p-1 rounded-2xl bg-surface-2 text-sm font-semibold">
        {(['list', 'pitch'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`flex items-center justify-center gap-1.5 py-2 rounded-xl transition ${view === v ? 'bg-surface shadow text-ink' : 'text-ink-soft'}`}>
            {v === 'list'
              ? <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
              : <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16M3 9h3v6H3M21 9h-3v6h3" /></svg>}
            {v === 'list' ? 'List' : 'Pitch'}
          </button>
        ))}
      </div>

      {mode.kind === 'whatif' && (
        <div className="card p-3 text-sm flex items-center justify-between gap-2">
          <span>What-if mode. Nothing here changes your real team.</span>
          <button className="btn btn-ghost !py-1" onClick={() => run(async () => { await st.deleteWhatif(mode.id); setMode({ kind: 'real' }); }, 'What-if deleted.')}>Delete</button>
        </div>
      )}
      {swapFrom !== null && <div className="card p-3 text-sm">Tap the player to swap with <b>{st.players.get(swapFrom)?.web_name}</b>. <button className="underline" onClick={() => setSwapFrom(null)}>Cancel</button></div>}
      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}
      {errors.length > 0 && <div className="card p-3 text-sm text-warn">{errors.join(' ')}</div>}

      {view === 'pitch'
        ? <Pitch picks={squad.picks} players={st.players} teams={st.teams} fixtures={st.fixtures} gw={squad.gw} onTap={tap} selected={swapFrom} sells={sells} perf={perf} />
        : <SquadList picks={squad.picks} players={st.players} teams={st.teams} fixtures={st.fixtures} gw={squad.gw} onTap={tap} sells={sells} perf={perf} />}
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-ink-soft -mt-1">
        {sells.size > 0 && <span className="inline-flex items-center gap-1"><SellBadge /> MiGaffer suggests selling</span>}
        <span className="inline-flex items-center gap-1"><PerfIcon level="over" size={14} /> overperforming</span>
        <span className="inline-flex items-center gap-1"><PerfIcon level="under" size={14} /> underperforming</span>
        <span>(goals + assists vs xG + xA, last {PERF_WINDOW} GWs)</span>
      </div>

      {mode.kind === 'real' && <RatingCard />}
      {mode.kind === 'real' && (
        <div className="card p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-bold">Marked as made for GW{squad.gw}</h3>
            <span className="text-xs text-ink-soft">Synced {ago(st.meta.last_team_sync?.at)}</span>
          </div>
          {activeMoves.length === 0 && <p className="text-sm text-ink-soft">Nothing yet. Changes you make here are recorded as made in the FPL app.</p>}
          {activeMoves.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{describeMove(m.kind, m.payload, st.players)} <span className="text-ink-soft">· {lagos(m.created_at)}</span></span>
              <button className="text-bad text-xs underline" disabled={busy} onClick={() => run(() => st.revertMove(m.id), 'Undone.')}>Undo</button>
            </div>
          ))}
          {(st.meta.last_team_sync?.warnings ?? []).map((w) => <p key={w} className="text-xs text-warn">{w}</p>)}
        </div>
      )}

      {/* Player card */}
      <Sheet open={!!p && !!pick} onClose={() => setOpen(null)} bare>
        {p && pick && (
          <PlayerCard p={p} gw={squad.gw} onClose={() => setOpen(null)}
            advice={<>
              {perf.get(p.id) && perf.get(p.id)!.level !== 'na' && (
                <div className={`rounded-xl px-3 py-2 text-[12.5px] flex items-start gap-2 ${perf.get(p.id)!.level === 'over' ? 'bg-amber-400/15' : perf.get(p.id)!.level === 'under' ? 'bg-pl-cyan/15' : 'bg-surface-2'}`}>
                  <PerfIcon level={perf.get(p.id)!.level} className="mt-0.5 shrink-0" />
                  <span>{perfSentence(p.web_name, perf.get(p.id)!)}</span>
                </div>
              )}
              <SwapPanel p={p} squad={squad} real={mode.kind === 'real'} busy={busy}
                onSwap={(inId) => { const outId = p.id; setOpen(null); void doMove({ kind: 'transfer', payload: { out: outId, in: inId } }, `${st.players.get(outId)?.web_name} → ${st.players.get(inId)?.web_name}${mode.kind === 'real' ? ' marked as made.' : '.'}`); }} />
            </>}
            priceLine={
              <div className="grid grid-cols-3 gap-1.5 text-center text-sm">
                <div className="card py-1.5"><div className="text-[11px] text-ink-soft">Paid</div><b className="tabular">{money(pick.purchase_price)}</b></div>
                <div className="card py-1.5"><div className="text-[11px] text-ink-soft">Now</div><b className="tabular">{money(p.now_cost)}</b></div>
                <div className="card py-1.5"><div className="text-[11px] text-ink-soft">Sells for</div><b className="tabular">{money(pick.selling_price)}</b></div>
                {priceOutlook(p) && <div className="col-span-3 text-xs text-ink-soft">{priceOutlook(p)} (FPL's predictor)</div>}
              </div>
            }
            actions={
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button className="btn" disabled={busy || pick.is_captain} onClick={() => { void doMove({ kind: 'captain', payload: { captain: p.id, vice: vice === p.id ? captain! : vice! } }, `${p.web_name} is captain.`); setOpen(null); }}>Make captain</button>
                  <button className="btn btn-ghost" disabled={busy || pick.is_vice_captain} onClick={() => { void doMove({ kind: 'captain', payload: { captain: captain === p.id ? vice! : captain!, vice: p.id } }, `${p.web_name} is vice-captain.`); setOpen(null); }}>Make vice</button>
                  <button className="btn btn-ghost" onClick={() => { setSwapFrom(p.id); setOpen(null); }}>Swap / bench</button>
                  <button className="btn btn-ghost" onClick={() => { setTransferOut(p.id); setOpen(null); }}>Transfer out</button>
                </div>
                {mode.kind === 'real' && <p className="text-xs text-ink-soft">These buttons record a change you've made (or are making) in the FPL app, so MiGaffer stays in step. MiGaffer never changes your FPL team.</p>}
              </div>
            } />
        )}
      </Sheet>

      {transferOut !== null && (
        <TransferPicker squad={squad} outId={transferOut} onClose={() => setTransferOut(null)} busy={busy}
          confirmLabel={mode.kind === 'real' ? 'Mark as made' : 'Apply to what-if'}
          onConfirm={(inId) => { const out = transferOut; setTransferOut(null); void doMove({ kind: 'transfer', payload: { out, in: inId } }, `${st.players.get(out)?.web_name} → ${st.players.get(inId)?.web_name}${mode.kind === 'real' ? ' marked as made.' : '.'}`); }} />
      )}
    </div>
  );
}
