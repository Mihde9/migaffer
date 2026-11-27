import { useEffect, useState } from 'react';
import { useStore } from '@/lib/store';
import { callFn, supabase } from '@/lib/supabase';
import { ago } from '@/lib/time';

export type Theme = 'system' | 'light' | 'dark';
export function applyTheme(t: Theme) {
  const el = document.documentElement;
  if (t === 'system') el.removeAttribute('data-theme'); else el.setAttribute('data-theme', t);
  try { localStorage.setItem('theme', t); } catch { /* private mode */ }
}
export function savedTheme(): Theme {
  try { return (localStorage.getItem('theme') as Theme) || 'system'; } catch { return 'system'; }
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

      {msg && <div className={`card p-3 text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</div>}

      <button className="btn btn-ghost w-full" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  );
}
