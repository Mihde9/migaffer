import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { StoreProvider, useStore } from '@/lib/store';
import { ago, countdown, lagos } from '@/lib/time';
import { askedAboutLock, lockEnabled, lockSupported, RELOCK_AFTER_MS } from '@/lib/faceLock';
import { LockOffer, LockScreen } from '@/components/FaceLock';
import Login from '@/pages/Login';
import MyTeam from '@/pages/MyTeam';
import Chips from '@/pages/Chips';
import Settings from '@/pages/Settings';
import Players from '@/pages/Players';
import Transfers from '@/pages/Transfers';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  // Face ID: locked on every start, and again when the app comes back after RELOCK_AFTER_MS in the background.
  const [locked, setLocked] = useState(lockEnabled);
  const [offer, setOffer] = useState(false);
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && lockEnabled() && Date.now() - hiddenAt >= RELOCK_AFTER_MS) setLocked(true);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const afterPassword = async () => {
    setLocked(false);   // you've just proved it's you
    if (!lockEnabled() && !askedAboutLock() && await lockSupported()) setOffer(true);
  };

  const demo = import.meta.env.VITE_DEMO === '1';
  if (session === undefined && !demo) return null;
  if (!session && !demo) return <Login onSignedIn={afterPassword} />;
  return (
    <StoreProvider>
      <Shell />
      {locked && <LockScreen onUnlock={() => setLocked(false)} />}
      {!locked && offer && <LockOffer onDone={() => setOffer(false)} />}
    </StoreProvider>
  );
}

// Stroke icons (24px grid). The centre slot is the raised Transfers button.
const ICONS: Record<string, string> = {
  team: 'M6 4l3-1.5h6L18 4l3 3-2.5 2.5L17 8.5V21H7V8.5L5.5 9.5 3 7z',
  players: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3',
  chips: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v5M12 17v5M2 12h5M17 12h5',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M16 16v4',
  transfers: 'M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7',
};
const TABS = [
  { to: '/team', label: 'Team', icon: 'team' },
  { to: '/players', label: 'Players', icon: 'players' },
  { to: '/transfers', label: 'Transfers', icon: 'transfers', centre: true },
  { to: '/chips', label: 'Planner', icon: 'chips' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

function Icon({ name, className = 'w-6 h-6' }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Floating rounded bar with a raised green Transfers button in the middle. */
function BottomNav() {
  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 px-3 pb-[calc(.6rem+env(safe-area-inset-bottom))] pointer-events-none">
      <div className="pointer-events-auto max-w-md mx-auto grid grid-cols-5 items-end rounded-[1.75rem] bg-[#1c0021]/95 dark:bg-[#1c0021]/95 backdrop-blur-md border border-white/10 shadow-[0_12px_32px_rgba(20,0,26,.45)] px-1 py-1.5">
        {TABS.map((t) => t.centre ? (
          <NavLink key={t.to} to={t.to} aria-label={t.label} className="flex flex-col items-center -mt-6">
            {({ isActive }) => (
              <>
                <span className={`w-12 h-12 rounded-full grid place-items-center bg-pl-green text-pl-purple ring-[5px] ring-[var(--bg)] shadow-[0_6px_18px_rgba(0,255,133,.45)] transition ${isActive ? 'scale-105' : ''}`}>
                  <Icon name={t.icon} className="w-6 h-6" />
                </span>
                <span className={`text-[10px] mt-0.5 ${isActive ? 'text-pl-green font-bold' : 'text-white/55'}`}>{t.label}</span>
              </>
            )}
          </NavLink>
        ) : (
          <NavLink key={t.to} to={t.to} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-1 text-[10px] transition ${isActive ? 'text-pl-green font-bold' : 'text-white/55'}`}>
            {({ isActive }) => (
              <>
                <span className={`px-3 py-1 rounded-full ${isActive ? 'bg-pl-green/15' : ''}`}><Icon name={t.icon} className="w-5 h-5" /></span>
                {t.label}
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

function Shell() {
  const st = useStore();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  const next = st.nextEvent;
  return (
    <div className="relative isolate min-h-dvh pb-28">
      <div className="backdrop" aria-hidden="true">
        <div className="backdrop-glow" />
        <div className="backdrop-pitch" />
        <div className="backdrop-dots" />
        <div className="backdrop-ball" />
      </div>
      <header className="sticky top-0 z-40 bg-pl-purple header-bands text-white pt-[env(safe-area-inset-top)] shadow-[0_6px_20px_rgba(20,0,26,.25)]">
        <div className="max-w-2xl mx-auto px-3 py-2 flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-7 h-7" />
          <div className="flex-1 min-w-0">
            <div className="font-black text-xl leading-none tracking-wide">Mi<span className="text-pl-green">Gaffer</span></div>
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
      <main className="relative z-10 max-w-2xl mx-auto px-3 py-3">
        {st.error && <div className="card p-3 mb-3 text-bad text-sm">Couldn't load data: {st.error}</div>}
        {st.loading ? <div className="text-center text-ink-soft py-16">Loading…</div> : (
          <Routes>
            <Route path="/team" element={<MyTeam />} />
            <Route path="/players" element={<Players />} />
            <Route path="/transfers" element={<Transfers />} />
            <Route path="/chips" element={<Chips />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/team" replace />} />
          </Routes>
        )}
      </main>
      <BottomNav />
    </div>
  );
}
