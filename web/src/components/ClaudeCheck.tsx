import { useState } from 'react';
import type { Advice } from '@shared/advice.ts';
import type { Verdict } from '@shared/verdicts.ts';
import { copyText, preDeadlineMessage, SCOUT_INSTRUCTIONS } from '@/lib/claude';
import { useStore } from '@/lib/store';
import type { SquadRow } from '@/lib/types';
import { Shirt } from './Shirt';

/** Copy button with a short "Copied" confirmation. */
export function CopyButton({ text, label, className = 'btn btn-ghost' }: { text: () => string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className={className} onClick={async () => { await copyText(text()); setDone(true); setTimeout(() => setDone(false), 1800); }}>
      {done ? '✓ Copied' : label}
    </button>
  );
}

const V_STYLE: Record<Verdict, string> = { fit: 'bg-good text-white', doubt: 'bg-warn text-pl-purple', out: 'bg-bad text-white' };

/** Fit / Doubt / Out toggle for one player and Gameweek (tap again to clear). */
export function VerdictButtons({ playerId, gw, small = false }: { playerId: number; gw: number; small?: boolean }) {
  const st = useStore();
  const cur = st.verdicts.get(playerId);
  const v = cur && cur.gw === gw ? cur.verdict : null;
  const [busy, setBusy] = useState(false);
  const set = async (x: Verdict) => {
    setBusy(true);
    try { await st.setVerdict(playerId, gw, v === x ? null : x); } catch (e) { alert((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex gap-1 shrink-0">
      {(['fit', 'doubt', 'out'] as const).map((x) => (
        <button key={x} disabled={busy} onClick={() => set(x)}
          className={`rounded-full font-bold capitalize ${small ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2.5 py-1'} ${v === x ? V_STYLE[x] : 'bg-surface-2 text-ink-soft'}`}>
          {x}
        </button>
      ))}
    </div>
  );
}

/** Pre-deadline check with Claude, then record what it found. */
export function ClaudeCheck({ squad, plan, onReplan, busy }: { squad: SquadRow; plan?: Advice; onReplan: () => void; busy: boolean }) {
  const st = useStore();
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState(false);
  const gw = squad.gw;
  const ids = [...new Set([...squad.picks.map((p) => p.element), ...(plan?.gw === gw ? plan.moves.map((m) => m.in) : [])])];
  const order = new Map(squad.picks.map((p) => [p.element, p.position]));
  ids.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  const mine = [...st.verdicts.values()].filter((v) => v.gw === gw);
  const newer = plan && mine.some((v) => v.created_at > plan.made_at);
  const flagged = (id: number) => { const p = st.players.get(id); return !!p && (p.status !== 'a' || (p.chance_next ?? 100) < 100); };

  return (
    <div className="card p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-bold">Check with Claude</div>
          <p className="text-[12px] text-ink-soft">Copy, paste into your “MiGaffer scout” project in the Claude app; it checks press conferences and team news. Then record what it says below.</p>
        </div>
        <span className="text-[11px] text-ink-soft shrink-0">{mine.length ? `${mine.length} recorded` : ''}</span>
      </div>
      <div className="flex gap-2">
        <CopyButton className="btn flex-1" label="Copy pre-deadline check" text={() => preDeadlineMessage(st)} />
        <button className="btn btn-ghost" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Record verdicts'}</button>
      </div>
      {newer && (
        <div className="flex items-center justify-between gap-2 text-sm rounded-lg bg-warn/15 px-2.5 py-2">
          <span>Your verdicts changed the projections after this plan was made.</span>
          <button className="btn !py-1.5 shrink-0" disabled={busy} onClick={onReplan}>{busy ? 'Planning…' : 'Re-plan'}</button>
        </div>
      )}
      {open && (
        <div className="space-y-1.5 pt-1">
          {ids.map((id) => {
            const p = st.players.get(id);
            const x = st.proj.get(id)?.get(gw);
            return (
              <div key={id} className="flex items-center gap-2 border-t border-line pt-1.5 first:border-0">
                <Shirt short={st.teams.get(p?.team ?? 0)?.short_name} gk={p?.pos === 'GKP'} size={24} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold truncate">{p?.web_name ?? id}{!order.has(id) && <span className="text-[10px] text-good font-bold"> · IN</span>}</div>
                  <div className={`text-[11px] truncate ${flagged(id) ? 'text-warn' : 'text-ink-soft'}`}>
                    {x ? `${x.xpts.toFixed(1)} xP · plays ${Math.round(x.p_play * 100)}%` : 'no projection'}{flagged(id) && p?.news ? ` · ${p.news}` : ''}
                  </div>
                </div>
                <VerdictButtons playerId={id} gw={gw} small />
              </div>
            );
          })}
          <p className="text-[11px] text-ink-soft">Fit = 95% to play, Doubt = 50%, Out = 0, for GW{gw} only. Points, captain and suggestions update straight away; tap again to clear.</p>
        </div>
      )}
      <button className="text-[11px] text-ink-soft underline" onClick={() => setSetup(!setup)}>{setup ? 'Hide set-up' : 'First time? Set up the Claude project'}</button>
      {setup && (
        <div className="text-[12px] space-y-1.5 rounded-lg bg-surface-2 p-2.5">
          <p>In the Claude app: Projects → New project → name it <b>MiGaffer scout</b> → paste these as its instructions, and keep web search on. If your plan has no Projects, paste them at the top of a new chat instead. Nothing here uses the paid API.</p>
          <CopyButton className="btn btn-ghost w-full" label="Copy project instructions" text={() => SCOUT_INSTRUCTIONS} />
        </div>
      )}
    </div>
  );
}
