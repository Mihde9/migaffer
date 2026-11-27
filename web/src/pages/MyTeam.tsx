import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { applyTransfer, pendingHits, setCaptain, swapSlots, validateSquad, type Move, type Squad } from '@shared/squad.ts';
import { Pitch, opponents } from '@/components/Pitch';
import { Sheet } from '@/components/Sheet';
import { Shirt } from '@/components/Shirt';
import { chanceNext, priceOutlook } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { ago, lagos, money } from '@/lib/time';
import type { Player, SquadRow } from '@/lib/types';

type Mode = { kind: 'real' } | { kind: 'whatif'; id: string };

export default function MyTeam() {
  const st = useStore();
  const [mode, setMode] = useState<Mode>({ kind: 'real' });
  const [open, setOpen] = useState<number | null>(null);
  const [swapFrom, setSwapFrom] = useState<number | null>(null);
  const [transferOut, setTransferOut] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const squad: SquadRow | null = mode.kind === 'real' ? st.working : st.whatifs.find((w) => w.id === mode.id) ?? null;
  const errors = useMemo(() => (squad ? validateSquad({ ...squad, warnings: [] }, st.elements) : []), [squad, st.elements]);

  if (!st.official || !squad) {
    return (
      <div className="card p-5 space-y-3">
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

  return (
    <div className="space-y-3">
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
      <div className="grid grid-cols-4 gap-2 text-center">
        {[
          ['Bank', money(squad.bank)],
          ['Value', money(value)],
          ['Free transfers', squad.free_transfers < 0 ? '0' : String(squad.free_transfers)],
          ['Hits', hits ? `−${hits}` : '0'],
        ].map(([k, v]) => (
          <div key={k} className="card py-2"><div className="text-[11px] text-ink-soft">{k}</div><div className={`font-bold tabular ${k === 'Hits' && hits ? 'text-bad' : ''}`}>{v}</div></div>
        ))}
      </div>

      {mode.kind === 'whatif' && (
        <div className="card p-3 text-sm flex items-center justify-between gap-2">
          <span>What-if mode. Nothing here changes your real team.</span>
          <button className="btn btn-ghost !py-1" onClick={() => run(async () => { await st.deleteWhatif(mode.id); setMode({ kind: 'real' }); }, 'What-if deleted.')}>Delete</button>
        </div>
      )}
      {swapFrom !== null && <div className="card p-3 text-sm border-pl-cyan">Tap the player to swap with {st.players.get(swapFrom)?.web_name}. <button className="underline" onClick={() => setSwapFrom(null)}>Cancel</button></div>}
      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}
      {errors.length > 0 && <div className="card p-3 text-sm text-warn">{errors.join(' ')}</div>}

      <Pitch picks={squad.picks} players={st.players} teams={st.teams} fixtures={st.fixtures} gw={squad.gw} onTap={tap} selected={swapFrom} />

      {mode.kind === 'real' && (
        <div className="card p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-bold">Marked as made for GW{squad.gw}</h3>
            <span className="text-xs text-ink-soft">Official squad synced {ago(st.meta.last_team_sync?.at)}</span>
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

      {/* Player sheet */}
      <Sheet open={!!p && !!pick} onClose={() => setOpen(null)} title={p ? <PlayerTitle p={p} /> : ''}>
        {p && pick && (
          <div className="space-y-3">
            <PlayerFacts p={p} gw={squad.gw} />
            <div className="grid grid-cols-3 gap-2 text-center text-sm">
              <div className="card py-2"><div className="text-[11px] text-ink-soft">Paid</div><b className="tabular">{money(pick.purchase_price)}</b></div>
              <div className="card py-2"><div className="text-[11px] text-ink-soft">Now</div><b className="tabular">{money(p.now_cost)}</b></div>
              <div className="card py-2"><div className="text-[11px] text-ink-soft">Sells for</div><b className="tabular">{money(pick.selling_price)}</b></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn" disabled={busy || pick.is_captain} onClick={() => { void doMove({ kind: 'captain', payload: { captain: p.id, vice: vice === p.id ? captain! : vice! } }, `${p.web_name} is captain.`); setOpen(null); }}>Make captain</button>
              <button className="btn btn-ghost" disabled={busy || pick.is_vice_captain} onClick={() => { void doMove({ kind: 'captain', payload: { captain: captain === p.id ? vice! : captain!, vice: p.id } }, `${p.web_name} is vice-captain.`); setOpen(null); }}>Make vice</button>
              <button className="btn btn-ghost" onClick={() => { setSwapFrom(p.id); setOpen(null); }}>Swap / bench</button>
              <button className="btn btn-ghost" onClick={() => { setTransferOut(p.id); setOpen(null); }}>Transfer out</button>
            </div>
            {mode.kind === 'real' && <p className="text-xs text-ink-soft">These buttons record a change you've made (or are making) in the FPL app, so MiGaffer stays in step. MiGaffer never changes your FPL team.</p>}
          </div>
        )}
      </Sheet>

      <TransferPicker squad={squad} outId={transferOut} onClose={() => setTransferOut(null)} busy={busy}
        onPick={(inId) => { const out = transferOut!; setTransferOut(null); void doMove({ kind: 'transfer', payload: { out, in: inId } }, `${st.players.get(out)?.web_name} → ${st.players.get(inId)?.web_name}${mode.kind === 'real' ? ' marked as made.' : '.'}`); }} />
    </div>
  );
}

function describeMove(kind: string, payload: Record<string, unknown>, players: Map<number, Player>): string {
  const n = (id: unknown) => players.get(Number(id))?.web_name ?? `#${id}`;
  if (kind === 'transfer') return `${n(payload.out)} → ${n(payload.in)}`;
  if (kind === 'captain') return `Captain ${n(payload.captain)}, vice ${n(payload.vice)}`;
  if (kind === 'chip') return `Chip: ${String(payload.name)}`;
  if (kind === 'bench') return `Swapped ${n(payload.a)} and ${n(payload.b)}`;
  return kind;
}

function PlayerTitle({ p }: { p: Player }) {
  const st = useStore();
  const t = st.teams.get(p.team);
  return (
    <div className="flex items-center gap-3">
      <Shirt short={t?.short_name} gk={p.pos === 'GKP'} size={40} />
      <div>
        <div>{p.first_name} {p.second_name}</div>
        <div className="text-sm font-normal text-ink-soft">{t?.name} · {p.pos}</div>
      </div>
    </div>
  );
}

export function PlayerFacts({ p, gw }: { p: Player; gw: number }) {
  const st = useStore();
  const c = chanceNext(p);
  const setPieces = [p.pen_order ? `Penalties #${p.pen_order}` : '', p.corner_order ? `Corners #${p.corner_order}` : '', p.fk_order ? `Free kicks #${p.fk_order}` : ''].filter(Boolean);
  const outlook = priceOutlook(p);
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${c >= 1 ? 'bg-good/20 text-good' : c > 0.5 ? 'bg-warn/20 text-warn' : 'bg-bad/20 text-bad'}`}>
          {Math.round(c * 100)}% chance of playing
        </span>
        <span className="text-ink-soft">GW{gw}: {opponents(p, gw, st.fixtures, st.teams)}</span>
      </div>
      {p.news && <p className="text-warn">{p.news} {p.news_added && <span className="text-ink-soft">({lagos(p.news_added)})</span>}</p>}
      <div className="grid grid-cols-4 gap-2 text-center">
        {[['Points', p.total_points], ['Form', p.form ?? '—'], ['xG/90', p.xg90 ?? '—'], ['xA/90', p.xa90 ?? '—']].map(([k, v]) => (
          <div key={String(k)} className="bg-surface-2 rounded-lg py-1"><div className="text-[10px] text-ink-soft">{k}</div><b className="tabular">{v}</b></div>
        ))}
      </div>
      <p className="text-ink-soft">Owned by {p.selected_by ?? '—'}%{outlook ? ` · ${outlook} (FPL's predictor)` : ''}</p>
      {setPieces.length > 0 && <p>Set pieces: {setPieces.join(' · ')}</p>}
      <p className="text-xs text-ink-soft">Projected points and chance of a return arrive in Phase 3.</p>
    </div>
  );
}

function TransferPicker({ squad, outId, onClose, onPick, busy }: { squad: SquadRow; outId: number | null; onClose: () => void; onPick: (id: number) => void; busy: boolean }) {
  const st = useStore();
  const [q, setQ] = useState('');
  const out = outId !== null ? st.players.get(outId) : undefined;
  const outPick = squad.picks.find((x) => x.element === outId);
  const budget = squad.bank + (outPick?.selling_price ?? 0);
  const clubCount = new Map<number, number>();
  for (const pk of squad.picks) { if (pk.element === outId) continue; const t = st.players.get(pk.element)?.team; if (t) clubCount.set(t, (clubCount.get(t) ?? 0) + 1); }
  const owned = new Set(squad.picks.map((x) => x.element));
  const list = out ? [...st.players.values()]
    .filter((p) => p.pos === out.pos && !owned.has(p.id) && p.status !== 'u' && p.status !== 'n')
    .filter((p) => !q || p.web_name.toLowerCase().includes(q.toLowerCase()) || (st.teams.get(p.team)?.short_name ?? '').toLowerCase() === q.toLowerCase())
    .sort((a, b) => b.total_points - a.total_points)
    .slice(0, 60) : [];
  return (
    <Sheet open={!!out} onClose={onClose} title={out ? `Replace ${out.web_name}` : ''}>
      <p className="text-sm text-ink-soft mb-2">Budget {money(budget)} (bank + selling price). Max 3 per club.</p>
      <input className="input mb-2" placeholder="Search name or club (e.g. ARS)" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="divide-y divide-line">
        {list.map((p) => {
          const t = st.teams.get(p.team);
          const tooDear = p.now_cost > budget;
          const clubFull = (clubCount.get(p.team) ?? 0) >= 3;
          return (
            <button key={p.id} disabled={busy || tooDear || clubFull} onClick={() => onPick(p.id)}
              className="w-full flex items-center gap-3 py-2 text-left disabled:opacity-40">
              <Shirt short={t?.short_name} gk={p.pos === 'GKP'} size={32} />
              <div className="flex-1 min-w-0">
                <div className="font-semibold truncate">{p.web_name} <span className="text-ink-soft font-normal">{t?.short_name}</span></div>
                <div className="text-xs text-ink-soft">{p.total_points} pts · form {p.form ?? '—'} · {Math.round(chanceNext(p) * 100)}% to play{clubFull ? ' · club full' : ''}</div>
              </div>
              <div className="tabular font-semibold">{money(p.now_cost)}</div>
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}
