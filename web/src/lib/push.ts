// Phone notifications (Web Push with VAPID), adapted from Everything Bites.
import { db } from './supabase';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
/** iPhone/iPad: push only works in the app added to the Home Screen (iOS 16.4+). */
export const needsHomeScreen = () => isIos() && !isStandalone();

export function iosVersion(): number | null {
  const m = navigator.userAgent.match(/OS (\d+)_(\d+)/);
  return m ? Number(m[1]) + Number(m[2]) / 10 : null;
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua)) return 'iPad';
  if (/android/i.test(ua)) return 'Android';
  if (/windows/i.test(ua)) return 'Windows';
  if (/mac/i.test(ua)) return 'Mac';
  return 'Browser';
}

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Asks permission (only call from a button tap) and saves this device. */
export async function enablePush(): Promise<string> {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (!key) throw new Error('Notifications are not set up on this build yet.');
  if (!pushSupported()) throw new Error(needsHomeScreen() ? 'On iPhone, add MiGaffer to your Home Screen first (see the steps above).' : 'This browser does not support notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked. Allow them for MiGaffer in your phone\'s settings, then try again.' : 'Permission was not given.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
  const j = sub.toJSON();
  const { error } = await db.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, device: deviceName() });
  if (error) throw new Error(error.message);
  return deviceName();
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await db.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

/** Shows a notification on this device now, and queues one through the real push path for the next job. */
export async function testPush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('The app needs to be installed or opened from its web address for notifications.');
  await reg.showNotification('MiGaffer test', { body: 'This phone can show MiGaffer notifications.', icon: '/icon-192.png', tag: 'test-local' });
  const { error } = await db.from('notifications_log').insert({
    key: `test_${Date.now()}`, kind: 'test', title: 'MiGaffer test (sent from the server)',
    body: 'Phone notifications are working end to end.', url: '/settings',
  });
  if (error) throw new Error(error.message);
}
