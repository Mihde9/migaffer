// Face ID lock: a passkey on this phone (WebAuthn, platform authenticator, user verification required).
// It guards the app on this device after you've signed in with your password; it is not a second password
// on the server. Free: it all happens on the phone.

const KEY = 'mg_face_lock';      // credential id (base64) when the lock is on
const ASKED = 'mg_face_asked';   // you've answered the "turn on Face ID?" question on this device
export const RELOCK_AFTER_MS = 30_000;   // locks again when the app has been in the background this long

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rnd = (n = 32) => crypto.getRandomValues(new Uint8Array(n));

function get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function set(k: string, v: string | null) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } }

export const lockEnabled = () => !!get(KEY);
export const askedAboutLock = () => !!get(ASKED);
export const markAsked = () => set(ASKED, '1');

/** True on phones/computers with Face ID, Touch ID, fingerprint or Windows Hello. */
export async function lockSupported(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch { return false; }
}

/** Creates the passkey (shows the Face ID prompt). */
export async function enableLock(): Promise<void> {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: rnd(),
      rp: { name: 'MiGaffer', id: location.hostname },
      user: { id: rnd(16), name: 'Mihde', displayName: 'MiGaffer (Mihde)' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60_000,
    },
  }) as PublicKeyCredential | null;
  if (!cred) throw new Error('Face ID was not set up.');
  set(KEY, b64(cred.rawId));
  markAsked();
}

export function disableLock() { set(KEY, null); }

/** Asks for Face ID. Resolves when it passes; throws if cancelled or failed. */
export async function unlock(): Promise<void> {
  const id = get(KEY);
  if (!id) return;
  const res = await navigator.credentials.get({
    publicKey: {
      challenge: rnd(),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: unb64(id) }],
      userVerification: 'required',
      timeout: 60_000,
    },
  });
  if (!res) throw new Error('Face ID did not pass.');
}
