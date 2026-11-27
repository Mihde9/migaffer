import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const configured = Boolean(url && key);
export const supabase = createClient(url || 'http://localhost', key || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true },
});
/** MiGaffer's own schema inside MiPred's project. */
export const db = supabase.schema('fpl');

/** Only one account can sign in. You type the username; we map it to the account's email.
 *  The email comes from a build setting (VITE_OWNER_EMAIL), so it is not stored in the repo. */
export const USERNAMES: Record<string, string> = { mihde: (import.meta.env.VITE_OWNER_EMAIL as string) || '' };

export async function callFn<T = unknown>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('fpl', { body: { action, ...body } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  return data as T;
}
