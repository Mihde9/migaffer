import { useEffect, useRef, useState } from 'react';
import { enableLock, markAsked, unlock } from '@/lib/faceLock';
import { supabase } from '@/lib/supabase';

const FACE = 'M7 3H5a2 2 0 0 0-2 2v2M17 3h2a2 2 0 0 1 2 2v2M7 21H5a2 2 0 0 1-2-2v-2M17 21h2a2 2 0 0 0 2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9 16c1.7 1.3 4.3 1.3 6 0';

function FaceIcon({ className = 'w-16 h-16' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={FACE} />
    </svg>
  );
}

const SCREEN = 'fixed inset-0 z-[100] grid place-items-center p-6 bg-[radial-gradient(ellipse_at_top,_#4a0052,_#14001a_70%)] text-white';

/** Full-screen lock shown on start and when the app comes back after a while. Asks for Face ID straight away. */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tried = useRef(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await unlock(); onUnlock(); } catch { setErr('Face ID didn\'t go through. Try again, or use your password.'); } finally { setBusy(false); }
  };
  // Ask at once; some phones only allow it after a tap, so the button stays as a fallback.
  useEffect(() => { if (!tried.current) { tried.current = true; void go(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={SCREEN}>
      <div className="w-full max-w-xs text-center space-y-5">
        <div className="flex items-center justify-center gap-2">
          <img src="/icon.svg" alt="" className="w-9 h-9" />
          <div className="font-black text-2xl">Mi<span className="text-pl-green">Gaffer</span></div>
        </div>
        <button onClick={go} disabled={busy} className="mx-auto w-28 h-28 rounded-[2rem] grid place-items-center bg-white/10 border border-white/15 text-pl-green active:scale-95 transition">
          <FaceIcon />
        </button>
        <div className="font-bold">{busy ? 'Checking…' : 'Unlock with Face ID'}</div>
        {err && <p className="text-sm text-[#ff6b9a]">{err}</p>}
        <button className="text-sm text-white/60 underline" onClick={() => supabase.auth.signOut()}>Use password instead</button>
      </div>
    </div>
  );
}

/** Asked once after you sign in with your password on a phone that has Face ID. */
export function LockOffer({ onDone }: { onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className={SCREEN}>
      <div className="w-full max-w-xs text-center space-y-4">
        <div className="mx-auto w-24 h-24 rounded-[1.75rem] grid place-items-center bg-white/10 border border-white/15 text-pl-green"><FaceIcon className="w-14 h-14" /></div>
        <div className="font-black text-xl">Use Face ID for MiGaffer?</div>
        <p className="text-sm text-white/70">MiGaffer will ask for Face ID every time you open it or come back to it, instead of your password.</p>
        {err && <p className="text-sm text-[#ff6b9a]">{err}</p>}
        <button className="btn w-full !bg-pl-green !text-pl-purple" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await enableLock(); onDone(); } catch { setErr('Face ID wasn\'t set up. You can try again, or later in Settings.'); } finally { setBusy(false); }
        }}>{busy ? 'Setting up…' : 'Turn on Face ID'}</button>
        <button className="text-sm text-white/60 underline" onClick={() => { markAsked(); onDone(); }}>Not now</button>
      </div>
    </div>
  );
}
