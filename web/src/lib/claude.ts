// Messages for the "MiGaffer scout" Claude Project (pasted into the Claude app; no paid API is used).
import type { Advice, MoveCard } from '@shared/advice.ts';
import type { Store } from './store';
import { lagos, money } from './time';

const NAMES: Record<string, string> = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
const pc = (v: number | undefined) => (v === undefined ? '?' : `${Math.round(v * 100)}%`);

function who(st: Store, id: number): string {
  const p = st.players.get(id);
  if (!p) return `#${id}`;
  return `${p.first_name ?? ''} ${p.second_name ?? ''} ("${p.web_name}", ${st.teams.get(p.team)?.name ?? '?'}, ${p.pos})`.trim();
}

function opp(st: Store, id: number, gw: number): string {
  const p = st.players.get(id);
  if (!p) return '?';
  const fx = st.fixtures.filter((f) => f.event === gw && (f.team_h === p.team || f.team_a === p.team));
  return fx.map((f) => (f.team_h === p.team ? `${st.teams.get(f.team_a)?.short_name} (H)` : `${st.teams.get(f.team_h)?.short_name} (A)`)).join(' + ') || 'no match';
}

/** Pre-deadline check: squad, suggested moves, captain and chip plan, with the scout's instructions. */
export function preDeadlineMessage(st: Store): string {
  const sq = st.working!;
  const gw = sq.gw;
  const deadline = st.events.find((e) => e.id === gw)?.deadline_utc;
  const plan: Advice | undefined = st.meta.plan;
  const xp = (id: number) => st.proj.get(id)?.get(gw);
  const line = (id: number, extra = '') => {
    const p = st.players.get(id), x = xp(id);
    const flag = p && (p.status !== 'a' || (p.chance_next ?? 100) < 100) ? ` · FPL flag ${p.chance_next ?? 0}%${p.news ? `: ${p.news}` : ''}` : '';
    return `- [id ${id}] ${who(st, id)} vs ${opp(st, id, gw)} · MiGaffer: ${pc(x?.p_play)} to play, ${x ? x.xpts.toFixed(1) : '?'} expected pts${flag}${extra}`;
  };
  const starters = sq.picks.filter((p) => p.position <= 11).map((p) => p.element);
  const bench = sq.picks.filter((p) => p.position > 11).sort((a, b) => a.position - b.position).map((p) => p.element);
  const cap = sq.picks.find((p) => p.is_captain)?.element, vice = sq.picks.find((p) => p.is_vice_captain)?.element;
  const out: string[] = [
    `MiGaffer pre-deadline check: GW${gw}${deadline ? `, deadline ${lagos(deadline)} (Lagos time)` : ''}.`,
    '',
    'MY STARTING 11',
    ...starters.map((id) => line(id, id === cap ? ' · CAPTAIN' : id === vice ? ' · vice-captain' : '')),
    '',
    'MY BENCH (in order)',
    ...bench.map((id) => line(id)),
  ];
  if (plan && plan.gw === gw) {
    out.push('', `MIGAFFER'S SUGGESTION: ${plan.headline}`);
    for (const m of plan.moves) {
      out.push(`- Transfer OUT ${who(st, m.out)} → IN ${who(st, m.in)}: +${m.gain_next.toFixed(1)} pts next GW, ${m.gain_window >= 0 ? '+' : ''}${m.gain_window.toFixed(1)} over the next ${plan.window.length} GWs (confidence ${m.confidence}).`);
      out.push(line(m.in, ' (player to bring in)'));
    }
    if (plan.alternatives.length) out.push(`- Alternatives: ${plan.alternatives.map((a) => a.moves.map((mv) => `${st.players.get(mv.out)?.web_name} → ${st.players.get(mv.in)?.web_name}`).join(' + ')).join('; ')}`);
    out.push(`- Captain: ${who(st, plan.captain.captain)}, vice ${who(st, plan.captain.vice)}. Other options: ${plan.captain.ranked.slice(1, 4).map((c) => `${st.players.get(c.id)?.web_name} (${(c.xpts * 2).toFixed(1)} as captain)`).join(', ')}`);
  }
  const chips = st.meta.chips;
  if (chips && chips.gws[0] === gw && chips.chips.length) {
    out.push('', 'CHIP PLAN');
    for (const c of chips.chips.filter((x) => x.verdict !== 'hold')) out.push(`- ${NAMES[c.name] ?? c.name} (${c.half === 1 ? 'first half, expires GW19' : 'second half'}): ${c.verdict.replace(/-/g, ' ')}${c.best ? `, best GW${c.best.gw} (+${c.best.value.toFixed(1)})` : ''}. ${c.reason}`);
  }
  out.push('', 'MY SITUATION', `- Bank ${money(sq.bank)}, ${Math.max(0, sq.free_transfers)} free transfer(s) left this week (extra transfers cost 4 points each).`);
  const chipsLeft = [...new Set(sq.chips_left.filter((c) => gw >= c.start_event && gw <= c.stop_event).map((c) => NAMES[c.name] ?? c.name))];
  out.push(`- Chips available now: ${chipsLeft.join(', ') || 'none'}.`);
  out.push(...leagueLines(st));
  if (plan && plan.gw === gw && st.meta.rivals) {
    const r = st.meta.rivals;
    out.push(`- Captain options vs my ${r.n_rivals} mini-league rivals: ${plan.captain.ranked.slice(0, 3).map((c) => `${st.players.get(c.id)?.web_name} owned by ${Math.round((r.ownership[c.id] ?? 0) * 100)}%, captained by ${Math.round((r.captaincy[c.id] ?? 0) * 100)}% last week`).join('; ')}.`);
  }
  out.push('',
    'Please use web search to check the latest press conferences and team news for every player above: injuries, suspensions, rotation risk and expected line-ups.',
    'For each player say Fit, Doubt or Out, with one line of reason and a source link. Then say whether you agree with each suggested transfer, the captain and any chip, and why, given my situation above.',
    'Never invent stats; if you can\'t find a source, say so. Show deadlines in Lagos time.',
    '',
    VERDICT_BLOCK_INSTRUCTION);
  return out.join('\n');
}

/** Asks Claude to end with a block MiGaffer can read in one paste. */
export const VERDICT_BLOCK_INSTRUCTION = 'At the very end, add a JSON code block with one entry per player listed above, using the ids given, exactly in this shape:\n'
  + '```json\n{"verdicts":[{"id":123,"status":"Fit","reason":"trained fully, confirmed by manager"}]}\n```\n'
  + 'status must be Fit, Doubt or Out. Nothing after the block.';

/** Where you stand in each mini-league: rank, gap to the leader and to the place above. */
function leagueLines(st: Store): string[] {
  const r = st.meta.rivals, me = st.settings?.team_id;
  if (!r || !me) return [];
  return r.leagues.flatMap((l) => {
    const rows = l.standings, i = rows.findIndex((x) => x.entry === me);
    if (i < 0) return [];
    const mine = rows[i], top = rows[0], above = i > 0 ? rows[i - 1] : null, below = rows[i + 1];
    const bits = [`rank ${mine.rank} of ${rows.length}`, i === 0 ? `leading by ${mine.total - (below?.total ?? mine.total)} pts` : `${top.total - mine.total} pts behind the leader`];
    if (above && i > 1) bits.push(`${above.total - mine.total} pts behind ${above.entry_name} in ${above.rank}`);
    return [`- Mini-league "${l.name}": ${bits.join(', ')}.`];
  });
}

export interface ParsedVerdict { id: number; status: 'fit' | 'doubt' | 'out'; reason: string }

/** Reads the verdict block from Claude's reply (the JSON block, or "Record: Name – Fit" lines as a fallback). */
export function parseClaudeReply(text: string, nameToId: (name: string) => number | undefined): ParsedVerdict[] {
  const norm = (s: string) => s.trim().toLowerCase();
  const ok = (s: string): s is ParsedVerdict['status'] => ['fit', 'doubt', 'out'].includes(s);
  const found = new Map<number, ParsedVerdict>();
  // JSON: the last {"verdicts": [...]} in the text, inside a code block or not.
  const starts = [...text.matchAll(/\{\s*"verdicts"\s*:/g)].map((m) => m.index!);
  for (const s of starts.reverse()) {
    let depth = 0, end = -1;
    for (let i = s; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) { end = i + 1; break; }
    }
    if (end < 0) continue;
    try {
      const obj = JSON.parse(text.slice(s, end).replace(/[“”]/g, '"')) as { verdicts?: { id?: unknown; name?: unknown; status?: unknown; reason?: unknown }[] };
      for (const v of obj.verdicts ?? []) {
        const st = norm(String(v.status ?? ''));
        const id = typeof v.id === 'number' ? v.id : Number(v.id) || (typeof v.name === 'string' ? nameToId(v.name) : undefined);
        if (id && ok(st)) found.set(id, { id, status: st, reason: String(v.reason ?? '').slice(0, 200) });
      }
      if (found.size) return [...found.values()];
    } catch { /* not valid JSON: try the next one or the fallback */ }
  }
  // Fallback: lines like "Record: Saka – Doubt" or "Saka: Out".
  for (const line of text.split('\n')) {
    const m = line.replace(/^[\s*\-•]*(record:)?\s*/i, '').match(/^(.+?)\s*[–—:\-]\s*\**(fit|doubt|out)\b/i);
    if (!m) continue;
    const id = nameToId(m[1].replace(/\*/g, ''));
    if (id) found.set(id, { id, status: norm(m[2]) as ParsedVerdict['status'], reason: '' });
  }
  return [...found.values()];
}

/** "Explain this move": every number behind one suggested transfer. */
export function explainMoveMessage(st: Store, plan: Advice, m: MoveCard): string {
  const gws = plan.window;
  const row = (id: number) => gws.map((g) => {
    const x = st.proj.get(id)?.get(g);
    return `GW${g} vs ${opp(st, id, g)}: ${x ? `${x.xpts.toFixed(1)} xP, plays ${pc(x.p_play)}, starts ${pc(x.p_start)}, goal ${pc(x.p_goal)}, assist ${pc(x.p_assist)}, clean sheet ${pc(x.p_cs)}, return 4+ ${pc(x.p_return)}, range ${x.p10}–${x.p90}` : 'no projection'}`;
  });
  const io = st.players.get(m.in), oo = st.players.get(m.out);
  return [
    `Explain this FPL move from MiGaffer: OUT ${who(st, m.out)} → IN ${who(st, m.in)}.`,
    `Gain: +${m.gain_next.toFixed(1)} expected points next Gameweek, ${m.gain_window >= 0 ? '+' : ''}${m.gain_window.toFixed(1)} over GW${gws[0]}–${gws[gws.length - 1]}. Confidence ${m.confidence} (gain vs the spread of both players' projection ranges, z = ${m.z.toFixed(2)}).`,
    '',
    `${oo?.web_name} (now ${money(oo?.now_cost ?? 0)}, xG+xA per 90 ${((oo?.xg90 ?? 0) + (oo?.xa90 ?? 0)).toFixed(2)}, form ${oo?.form ?? '?'}, owned ${oo?.selected_by ?? '?'}%):`,
    ...row(m.out).map((r) => `- ${r}`),
    '',
    `${io?.web_name} (costs ${money(io?.now_cost ?? 0)}, xG+xA per 90 ${((io?.xg90 ?? 0) + (io?.xa90 ?? 0)).toFixed(2)}, form ${io?.form ?? '?'}, owned ${io?.selected_by ?? '?'}%):`,
    ...row(m.in).map((r) => `- ${r}`),
    '',
    'MiGaffer\'s reasons:', ...m.reasons.map((r) => `- ${r}`),
    'Risks:', ...m.risks.map((r) => `- ${r}`),
    'Don\'t do it if:', ...m.dont_if.map((r) => `- ${r}`),
    '',
    'How the numbers are made: 10,000 simulated matches per fixture using MiPred\'s expected goals for each team, each player\'s recent minutes, xG/xA per 90 (recent weighted), defensive contributions, saves, cards and a bonus-points estimate.',
    'Please explain in plain words whether this is a good move, check the latest team news for both players with web search (with source links), and say what would change the decision.',
  ].join('\n');
}

/** Instructions for the "MiGaffer scout" Claude Project (pasted once by you). */
export const SCOUT_INSTRUCTIONS = `You are MiGaffer scout, a Fantasy Premier League team-news checker for one manager in Lagos, Nigeria.

When I paste a MiGaffer pre-deadline check:
1. Use web search for the latest press conferences, official club news and reliable reporters (club sites, BBC Sport, Sky Sports, The Athletic, Premier League injury news, Fantasy Football Scout).
2. For every player listed, give one line: Fit, Doubt or Out, a short reason, and a source link with its date. If nothing recent is found, say "No news found" and treat him as Fit unless FPL has flagged him.
3. Then say whether you agree with each suggested transfer, the captain and any chip, in two or three lines each, and what would change your mind.
4. Finish with the JSON verdict block exactly as the message asks (ids from the message), so I can paste your reply straight into MiGaffer.

When I paste "Explain this FPL move": explain it in plain words using only the numbers given, check team news for both players, and give a clear yes / no / wait.

Rules: never invent stats, quotes or line-ups; quote sources only for what they actually say; give all times in Lagos time (WAT, UTC+1); be brief. You only advise: I make any moves myself in the FPL app.`;

/** Copies text; falls back to a hidden text box on browsers without clipboard access. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}
