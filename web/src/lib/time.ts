// Everything is shown in Lagos time (Africa/Lagos, UTC+1 all year).
const TZ = 'Africa/Lagos';

export function lagos(d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...opts }).format(new Date(d));
}

export function lagosTime(d: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d));
}

export function countdown(to: string | Date, now = new Date()): string {
  let s = Math.max(0, Math.floor((new Date(to).getTime() - now.getTime()) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function ago(d: string | Date | null | undefined, now = new Date()): string {
  if (!d) return 'never';
  const mins = Math.round((now.getTime() - new Date(d).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h ago`;
  return lagos(d, { weekday: undefined, hour: undefined, minute: undefined });
}

export const money = (tenths: number) => `£${(tenths / 10).toFixed(1)}m`;
