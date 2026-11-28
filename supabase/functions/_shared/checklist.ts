// Deadline checklist: what to check before each deadline. Shared by the app (live) and, in Phase 6,
// the deadline reminders sent to your phone.

export interface CheckPlayer { id: number; web_name: string; pos: string; team: number; status: string; chance_next: number | null; news: string | null }
export interface CheckPick { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }
export interface CheckItem { id: string; level: 'ok' | 'warn' | 'bad'; title: string; detail: string }

export interface ChecklistInput {
  gw: number;
  picks: CheckPick[];
  players: Map<number, CheckPlayer>;
  teamFixtures: Map<number, number>;          // team -> matches in this Gameweek
  xp: (id: number) => number | undefined;     // expected points this Gameweek
  pPlay: (id: number) => number | undefined;  // chance of playing
  freeTransfers: number;
  pendingTransfers: number;
  chipThisWeek?: { name: string; reason: string } | null;   // chip planner says play now
  chipPlayed?: string | null;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function deadlineChecklist(c: ChecklistInput): CheckItem[] {
  const out: CheckItem[] = [];
  const name = (id: number) => c.players.get(id)?.web_name ?? `#${id}`;
  const starters = c.picks.filter((p) => p.position <= 11);
  const bench = c.picks.filter((p) => p.position > 11).sort((a, b) => a.position - b.position);

  // 1. Flagged players in the starting 11
  const flagged = starters.filter((p) => { const pl = c.players.get(p.element); return pl && (pl.status !== 'a' || (pl.chance_next ?? 100) < 100); });
  out.push(flagged.length
    ? { id: 'flags', level: flagged.some((p) => (c.players.get(p.element)?.chance_next ?? 0) <= 25) ? 'bad' : 'warn', title: `${flagged.length} flagged starter${flagged.length > 1 ? 's' : ''}`,
      detail: flagged.map((p) => { const pl = c.players.get(p.element)!; return `${pl.web_name} ${pl.chance_next ?? 0}%${pl.news ? ` (${pl.news})` : ''}`; }).join('; ') }
    : { id: 'flags', level: 'ok', title: 'No flagged starters', detail: 'Everyone in your 11 is available.' });

  // 2. Starters without a match (blank Gameweek)
  const blank = starters.filter((p) => !(c.teamFixtures.get(c.players.get(p.element)?.team ?? 0) ?? 0));
  out.push(blank.length
    ? { id: 'blank', level: 'bad', title: `${blank.length} starter${blank.length > 1 ? 's have' : ' has'} no match`, detail: `${blank.map((p) => name(p.element)).join(', ')} won't play this Gameweek. Bench or sell them.` }
    : { id: 'blank', level: 'ok', title: 'Every starter has a match', detail: 'No blanks in your 11.' });

  // 3. Captain
  const cap = c.picks.find((p) => p.is_captain);
  const vice = c.picks.find((p) => p.is_vice_captain);
  if (!cap) out.push({ id: 'captain', level: 'bad', title: 'No captain set', detail: 'Pick a captain before the deadline.' });
  else {
    const pp = c.pPlay(cap.element) ?? 1;
    const best = [...starters].sort((a, b) => (c.xp(b.element) ?? 0) - (c.xp(a.element) ?? 0))[0];
    const capXp = c.xp(cap.element) ?? 0, bestXp = best ? c.xp(best.element) ?? 0 : 0;
    if (cap.position > 11) out.push({ id: 'captain', level: 'bad', title: `Captain ${name(cap.element)} is on the bench`, detail: 'A benched captain scores nothing unless he comes on as an automatic sub.' });
    else if (pp < 0.75) out.push({ id: 'captain', level: 'bad', title: `Captain ${name(cap.element)} may not play (${pct(pp)})`, detail: `Consider ${best ? name(best.element) : 'another starter'}; vice-captain is ${vice ? name(vice.element) : 'not set'}.` });
    else if (best && best.element !== cap.element && bestXp - capXp >= 1) out.push({ id: 'captain', level: 'warn', title: `Captain: ${name(best.element)} projects higher`, detail: `${name(cap.element)} ${capXp.toFixed(1)} vs ${name(best.element)} ${bestXp.toFixed(1)} expected points.` });
    else out.push({ id: 'captain', level: 'ok', title: `Captain ${name(cap.element)}`, detail: `${capXp.toFixed(1)} expected points, ${pct(pp)} to play.` });
  }

  // 4. Bench order: a bench player who projects clearly above a starter in the same position group
  const benchOut = bench.filter((b) => c.players.get(b.element)?.pos !== 'GKP');
  const weakest = [...starters].filter((s) => c.players.get(s.element)?.pos !== 'GKP').sort((a, b) => (c.xp(a.element) ?? 0) - (c.xp(b.element) ?? 0))[0];
  const strongBench = [...benchOut].sort((a, b) => (c.xp(b.element) ?? 0) - (c.xp(a.element) ?? 0))[0];
  if (weakest && strongBench && (c.xp(strongBench.element) ?? 0) - (c.xp(weakest.element) ?? 0) >= 1.5) {
    out.push({ id: 'bench', level: 'warn', title: `${name(strongBench.element)} could start`, detail: `${name(strongBench.element)} (bench) ${(c.xp(strongBench.element) ?? 0).toFixed(1)} vs ${name(weakest.element)} ${(c.xp(weakest.element) ?? 0).toFixed(1)}. Check your formation allows the swap.` });
  } else {
    const first = benchOut[0];
    const firstRisky = first && (c.pPlay(first.element) ?? 1) < 0.6;
    out.push(firstRisky
      ? { id: 'bench', level: 'warn', title: `First sub ${name(first.element)} may not play`, detail: 'Put a bench player who will play first, so an automatic sub scores.' }
      : { id: 'bench', level: 'ok', title: 'Bench order looks right', detail: bench.map((b, k) => `${k + 1}. ${name(b.element)}`).join('  ') });
  }

  // 5. Free transfers
  const ftLeft = c.freeTransfers;
  if (ftLeft >= 5) out.push({ id: 'ft', level: 'warn', title: 'You have 5 free transfers (the maximum)', detail: 'Any not used this week are wasted: next week stays at 5.' });
  else if (ftLeft > 0 && c.pendingTransfers === 0) out.push({ id: 'ft', level: 'ok', title: `${ftLeft} free transfer${ftLeft > 1 ? 's' : ''} unused`, detail: `Saving is fine: you'll have ${Math.min(5, ftLeft + 1)} next week. Check the Advice tab first.` });
  else if (ftLeft < 0) out.push({ id: 'ft', level: 'warn', title: `Hits taken: −${-4 * ftLeft} points`, detail: 'Make sure the moves are worth it (see the Advice tab).' });
  else out.push({ id: 'ft', level: 'ok', title: 'Transfers done', detail: `${c.pendingTransfers} made this week.` });

  // 6. Chip timing
  if (c.chipPlayed) out.push({ id: 'chip', level: 'ok', title: `Chip played: ${c.chipPlayed}`, detail: 'Marked as made for this Gameweek.' });
  else if (c.chipThisWeek) out.push({ id: 'chip', level: 'warn', title: `Chip planner: play ${c.chipThisWeek.name} this week`, detail: c.chipThisWeek.reason });
  else out.push({ id: 'chip', level: 'ok', title: 'No chip this week', detail: 'The chip planner suggests saving them.' });

  return out;
}
