import { useEffect, useState } from 'react';
import { useStore } from '@/lib/store';
import { NotificationsSection } from '@/components/NotificationsSection';
import { callFn, supabase } from '@/lib/supabase';
import { ago } from '@/lib/time';
import { disableLock, enableLock, lockEnabled, lockSupported } from '@/lib/faceLock';

export type Theme = 'system' | 'light' | 'dark';
export function applyTheme(t: Theme) {
  const el = document.documentElement;
  if (t === 'system') el.removeAttribute('data-theme'); else el.setAttribute('data-theme', t);
  try { localStorage.setItem('theme', t); } catch { /* private mode */ }
}
export function savedTheme(): Theme {
  try { return (localStorage.getItem('theme') as Theme) || 'system'; } catch { return 'system'; }
}

/** How good the projections are: last season's backtest, then every finished Gameweek this season. */
function Accuracy() {
  const st = useStore();
  const bt = st.meta.backtest;
  const byGw = new Map<number, Record<string, number>>();
  for (const r of st.accuracy) byGw.set(r.gw, { ...(byGw.get(r.gw) ?? {}), [r.model]: r.mae, [`${r.model}_top`]: r.top_hits });
  const gws = [...byGw.keys()].sort((a, b) => b - a);
  return (
    <section className="card p-3 space-y-2">
      <h3 className="font-bold">Projection accuracy</h3>
      {bt && (
        <div className="text-sm">
          <div className="label mb-1">Backtest {bt.season}, GW{bt.gws[0]}–{bt.gws[1]} (average error per player, lower is better)</div>
          <div className="grid grid-cols-3 gap-1.5 text-center">
            {([['MiGaffer', 'mg1'], ['Recent form', 'form'], ['Season average', 'season_ppm']] as const).map(([k, m]) => bt.summary[m] && (
              <div key={m} className={`rounded-lg py-1.5 ${m === 'mg1' ? 'bg-pl-green/15' : 'bg-surface-2'}`}>
                <div className="font-black text-xl leading-none">{bt.summary[m].mae.toFixed(2)}</div>
                <div className="text-[10px] text-ink-soft">{k} · top-20 {Math.round(bt.summary[m].top20_return * 100)}% returned</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-ink-soft mt-1">MiGaffer beat recent form in {bt.mg1_beats_by_mae.form} of {bt.gws[1] - bt.gws[0] + 1} Gameweeks.</p>
        </div>
      )}
      <div className="label">This season, after each Gameweek (vs FPL's own expected points)</div>
      {gws.length === 0
        ? <p className="text-xs text-ink-soft">Fills in once a Gameweek that MiGaffer projected before its deadline has finished.</p>
        : (
          <table className="w-full text-sm">
            <thead className="text-[10px] uppercase text-ink-soft"><tr><th className="text-left">GW</th><th className="text-right">MiGaffer error</th><th className="text-right">FPL error</th><th className="text-right">Top-20 returned</th></tr></thead>
            <tbody>
              {gws.map((g) => {
                const r = byGw.get(g)!;
                const better = r.fpl_ep !== undefined && r.mg1 < r.fpl_ep;
                return (
                  <tr key={g} className="border-t border-line">
                    <td>GW{g}</td>
                    <td className={`text-right tabular font-semibold ${better ? 'text-good' : ''}`}>{r.mg1?.toFixed(2) ?? '—'}</td>
                    <td className="text-right tabular">{r.fpl_ep?.toFixed(2) ?? '—'}</td>
                    <td className="text-right tabular">{r.mg1_top !== undefined ? `${Math.round(r.mg1_top * 100)}%` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
    </section>
  );
}

export default function Settings() {
  const st = useStore();
  const [teamId, setTeamId] = useState('');
  const [leagues, setLeagues] = useState('');
  const [horizon, setHorizon] = useState(5);
  const [margin, setMargin] = useState(2);
  const [theme, setTheme] = useState<Theme>(savedTheme());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!st.settings) return;
    setTeamId(st.settings.team_id ? String(st.settings.team_id) : '');
    setLeagues(st.settings.league_ids.join(', '));
    setHorizon(st.settings.plan_horizon);
    setMargin(Number(st.settings.hit_margin));
  }, [st.settings]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };

  const saveTeam = () => run(async () => {
    const id = Number(teamId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Team ID is the number in your FPL points page address, e.g. /entry/1234567/.');
    await st.saveSettings({ team_id: id });
    // Name check is best effort: FPL sometimes refuses requests from Supabase's cloud.
    try {
      const info = await callFn<{ name: string; manager: string }>('entry', { team_id: id });
      return `Found “${info.name}” (${info.manager}). Saved. Now tap Sync from FPL.`;
    } catch {
      return 'Saved. Now tap Sync from FPL (your team name appears after the sync).';
    }
  });

  return (
    <div className="space-y-2.5">
      <section className="card p-3 space-y-2">
        <h3 className="font-bold">My FPL team</h3>
        <label className="text-sm text-ink-soft" htmlFor="tid">FPL Team ID (from the address of your Points page: /entry/<b>1234567</b>/event/…)</label>
        <div className="flex gap-2">
          <input id="tid" className="input" inputMode="numeric" value={teamId} onChange={(e) => setTeamId(e.target.value.trim())} placeholder="e.g. 1234567" />
          <button className="btn shrink-0" disabled={busy} onClick={saveTeam}>Save</button>
        </div>
        <button className="btn w-full" disabled={busy || !st.settings?.team_id} onClick={() => run(async () => {
          const r = await st.syncTeam();
          return `Synced “${r.team}” for GW${r.gw}.${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}`;
        })}>Sync from FPL</button>
        <p className="text-xs text-ink-soft">{st.meta.last_team_sync?.team ? `“${st.meta.last_team_sync.team}” · ` : ''}Last team sync: {ago(st.meta.last_team_sync?.at)} · FPL data: {ago(st.meta.last_sync?.at)}. Syncing runs on GitHub and takes about 30 seconds.</p>
      </section>

      <section className="card p-3 space-y-2">
        <h3 className="font-bold">Planning</h3>
        <label className="text-sm block">Mini-league IDs (comma separated, used in Phase 6)
          <input className="input mt-1" value={leagues} onChange={(e) => setLeagues(e.target.value)} placeholder="e.g. 123456, 789012" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-sm">Plan ahead (Gameweeks)
            <input className="input mt-1" type="number" min={1} max={8} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} />
          </label>
          <label className="text-sm">Hit margin (points over 4)
            <input className="input mt-1" type="number" step={0.5} min={0} max={10} value={margin} onChange={(e) => setMargin(Number(e.target.value))} />
          </label>
        </div>
        <button className="btn" disabled={busy} onClick={() => run(async () => {
          const ids = leagues.split(/[\s,]+/).filter(Boolean).map(Number);
          if (ids.some((x) => !Number.isInteger(x) || x <= 0)) throw new Error('League IDs must be numbers.');
          await st.saveSettings({ league_ids: ids, plan_horizon: horizon, hit_margin: margin });
          return 'Saved.';
        })}>Save planning settings</button>
      </section>

      <section className="card p-3 space-y-2">
        <h3 className="font-bold">Appearance</h3>
        <div className="grid grid-cols-3 gap-2">
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <button key={t} className={`btn ${theme === t ? '' : 'btn-ghost'}`} onClick={() => { setTheme(t); applyTheme(t); }}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
      </section>

      <FaceLockSection />

      <NotificationsSection />

      <Accuracy />

      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}

      <button className="btn btn-ghost w-full" onClick={() => supabase.auth.signOut()}>Sign out</button>
      <footer className="text-center pt-2 pb-1 space-y-0.5">
        <p className="text-xs font-semibold">MiGaffer v{__VERSION__}</p>
        <p className="text-[11px] text-ink-soft">build {__BUILD__}</p>
        <p className="text-[11px] text-ink-soft">Built by <span className="font-bold text-pl-pink">Buzify</span></p>
      </footer>
    </div>
  );
}

/** Face ID lock on this phone: on/off. */
function FaceLockSection() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [on, setOn] = useState(lockEnabled());
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { lockSupported().then(setSupported); }, []);
  return (
    <section className="card p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-bold">Face ID lock</h3>
          <p className="text-[12px] text-ink-soft">
            {supported === false ? 'This browser or device has no Face ID, fingerprint or screen lock that websites can use.'
              : on ? 'On for this device: asks for Face ID whenever you open MiGaffer or come back after 30 seconds.'
              : 'Ask for Face ID whenever you open MiGaffer or come back to it.'}
          </p>
        </div>
        {supported && (
          <button className={`btn shrink-0 ${on ? 'btn-ghost' : ''}`} onClick={async () => {
            setErr(null);
            if (on) { disableLock(); setOn(false); return; }
            try { await enableLock(); setOn(true); } catch { setErr('Face ID wasn\'t set up. Try again.'); }
          }}>{on ? 'Turn off' : 'Turn on'}</button>
        )}
      </div>
      {err && <p className="text-sm text-bad">{err}</p>}
    </section>
  );
}
