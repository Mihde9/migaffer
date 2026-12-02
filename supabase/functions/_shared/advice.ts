// Turns optimiser runs into advice cards: what to do, the gain next Gameweek and over the window
// (after hits), reasons, risks, confidence, two alternatives, and "Don't do it if…".
// Shared by the daily plan (GitHub Actions) and what-if planning in the browser.
import { candidatePool, optimise, type OptInput, type OptPlayer, type OptResult, type Pos, type Solver } from './optimiser.ts';

export interface ProjCell { xpts: number; p_play: number; p_start: number; p10: number; p90: number; p_return: number; p_haul: number }
export interface AdvPlayer extends OptPlayer {
  web_name: string; status: string; chance_next: number | null; news: string | null; selected_by: number | null;
  xg90: number | null; xa90: number | null; form: number | null; price_change_percent?: number | null;
  price_change_projections?: { offset: number; projected_percent: string }[] | null;
}
export interface MatchRow { event: number | null; team_h: number; team_a: number; xg_h: number; xg_a: number; p_cs_h?: number | null; p_cs_a?: number | null }
export interface AdviceCtx {
  squad: { element: number; selling_price: number; position: number; is_captain: boolean; is_vice_captain: boolean }[];
  bank: number; freeTransfers: number; gws: number[]; players: AdvPlayer[];
  proj: (id: number, gw: number) => ProjCell | undefined;
  matches: MatchRow[]; teamShort: Map<number, string>;
  hitMargin: number; saveThreshold?: number;
  rules?: PlanRules;
}
/** Your rules from the Transfers tab: never sell (keep), buy this week (mustBuy), never own (avoid). */
export interface PlanRules { keep?: number[]; mustBuy?: number[]; avoid?: number[] }
export interface MoveCard {
  out: number; in: number; gain_next: number; gain_window: number;
  reasons: string[]; risks: string[]; dont_if: string[]; confidence: 'High' | 'Medium' | 'Low'; z: number;
}
export interface PlanOption { moves: { out: number; in: number }[]; hits: number; gain_next: number; gain_window: number; total: number }
export interface Advice {
  version: 1; gw: number; window: number[]; made_at: string; seconds: number;
  action: 'transfer' | 'save' | 'hold';
  headline: string;
  summary: { gain_next: number; gain_window: number; hits: number; ft_now: number; hold_total: number; plan_total: number; save_total: number };
  moves: MoveCard[];
  alternatives: PlanOption[];
  later: { gw: number; moves: { out: number; in: number }[]; hits: number }[];
  captain: { ranked: { id: number; xpts: number; p_haul: number; p_play: number; owned: number; tag: string }[]; captain: number; vice: number };
  lineup: { starters: number[]; bench: number[]; notes: string[]; xpts: number };
  squad_signature: string;     // which squad this plan was made for (stale-check in the app)
  rules?: { keep: number[]; mustBuy: number[]; avoid: number[]; cost: number; free_moves: { out: number; in: number }[] };
}

const POS_ORDER: Pos[] = ['GKP', 'DEF', 'MID', 'FWD'];
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const pc = (v: number) => `${Math.round(v * 100)}%`;

export function squadSignature(squad: { element: number }[], bank: number, ft: number): string {
  return `${[...squad.map((s) => s.element)].sort((a, b) => a - b).join(',')}|${bank}|${ft}`;
}

/** Pairs sells with buys of the same position (cheapest-for-cheapest, best-for-best). */
function pair(sells: number[], buys: number[], players: Map<number, AdvPlayer>): { out: number; in: number }[] {
  const out: { out: number; in: number }[] = [];
  for (const pos of POS_ORDER) {
    const s = sells.filter((i) => players.get(i)?.pos === pos);
    const b = buys.filter((i) => players.get(i)?.pos === pos);
    s.forEach((id, k) => b[k] !== undefined && out.push({ out: id, in: b[k] }));
  }
  return out;
}

function teamGoals(ctx: AdviceCtx, team: number, gws: number[]): { for: number; against: number; n: number; opps: string[] } {
  let f = 0, a = 0, n = 0;
  const opps: string[] = [];
  for (const m of ctx.matches) {
    if (!m.event || !gws.includes(m.event)) continue;
    if (m.team_h === team) { f += Number(m.xg_h); a += Number(m.xg_a); n++; opps.push(ctx.teamShort.get(m.team_a) ?? '?'); }
    else if (m.team_a === team) { f += Number(m.xg_a); a += Number(m.xg_h); n++; opps.push((ctx.teamShort.get(m.team_h) ?? '?').toLowerCase()); }
  }
  return { for: f, against: a, n, opps };
}

function priceWord(p: AdvPlayer): number {
  const t = p.price_change_projections?.find((x) => x.offset === 0);
  return t ? Number(t.projected_percent) : 0;
}

export function moveCard(ctx: AdviceCtx, outId: number, inId: number, players: Map<number, AdvPlayer>): MoveCard {
  const o = players.get(outId)!, i = players.get(inId)!;
  const gw0 = ctx.gws[0];
  const P = (id: number, g: number) => ctx.proj(id, g);
  const xpo = ctx.gws.map((g) => P(outId, g)?.xpts ?? 0), xpi = ctx.gws.map((g) => P(inId, g)?.xpts ?? 0);
  const gain_next = xpi[0] - xpo[0];
  const gain_window = xpi.reduce((a, b) => a + b, 0) - xpo.reduce((a, b) => a + b, 0);
  const reasons: string[] = [], risks: string[] = [], dont: string[] = [];

  // Fixtures, from MiPred's match model (not FPL's difficulty rating)
  const ti = teamGoals(ctx, i.team, ctx.gws), to = teamGoals(ctx, o.team, ctx.gws);
  const attack = i.pos === 'MID' || i.pos === 'FWD';
  // Fixture line goes under "Why" when it favours the move, under "Risks" when it doesn't.
  let fixtureRisk: string | null = null;
  if (ti.n && to.n) {
    const si = ctx.teamShort.get(i.team), so = ctx.teamShort.get(o.team);
    if (attack) {
      const a = ti.for / ti.n, b = to.for / to.n;
      const line = `${si} are expected to score ${f1(a)} a game over the next ${ti.n} (${ti.opps.join(', ')}), ${so} ${f1(b)} (${to.opps.join(', ')}). Source: MiPred.`;
      if (a >= b) reasons.push(`Fixtures: ${line}`); else fixtureRisk = `Tougher fixtures for scoring: ${line}`;
    } else {
      const a = ti.against / ti.n, b = to.against / to.n;
      const line = `${si} are expected to concede ${f1(a)} a game over the next ${ti.n} (${ti.opps.join(', ')}), ${so} ${f1(b)} (${to.opps.join(', ')}). Source: MiPred.`;
      if (a <= b) reasons.push(`Fixtures: ${line}`); else fixtureRisk = `Fewer clean sheets likely: ${line}`;
    }
    if (ti.n > to.n) reasons.push(`${i.web_name} has ${ti.n} matches in the window against ${to.n} for ${o.web_name}.`);
  }
  // Minutes security
  const pi = P(inId, gw0), po = P(outId, gw0);
  if (pi && po) reasons.push(`Minutes: ${i.web_name} ${pc(pi.p_start)} to start next Gameweek, ${o.web_name} ${pc(po.p_start)}.`);
  // Recent underlying numbers
  const xgi = (i.xg90 ?? 0) + (i.xa90 ?? 0), xgo = (o.xg90 ?? 0) + (o.xa90 ?? 0);
  if (i.pos !== 'GKP') reasons.push(`Recent threat: xG + xA ${xgi.toFixed(2)} per 90 against ${xgo.toFixed(2)}; form ${i.form ?? 0} vs ${o.form ?? 0}.`);
  else {
    const si = ctx.proj(inId, gw0), so = ctx.proj(outId, gw0);
    if (si && so) reasons.push(`Keeper value: ${i.web_name} ${f1(si.xpts)} expected next Gameweek (saves and clean sheet chances included), ${o.web_name} ${f1(so.xpts)}.`);
  }
  // Injury news
  if (o.status !== 'a' || (o.chance_next ?? 100) < 100) reasons.push(`Availability: ${o.web_name} is flagged${o.chance_next !== null ? ` (${o.chance_next}% to play)` : ''}${o.news ? `: ${o.news}` : ''}.`);
  // Price trend
  const pi_ = priceWord(i), po_ = priceWord(o);
  if (pi_ >= 60) reasons.push(`Price: ${i.web_name} is heading for a rise (FPL predictor ${Math.round(pi_)}%), so buying now saves money.`);
  if (po_ <= -60) reasons.push(`Price: ${o.web_name} is heading for a fall (FPL predictor ${Math.round(po_)}%), so selling now keeps more value.`);
  // Ownership
  const own = i.selected_by ?? 0;
  reasons.push(own < 10 ? `Ownership: ${i.web_name} is a differential (${own}% owned).` : `Ownership: ${i.web_name} is owned by ${own}% of managers (${own >= 30 ? 'a template pick, low risk of falling behind' : 'popular'}).`);
  reasons.unshift(`Expected points: +${f1(gain_next)} next Gameweek, ${gain_window >= 0 ? '+' : ''}${f1(gain_window)} over GW${ctx.gws[0]}–${ctx.gws[ctx.gws.length - 1]}.`);

  // Risks
  if (fixtureRisk) risks.push(fixtureRisk);
  if (pi && pi.p_start < 0.85) risks.push(`${i.web_name} isn't nailed: ${pc(pi.p_start)} to start.`);
  if (i.status !== 'a') risks.push(`${i.web_name} carries a flag${i.chance_next !== null ? ` (${i.chance_next}%)` : ''}${i.news ? `: ${i.news}` : ''}.`);
  if (pi) risks.push(`Range next Gameweek: ${pi.p10}–${pi.p90} points (bad day to good day).`);
  const blanks = ctx.gws.filter((g) => !ctx.matches.some((m) => m.event === g && (m.team_h === i.team || m.team_a === i.team)));
  if (blanks.length) risks.push(`${i.web_name} has no match in GW${blanks.join(', GW')}.`);
  if (pi_ <= -60) risks.push(`${i.web_name} may fall in price tonight (predictor ${Math.round(pi_)}%).`);

  // Don't do it if…
  dont.push(`${i.web_name} is ruled out, or likely to be rested, in his manager's press conference (the plan assumes ${pi ? pc(pi.p_start) : 'a normal'} chance to start).`);
  if (o.status !== 'a') dont.push(`${o.web_name} is declared fit to start: then keeping him is close.`);
  if (gain_window < 4) dont.push(`you would rather keep the free transfer: the gain is small (${f1(gain_window)} points over the window).`);

  // Confidence from how wide the ranges are: gain against the combined spread of both players.
  const sd = Math.sqrt(ctx.gws.reduce((s, g) => {
    const a = P(inId, g), b = P(outId, g);
    return s + ((a ? (a.p90 - a.p10) / 2.56 : 2) ** 2 + (b ? (b.p90 - b.p10) / 2.56 : 2) ** 2) / ctx.gws.length;
  }, 0));
  const z = gain_window / Math.max(0.5, sd);
  const confidence = z >= 1 ? 'High' : z >= 0.45 ? 'Medium' : 'Low';
  return { out: outId, in: inId, gain_next, gain_window, reasons, risks, dont_if: dont, confidence, z };
}

export function buildAdvice(ctx: AdviceCtx, solve: Solver, now = new Date()): Advice {
  const t0 = Date.now();
  const players = new Map(ctx.players.map((p) => [p.id, p]));
  const base: OptInput = {
    squad: ctx.squad, bank: ctx.bank, freeTransfers: ctx.freeTransfers, gws: ctx.gws, players: ctx.players,
    xp: (id, gw) => ctx.proj(id, gw)?.xpts ?? 0, hitMargin: ctx.hitMargin,
  };
  // Your rules apply to the plan and its alternatives; "hold" and "save" stay plain so gains are comparable.
  const R = ctx.rules ?? {};
  const own = new Set(ctx.squad.map((s) => s.element));
  const rules = { keep: (R.keep ?? []).filter((id) => own.has(id)), mustBuy: (R.mustBuy ?? []).filter((id) => !own.has(id) && players.has(id)),
    avoid: (R.avoid ?? []).filter((id) => players.has(id)) };
  const hasRules = rules.keep.length + rules.mustBuy.length + rules.avoid.length > 0;
  const plain = base;
  const ruled: OptInput = { ...base, ...rules };
  const cands = candidatePool(ruled);
  const best = optimise(ruled, solve, cands);
  const hold = optimise({ ...plain, noTransfers: true }, solve, cands);
  const save = optimise({ ...plain, noTransfersFirstGw: true }, solve, cands);
  if (!best.gws.length && hasRules) throw new Error('Your rules can\'t all be met this week (money, 3 per club, squad shape or free transfers). Remove one and re-plan.');
  if (!best.gws.length || !hold.gws.length) throw new Error(`Optimiser failed: ${best.status} / ${hold.status}`);
  const free = hasRules ? optimise(plain, solve, cands) : best;

  const net = (r: OptResult) => r.totalXpts - 4 * r.hits;
  const g1 = best.gws[0];
  const firstMoves = pair(g1.sells, g1.buys, players);
  const saveThreshold = ctx.saveThreshold ?? 1.0;
  // "Save" when acting now beats waiting by less than the threshold (decayed objective, hits included).
  // Not when a rule forces a move this week (Must buy, or Avoid a player you own).
  const forced = rules.mustBuy.length > 0 || rules.avoid.some((id) => own.has(id));
  let action: Advice['action'] = firstMoves.length ? 'transfer' : 'hold';
  let chosen = best;
  if (firstMoves.length && !forced && save.gws.length && best.objective - save.objective < saveThreshold) { action = 'save'; chosen = save; }
  const c1 = chosen.gws[0];
  const moves = action === 'transfer' ? firstMoves.map((m) => moveCard(ctx, m.out, m.in, players)) : [];

  // Two alternatives: forbid this week's chosen set, then the next one too.
  const alternatives: PlanOption[] = [];
  if (action === 'transfer') {
    const excl: number[][] = [g1.buys];
    for (let k = 0; k < 2; k++) {
      const alt = optimise({ ...ruled, excludeFirstGwSets: excl }, solve, cands);
      if (!alt.gws.length || !alt.gws[0].buys.length) break;
      excl.push(alt.gws[0].buys);
      alternatives.push({ moves: pair(alt.gws[0].sells, alt.gws[0].buys, players), hits: alt.gws[0].hits,
        gain_next: alt.gws[0].xpts - 4 * alt.gws[0].hits - hold.gws[0].xpts, gain_window: net(alt) - net(hold), total: net(alt) });
    }
  }

  // Captain: this week's starters by expected points, with haul chance and ownership.
  const ranked = c1.starters.map((id) => {
    const p = ctx.proj(id, c1.gw);
    return { id, xpts: p?.xpts ?? 0, p_haul: p?.p_haul ?? 0, p_play: p?.p_play ?? 0, owned: players.get(id)?.selected_by ?? 0, tag: '' };
  }).sort((a, b) => b.xpts - a.xpts).slice(0, 5);
  ranked.forEach((r, k) => {
    r.tag = k === 0 ? (r.owned >= 25 ? 'Safe: top pick and widely owned' : 'Top pick') : r.owned < 10 && r.p_haul >= 0.12 ? 'Bold: differential with haul potential' : r.owned >= 30 ? 'Safe: widely owned' : '';
  });

  // Bench and lineup notes: who covers a starter who might not play.
  const notes: string[] = [];
  const firstSub = c1.bench.find((id) => players.get(id)?.pos !== 'GKP');
  for (const id of c1.starters) {
    const p = ctx.proj(id, c1.gw);
    if (p && p.p_play < 0.8) notes.push(`${players.get(id)?.web_name} has ${pc(p.p_play)} chance of playing${firstSub ? `; ${players.get(firstSub)?.web_name} is first on the bench to cover` : ''}.`);
  }

  const gain_next = c1.xpts - 4 * c1.hits - hold.gws[0].xpts;
  const gain_window = net(chosen) - net(hold);
  const name = (id: number) => players.get(id)?.web_name ?? `#${id}`;
  const headline = action === 'transfer'
    ? `${firstMoves.map((m) => `${name(m.out)} → ${name(m.in)}`).join(', ')}: +${f1(gain_window)} pts over ${ctx.gws.length} Gameweeks${c1.hits ? ` after a −${4 * c1.hits} hit` : ''}.`
    : action === 'save'
      ? `Save your transfer: making the best move now gains less than ${f1(saveThreshold)} point over waiting a week.`
      : 'No transfer improves your team enough this week. Keep your free transfers.';

  return {
    version: 1, gw: ctx.gws[0], window: ctx.gws, made_at: now.toISOString(), seconds: (Date.now() - t0) / 1000,
    action, headline,
    summary: { gain_next, gain_window, hits: c1.hits, ft_now: ctx.freeTransfers, hold_total: net(hold), plan_total: net(chosen), save_total: net(save) },
    moves, alternatives,
    later: chosen.gws.slice(1).filter((g) => g.buys.length).map((g) => ({ gw: g.gw, moves: pair(g.sells, g.buys, players), hits: g.hits })),
    captain: { ranked, captain: c1.captain, vice: c1.vice },
    lineup: { starters: c1.starters, bench: c1.bench, notes, xpts: c1.xpts },
    squad_signature: squadSignature(ctx.squad, ctx.bank, ctx.freeTransfers),
    ...(hasRules ? { rules: { ...rules, cost: Math.max(0, net(free) - net(best)),
      free_moves: free.gws[0] ? pair(free.gws[0].sells, free.gws[0].buys, players) : [] } } : {}),
  };
}
