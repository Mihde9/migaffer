// Generic kit colours by club short name (drawn as simple SVG shirts, no club badges).
// Unknown clubs get a colour derived from their name.
type Kit = { body: string; sleeve: string; trim: string; stripes?: string; gkBody?: string };

const KITS: Record<string, Kit> = {
  ARS: { body: '#e30613', sleeve: '#ffffff', trim: '#ffffff' },
  AVL: { body: '#7a003c', sleeve: '#95bfe5', trim: '#95bfe5' },
  BOU: { body: '#d71920', sleeve: '#111111', trim: '#111111', stripes: '#111111' },
  BRE: { body: '#e30613', sleeve: '#e30613', trim: '#ffffff', stripes: '#ffffff' },
  BHA: { body: '#0057b8', sleeve: '#0057b8', trim: '#ffffff', stripes: '#ffffff' },
  BUR: { body: '#6c1d45', sleeve: '#99d6ea', trim: '#99d6ea' },
  CHE: { body: '#034694', sleeve: '#034694', trim: '#ffffff' },
  CRY: { body: '#1b458f', sleeve: '#1b458f', trim: '#c4122e', stripes: '#c4122e' },
  EVE: { body: '#003399', sleeve: '#003399', trim: '#ffffff' },
  FUL: { body: '#ffffff', sleeve: '#ffffff', trim: '#111111' },
  IPS: { body: '#0044a9', sleeve: '#0044a9', trim: '#ffffff' },
  LEE: { body: '#ffffff', sleeve: '#ffffff', trim: '#1d428a' },
  LEI: { body: '#003090', sleeve: '#003090', trim: '#fdbe11' },
  LIV: { body: '#c8102e', sleeve: '#c8102e', trim: '#f6eb61' },
  MCI: { body: '#6cabdd', sleeve: '#6cabdd', trim: '#ffffff' },
  MUN: { body: '#da291c', sleeve: '#da291c', trim: '#111111' },
  NEW: { body: '#ffffff', sleeve: '#ffffff', trim: '#111111', stripes: '#111111' },
  NFO: { body: '#dd0000', sleeve: '#dd0000', trim: '#ffffff' },
  SOU: { body: '#d71920', sleeve: '#d71920', trim: '#ffffff', stripes: '#ffffff' },
  SUN: { body: '#eb172b', sleeve: '#eb172b', trim: '#ffffff', stripes: '#ffffff' },
  TOT: { body: '#ffffff', sleeve: '#ffffff', trim: '#132257' },
  WHU: { body: '#7a263a', sleeve: '#1bb1e7', trim: '#1bb1e7' },
  WOL: { body: '#fdb913', sleeve: '#fdb913', trim: '#231f20' },
  COV: { body: '#6cace4', sleeve: '#6cace4', trim: '#ffffff' },
  MID: { body: '#e30613', sleeve: '#e30613', trim: '#ffffff' },
  HUL: { body: '#f5a12d', sleeve: '#f5a12d', trim: '#111111', stripes: '#111111' },
  WAT: { body: '#fbee23', sleeve: '#fbee23', trim: '#ed2127' },
  NOR: { body: '#fff200', sleeve: '#fff200', trim: '#00a650' },
  SHU: { body: '#ee2737', sleeve: '#ee2737', trim: '#ffffff', stripes: '#ffffff' },
  WBA: { body: '#ffffff', sleeve: '#122f67', trim: '#122f67', stripes: '#122f67' },
  STK: { body: '#e03a3e', sleeve: '#e03a3e', trim: '#ffffff', stripes: '#ffffff' },
  BRI: { body: '#0057b8', sleeve: '#0057b8', trim: '#ffffff' },
};

function hashColour(s: string): string {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 65% 45%)`;
}

export function kitFor(short: string | undefined): Kit {
  if (short && KITS[short]) return KITS[short];
  const c = hashColour(short ?? '?');
  return { body: c, sleeve: c, trim: '#ffffff' };
}
