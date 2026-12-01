import { useState } from 'react';
import { USERNAMES, configured, supabase } from '@/lib/supabase';

export default function Login({ onSignedIn }: { onSignedIn?: () => void }) {
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const email = USERNAMES[user.trim().toLowerCase()];
    if (!email) { setErr('Unknown username.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
    setBusy(false);
    if (error) setErr('Wrong username or password.');
    else onSignedIn?.();
  };

  return (
    <div className="min-h-dvh grid place-items-center p-4 bg-[radial-gradient(ellipse_at_top,_#4a0052,_#14001a_70%)]">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-3xl bg-white/5 backdrop-blur p-6 border border-white/10 text-white">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-12 h-12" />
          <div>
            <h1 className="text-2xl font-black tracking-tight">MiGaffer</h1>
            <p className="text-sm text-white/70">Your FPL assistant</p>
          </div>
        </div>
        {!configured && <p className="text-sm text-amber-300">Supabase keys are missing (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).</p>}
        <label className="block text-sm">Username
          <input className="input mt-1 !bg-white/10 !text-white !border-white/20" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} />
        </label>
        <label className="block text-sm">Password
          <input className="input mt-1 !bg-white/10 !text-white !border-white/20" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {err && <p className="text-sm text-[#ff6b9a]">{err}</p>}
        <button className="btn w-full !bg-pl-green !text-pl-purple" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
