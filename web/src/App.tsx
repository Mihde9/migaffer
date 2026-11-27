import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { StoreProvider, useStore } from '@/lib/store';
import { ago, countdown, lagos } from '@/lib/time';
import Login from '@/pages/Login';
import MyTeam from '@/pages/MyTeam';
import Chips from '@/pages/Chips';
import Settings from '@/pages/Settings';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  const demo = import.meta.env.VITE_DEMO === '1';
  if (session === undefined && !demo) return null;
  if (!session && !demo) return <Login />;
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}

const TABS = [
  { to: '/team', label: 'My Team', icon: 'M4 20V9l8-5 8 5v11h-5v-6H9v6z' },
  { to: '/chips', label: 'Chips', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4l1.6 3.3 3.6.5-2.6 2.5.6 3.6L12 15.2 8.8 16.9l.6-3.6-2.6-2.5 3.6-.5z' },
  { to: '/settings', label: 'Settings', icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.9 5.3l1.6 1.3-2 3.4-2-.7a7.6 7.6 0 0 1-1.9 1.1l-.3 2.1h-4l-.3-2.1a7.6 7.6 0 0 1-1.9-1.1l-2 .7-2-3.4 1.6-1.3a7.8 7.8 0 0 1 0-2.6L1.5 9.4l2-3.4 2 .7a7.6 7.6 0 0 1 1.9-1.1L7.7 3.5h4l.3 2.1a7.6 7.6 0 0 1 1.9 1.1l2-.7 2 3.4-1.6 1.3a7.8 7.8 0 0 1 0 2.6z' },
];

function Shell() {
  const st = useStore();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  const next = st.nextEvent;
  return (
    <div className="min-h-dvh pb-24">
      <header className="sticky top-0 z-40 bg-pl-purple text-white pt-[env(safe-area-inset-top)]">
        <div className="max-w-2xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-8 h-8" />
          <div className="flex-1 min-w-0">
            <div className="font-black leading-tight">MiGaffer</div>
            <div className="text-[11px] text-white/70 truncate">Updated {ago(st.meta.last_sync?.at)}</div>
          </div>
          {next && (
            <div className="text-right">
              <div className="text-[11px] text-white/70">GW{next.id} deadline</div>
              <div className="text-sm font-bold tabular" title={lagos(next.deadline_utc)}>{lagos(next.deadline_utc, { weekday: 'short', day: undefined, month: undefined })} · <span className="text-pl-green">{countdown(next.deadline_utc)}</span></div>
            </div>
          )}
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-4 py-4">
        {st.error && <div className="card p-3 mb-3 text-bad text-sm">Couldn't load data: {st.error}</div>}
        {st.loading ? <div className="text-center text-ink-soft py-16">Loading…</div> : (
          <Routes>
            <Route path="/team" element={<MyTeam />} />
            <Route path="/chips" element={<Chips />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/team" replace />} />
          </Routes>
        )}
      </main>
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-line pb-[env(safe-area-inset-bottom)]">
        <div className="max-w-2xl mx-auto grid grid-cols-3">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `flex flex-col items-center py-2 text-xs ${isActive ? 'text-accent font-bold' : 'text-ink-soft'}`}>
              <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor" aria-hidden="true"><path d={t.icon} /></svg>
              {t.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
