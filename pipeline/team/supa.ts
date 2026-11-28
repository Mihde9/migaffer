// Tiny PostgREST helper for the fpl schema (Node scripts on GitHub Actions). No dependencies.
const BASE = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
if (!BASE || !KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
const H: Record<string, string> = { apikey: KEY, 'Content-Type': 'application/json', 'Accept-Profile': 'fpl', 'Content-Profile': 'fpl',
  ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}) };

export async function db<T = unknown>(method: string, path: string, body?: unknown, prefer?: string): Promise<T> {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { method, headers: { ...H, ...(prefer ? { Prefer: prefer } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Supabase ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : null) as T;
}

/** Reads every row (Supabase returns at most 1,000 per request). */
export async function all<T = unknown>(table: string, query: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = await db<T[]>('GET', `${table}?${query}&limit=1000&offset=${from}`);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db('POST', 'meta?on_conflict=key', { key, value, updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal');
}
