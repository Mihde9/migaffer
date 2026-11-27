import { kitFor } from '@/lib/kits';

/** A plain SVG football shirt in the club's colours (no badges or logos). */
export function Shirt({ short, gk = false, size = 44 }: { short?: string; gk?: boolean; size?: number }) {
  const k = kitFor(short);
  const body = gk ? '#1d1d1d' : k.body;
  const sleeve = gk ? '#c6ff00' : k.sleeve;
  const trim = gk ? '#c6ff00' : k.trim;
  const id = `s${short ?? 'x'}${gk ? 'g' : ''}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <clipPath id={`${id}c`}>
          <path d="M22 6 L32 10 L42 6 L56 14 L52 26 L46 24 L46 58 L18 58 L18 24 L12 26 L8 14 Z" />
        </clipPath>
        <linearGradient id={`${id}sh`} x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".18" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".08" />
          <stop offset="1" stopColor="#000" stopOpacity=".18" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width="64" height="64" fill={body} />
        {!gk && k.stripes && [22, 30, 38].map((x) => <rect key={x} x={x} y="0" width="4" height="64" fill={k.stripes} />)}
        <path d="M8 14 L22 6 L18 24 L12 26 Z" fill={sleeve} />
        <path d="M56 14 L42 6 L46 24 L52 26 Z" fill={sleeve} />
        <rect width="64" height="64" fill={`url(#${id}sh)`} />
      </g>
      <path d="M22 6 L32 10 L42 6 L56 14 L52 26 L46 24 L46 58 L18 58 L18 24 L12 26 L8 14 Z" fill="none" stroke="#000" strokeOpacity=".35" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M26 7.5 Q32 15 38 7.5" fill="none" stroke={trim} strokeWidth="2.5" />
    </svg>
  );
}
