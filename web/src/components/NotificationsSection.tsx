import { useEffect, useState } from 'react';
import { currentSubscription, deviceName, disablePush, enablePush, iosVersion, isIos, needsHomeScreen, pushSupported, testPush } from '@/lib/push';
import { useStore } from '@/lib/store';

export const ALERTS: { key: string; label: string; detail: string }[] = [
  { key: 'deadline', label: 'Deadline reminders', detail: '24 hours and about 2 hours before each deadline, with the checklist' },
  { key: 'injury', label: 'Injury and availability', detail: 'When one of your players gets a flag, or comes back' },
  { key: 'price', label: 'Price changes', detail: 'Evening alert when a planned sell may fall or a planned buy may rise' },
  { key: 'fixtures', label: 'Double and blank Gameweeks', detail: 'When new ones are announced' },
  { key: 'chips', label: 'Chip deadline', detail: 'Reminders before first-half chips expire at GW19' },
  { key: 'summary', label: 'Gameweek summary', detail: 'Your score when a Gameweek is final' },
];

export function NotificationsSection() {
  const st = useStore();
  const s = st.settings;
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [qs, setQs] = useState(s?.quiet_start?.slice(0, 5) ?? '23:00');
  const [qe, setQe] = useState(s?.quiet_end?.slice(0, 5) ?? '07:00');
  const alerts = { deadline: true, injury: true, price: true, fixtures: true, chips: true, summary: true, ...(s?.alerts ?? {}) } as Record<string, boolean>;

  useEffect(() => { currentSubscription().then((x) => setOn(Boolean(x))).catch(() => setOn(false)); }, []);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  const ios = isIos();
  const iosOld = ios && (iosVersion() ?? 99) < 16.4;

  return (
    <section className="card p-3 space-y-2.5">
      <h3 className="font-bold">Phone notifications</h3>

      {ios && needsHomeScreen() && (
        <div className="rounded-xl bg-surface-2 p-3 text-[13px] space-y-1.5">
          <div className="font-semibold">On iPhone, add MiGaffer to your Home Screen first</div>
          {iosOld && <p className="text-warn">Your iPhone needs iOS 16.4 or later for web notifications.</p>}
          <ol className="list-decimal pl-5 space-y-0.5">
            <li>Open MiGaffer in <b>Safari</b>.</li>
            <li>Tap the <b>Share</b> button (the square with an arrow).</li>
            <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            <li>Open MiGaffer from the new icon and come back here to turn notifications on.</li>
          </ol>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="text-sm">
          {on === null ? 'Checking…' : on ? <span className="text-good font-semibold">On for this {deviceName()}</span> : 'Off on this device'}
          {!pushSupported() && !needsHomeScreen() && <div className="text-[11px] text-ink-soft">This browser doesn't support notifications.</div>}
        </div>
        {on
          ? <button className="btn btn-ghost !py-1.5" disabled={busy} onClick={() => run(async () => { await disablePush(); setOn(false); return 'Notifications turned off on this device.'; })}>Turn off</button>
          : <button className="btn !py-1.5" disabled={busy || needsHomeScreen()} onClick={() => run(async () => { const d = await enablePush(); setOn(true); return `Notifications on for this ${d}.`; })}>Turn on</button>}
      </div>
      <p className="text-[11px] text-ink-soft">Your phone only asks for permission when you tap Turn on.</p>

      <div className="divide-y divide-line">
        {ALERTS.map((a) => (
          <label key={a.key} className="flex items-center justify-between gap-3 py-2 cursor-pointer">
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{a.label}</span>
              <span className="block text-[11px] text-ink-soft">{a.detail}</span>
            </span>
            <input type="checkbox" className="w-5 h-5 accent-[var(--pl-green)] shrink-0" checked={alerts[a.key] !== false} disabled={busy}
              onChange={(e) => run(async () => { await st.saveSettings({ alerts: { ...alerts, [a.key]: e.target.checked } }); return `${a.label} ${e.target.checked ? 'on' : 'off'}.`; })} />
          </label>
        ))}
      </div>

      <div>
        <div className="text-sm font-semibold">Quiet hours (Lagos time)</div>
        <div className="flex items-center gap-2 mt-1">
          <input type="time" className="input !w-auto" value={qs} onChange={(e) => setQs(e.target.value)} />
          <span className="text-ink-soft text-sm">to</span>
          <input type="time" className="input !w-auto" value={qe} onChange={(e) => setQe(e.target.value)} />
          <button className="btn btn-ghost !py-1.5" disabled={busy} onClick={() => run(async () => { await st.saveSettings({ quiet_start: qs, quiet_end: qe }); return `Quiet hours ${qs}–${qe}.`; })}>Save</button>
        </div>
        <p className="text-[11px] text-ink-soft mt-1">Alerts during quiet hours wait until they end. The 2-hour deadline reminder still comes through.</p>
      </div>

      <button className="btn btn-ghost w-full" disabled={busy || !on} onClick={() => run(async () => { await testPush(); return 'Test shown on this device. A second test from the server arrives with the next scheduled check.'; })}>
        Send test notification
      </button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-good' : 'text-bad'}`}>{msg.text}</p>}
    </section>
  );
}
