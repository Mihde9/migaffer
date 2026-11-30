import { useState } from 'react';
import { Link } from 'react-router-dom';
import { pendingHits, type Pos } from '@shared/squad.ts';
import { Shirt } from '@/components/Shirt';
import { TransferPicker } from '@/components/TransferPicker';
import { AdviceView } from '@/components/AdviceView';
import { ReviewView } from '@/components/ReviewView';
import type { Advice } from '@shared/advice.ts';
import { chanceNext } from '@/lib/plan';
import { useStore } from '@/lib/store';
import { lagos, money } from '@/lib/time';
import { describeMove } from './MyTeam';

const ORDER: Pos[] = ['GKP', 'DEF', 'MID', 'FWD'];
const LABEL: Record<Pos, string> = { GKP: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', FWD: 'Forwards' };

export default function Transfers() {
  const st = useStore();
  const [out, setOut] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tab, setTab] = useState<'advice' | 'manual' | 'review'>('advice');
  const [squadSel, setSquadSel] = useState<'real' | string>('real');
  const [whatifPlans, setWhatifPlans] = useState<Record<string, Advice>>({});
  const sq = st.working;
  if (!sq) return <div className="card p-4">Import your team first. <Link className="underline" to="/settings">Settings</Link></div>;

  const hits = pendingHits({ ...sq, warnings: [] });
  const transfers = st.moves.filter((m) => !m.reverted && m.kind === 'transfer');
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };

  const whatif = squadSel !== 'real' ? st.whatifs.find((w) => w.id === squadSel) : undefined;
  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-1.5 text-center">
        {[['Free transfers', String(Math.max(0, sq.free_transfers))], ['Bank', money(sq.bank)], ['Hits', hits ? `−${hits}` : '0']].map(([k, v]) => (
          <div key={k} className="card py-1.5"><div className="label">{k}</div><div className={`font-black text-xl leading-none mt-0.5 ${k === 'Hits' && hits ? 'text-bad' : ''}`}>{v}</div></div>
        ))}
      </div>
      {st.nextEvent && <div className="text-[11px] text-ink-soft text-center -mt-1">Deadline {lagos(st.nextEvent.deadline_utc)} Lagos</div>}

      <div className="grid grid-cols-3 p-1 rounded-2xl bg-surface-2 text-sm font-semibold">
        {(['advice', 'manual', 'review'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`py-2 rounded-xl ${tab === t ? 'bg-surface shadow text-ink' : 'text-ink-soft'}`}>{t === 'advice' ? 'Advice' : t === 'manual' ? 'Transfer' : 'Review'}</button>
        ))}
      </div>
      {tab === 'review' && <ReviewView />}

      {tab === 'advice' && (
        <>
          {st.whatifs.length > 0 && (
            <div className="flex gap-2 overflow-x-auto -mx-1 px-1">
              <button className={`btn !py-1 shrink-0 ${squadSel === 'real' ? '' : 'btn-ghost'}`} onClick={() => setSquadSel('real')}>My team</button>
              {st.whatifs.map((w) => (
                <button key={w.id} className={`btn !py-1 shrink-0 ${squadSel === w.id ? '' : 'btn-ghost'}`} onClick={() => setSquadSel(w.id)}>{w.name}</button>
              ))}
            </div>
          )}
          {whatif
            ? <AdviceView key={whatif.id} squad={whatif} readOnly plan={whatifPlans[whatif.id]} onPlan={(a) => setWhatifPlans((p) => ({ ...p, [whatif.id]: a }))} />
            : <AdviceView squad={sq} />}
        </>
      )}

      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}

      {tab !== 'review' && transfers.length > 0 && (
        <div className="card p-3 space-y-1.5">
          <div className="font-bold text-sm">Made this Gameweek</div>
          {transfers.map((m) => (
            <div key={m.id} className="flex justify-between text-sm">
              <span>{describeMove(m.kind, m.payload, st.players)}</span>
              <button className="text-bad text-xs underline" disabled={busy} onClick={() => run(() => st.revertMove(m.id), 'Undone.')}>Undo</button>
            </div>
          ))}
        </div>
      )}

      {tab === 'manual' && <p className="text-sm text-ink-soft px-1">Pick a player to transfer out.</p>}

      {tab === 'manual' && ORDER.map((pos) => (
        <div key={pos}>
          <div className="text-[11px] uppercase tracking-wide text-ink-soft px-1 mb-1">{LABEL[pos]}</div>
          <div className="card divide-y divide-line">
            {sq.picks.filter((pk) => st.players.get(pk.element)?.pos === pos).sort((a, b) => a.position - b.position).map((pk) => {
              const p = st.players.get(pk.element)!;
              const t = st.teams.get(p.team);
              const c = chanceNext(p);
              return (
                <button key={pk.element} onClick={() => setOut(pk.element)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left">
                  <span className="w-5 h-5 rounded-full border-2 border-line shrink-0" />
                  <Shirt short={t?.short_name} gk={pos === 'GKP'} size={32} />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold truncate">{p.web_name}{c < 1 && <span className={`ml-1.5 text-[10px] font-bold ${c === 0 ? 'text-bad' : 'text-warn'}`}>{Math.round(c * 100)}%</span>}</div>
                    <div className="text-[11px] text-ink-soft">{t?.name} | {p.pos}{pk.position > 11 ? ' · bench' : ''}</div>
                  </div>
                  <div className="text-right tabular">
                    <div className="text-sm font-semibold">{money(pk.selling_price)}</div>
                    <div className="text-[11px] text-ink-soft">sell price</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {out !== null && (
        <TransferPicker squad={sq} outId={out} busy={busy} confirmLabel="Mark as made" onClose={() => setOut(null)}
          onConfirm={(inId) => { const o = out; setOut(null); void run(() => st.addMove({ kind: 'transfer', payload: { out: o, in: inId } }), `${st.players.get(o)?.web_name} → ${st.players.get(inId)?.web_name} marked as made.`); }} />
      )}
    </div>
  );
}
