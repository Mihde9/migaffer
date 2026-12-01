// MiGaffer squad logic, shared by the web app and the `fpl` Edge Function.
// Pure functions, no imports: rebuilds the current squad from FPL's public data,
// works out purchase/selling prices, bank, free transfers and chips left,
// and applies "Mark as made" moves to a working copy.
// Money is in tenths of £m (FPL's own unit): 1000 = £100.0m.

export type Pos = 'GKP' | 'DEF' | 'MID' | 'FWD';
export const POS_BY_TYPE: Record<number, Pos> = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };

export interface Element { id: number; now_cost: number; cost_change_start: number; team: number; pos: Pos; web_name?: string }
export interface Transfer { element_in: number; element_in_cost: number; element_out: number; element_out_cost: number; event: number; time: string }
export interface HistoryGw { event: number; bank: number; value: number; event_transfers: number; event_transfers_cost: number; points: number }
export interface ChipUse { name: string; event: number }
export interface RawPick { element: number; position: number; is_captain: boolean; is_vice_captain: boolean }
export interface ChipDef { id?: number; name: string; start_event: number; stop_event: number }

export interface SquadPick extends RawPick { purchase_price: number; selling_price: number }
export interface Squad {
  gw: number;                 // the Gameweek this squad is for (next deadline)
  picks: SquadPick[];
  bank: number;
  free_transfers: number;
  chips_left: ChipDef[];
  pending: PendingMove[];     // moves made after the official snapshot
  warnings: string[];
}
export type PendingMove =
  | { kind: 'transfer'; out: number; in: number; sell: number; cost: number; at: string }
  | { kind: 'chip'; name: string; at: string };

export interface Limits { budget: number; teamLimit: number; maxFreeTransfers: number; sellOnFee: number; shape: Record<Pos, number>; minPlay: Record<Pos, number>; maxPlay: Record<Pos, number> }
export const DEFAULT_LIMITS: Limits = {
  budget: 1000, teamLimit: 3, maxFreeTransfers: 5, sellOnFee: 0.5,
  shape: { GKP: 2, DEF: 5, MID: 5, FWD: 3 },
  minPlay: { GKP: 1, DEF: 3, MID: 2, FWD: 1 },
  maxPlay: { GKP: 1, DEF: 5, MID: 5, FWD: 3 },
};

/** You keep `fee` of any rise, rounded down to £0.1m; falls are passed on in full. */
export function sellingPrice(purchase: number, now: number, fee = 0.5): number {
  const rise = now - purchase;
  return rise <= 0 ? now : purchase + Math.floor(rise * fee);
}

const WC_FH = new Set(['wildcard', 'freehit']);

/** Gameweek whose official picks hold your real squad (a Free Hit week reverts afterwards). */
export function baseGameweek(currentEvent: number, chips: ChipUse[]): number {
  const fhNow = chips.some((c) => c.name === 'freehit' && c.event === currentEvent);
  return fhNow && currentEvent > 1 ? currentEvent - 1 : currentEvent;
}

/**
 * Free transfers available for Gameweek `forGw`, before any pending transfers.
 * Rules: unlimited in your first Gameweek; then +1 each Gameweek, saved up to `max`;
 * transfers made use them up (extra ones are hits); Wildcard/Free Hit weeks keep what you had, with no +1.
 */
export function freeTransfers(history: HistoryGw[], chips: ChipUse[], startedEvent: number, forGw: number, max = 5): number {
  const byGw = new Map(history.map((h) => [h.event, h]));
  const chipAt = new Map(chips.map((c) => [c.event, c.name]));
  let ft = 1; // for the Gameweek after your first one
  for (let g = startedEvent + 1; g < forGw; g++) {
    const made = byGw.get(g)?.event_transfers ?? 0;
    // Wildcard / Free Hit week: you keep what you had, but don't gain the weekly +1 (checked against FPL, GW8 2026-27).
    ft = WC_FH.has(chipAt.get(g) ?? '') ? ft : Math.min(max, Math.max(0, ft - made) + 1);
  }
  return forGw <= startedEvent ? Infinity : ft;
}

/** Chips still available, from the chip list in the rules minus the ones you've played. */
export function chipsLeft(defs: ChipDef[], used: ChipUse[], fromGw: number): ChipDef[] {
  const usedDefs = new Set<ChipDef>();
  for (const u of used) {
    const d = defs.find((c) => c.name === u.name && u.event >= c.start_event && u.event <= c.stop_event && !usedDefs.has(c));
    if (d) usedDefs.add(d);
  }
  return defs.filter((d) => !usedDefs.has(d) && d.stop_event >= fromGw);
}

export interface RebuildInput {
  currentEvent: number;            // last Gameweek whose deadline has passed (entry.current_event)
  startedEvent: number;            // entry.started_event
  basePicks: RawPick[];            // official picks for baseGameweek(...)
  history: HistoryGw[];            // entry/{id}/history .current
  chips: ChipUse[];                // entry/{id}/history .chips
  transfers: Transfer[];           // entry/{id}/transfers
  elements: Map<number, Element>;
  chipDefs: ChipDef[];
  /** Price paid for players kept from your first squad when you joined after GW1 (element-summary). */
  startPrices?: Map<number, number>;
  limits?: Limits;
}

export function rebuildSquad(inp: RebuildInput): Squad {
  const L = inp.limits ?? DEFAULT_LIMITS;
  const warnings: string[] = [];
  const nextGw = inp.currentEvent + 1;
  const baseGw = baseGameweek(inp.currentEvent, inp.chips);
  const fhEvents = new Set(inp.chips.filter((c) => c.name === 'freehit').map((c) => c.event));
  const realTransfers = inp.transfers
    .filter((t) => !fhEvents.has(t.event))
    .sort((a, b) => a.time.localeCompare(b.time));

  // Purchase price = cost of your latest (non-Free-Hit) transfer in of that player, else your first-squad price.
  const paid = new Map<number, number>();
  for (const t of realTransfers) paid.set(t.element_in, t.element_in_cost);
  const purchaseOf = (id: number): number => {
    if (paid.has(id)) return paid.get(id)!;
    const sp = inp.startPrices?.get(id);
    if (sp !== undefined) return sp;
    const el = inp.elements.get(id);
    if (!el) return 0;
    if (inp.startedEvent > 1) warnings.push(`Purchase price for ${el.web_name ?? id} estimated from the season start price.`);
    return el.now_cost - el.cost_change_start; // GW1 price
  };

  let picks: RawPick[] = inp.basePicks.map((p) => ({ ...p }));
  const pending: PendingMove[] = [];
  // Transfers already made for the next Gameweek (if FPL shows them before the deadline).
  for (const t of realTransfers.filter((t) => t.event > inp.currentEvent)) {
    const slot = picks.find((p) => p.element === t.element_out);
    if (!slot) { warnings.push(`Pending transfer out of ${t.element_out} not found in squad.`); continue; }
    slot.element = t.element_in;
    if (slot.is_captain || slot.is_vice_captain) warnings.push('Your captain or vice-captain was transferred out: pick a new one.');
    slot.is_captain = slot.is_vice_captain = false;
    pending.push({ kind: 'transfer', out: t.element_out, in: t.element_in, sell: t.element_out_cost, cost: t.element_in_cost, at: t.time });
  }

  const out: SquadPick[] = picks.map((p) => {
    const el = inp.elements.get(p.element);
    const purchase = purchaseOf(p.element);
    return { ...p, purchase_price: purchase, selling_price: el ? sellingPrice(purchase, el.now_cost, L.sellOnFee) : purchase };
  });

  const hist = inp.history.find((h) => h.event === baseGw);
  let bank = hist?.bank ?? 0;
  for (const m of pending) if (m.kind === 'transfer') bank += m.sell - m.cost;

  const ftBase = freeTransfers(inp.history, inp.chips, inp.startedEvent, nextGw, L.maxFreeTransfers);
  const nPending = pending.filter((m) => m.kind === 'transfer').length;
  const ft = Number.isFinite(ftBase) ? Math.max(0, ftBase - nPending) : L.maxFreeTransfers;

  return { gw: nextGw, picks: out, bank, free_transfers: ft, chips_left: chipsLeft(inp.chipDefs, inp.chips, nextGw), pending, warnings };
}

// ------------------------------------------------------------------ checks

export function validateSquad(sq: Squad, elements: Map<number, Element>, L: Limits = DEFAULT_LIMITS): string[] {
  const errs: string[] = [];
  if (sq.picks.length !== 15) errs.push(`Squad has ${sq.picks.length} players, needs 15.`);
  const ids = new Set(sq.picks.map((p) => p.element));
  if (ids.size !== sq.picks.length) errs.push('The same player appears twice.');
  const byPos: Record<Pos, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  const byTeam = new Map<number, number>();
  for (const p of sq.picks) {
    const el = elements.get(p.element);
    if (!el) { errs.push(`Unknown player ${p.element}.`); continue; }
    byPos[el.pos]++;
    byTeam.set(el.team, (byTeam.get(el.team) ?? 0) + 1);
  }
  for (const pos of Object.keys(L.shape) as Pos[]) if (byPos[pos] !== L.shape[pos]) errs.push(`Needs ${L.shape[pos]} ${pos}, has ${byPos[pos]}.`);
  for (const [team, n] of byTeam) if (n > L.teamLimit) errs.push(`More than ${L.teamLimit} players from team ${team}.`);
  if (sq.bank < 0) errs.push(`Over budget by £${(-sq.bank / 10).toFixed(1)}m.`);
  const xi = sq.picks.filter((p) => p.position <= 11);
  const xiPos: Record<Pos, number> = { GKP: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const p of xi) { const el = elements.get(p.element); if (el) xiPos[el.pos]++; }
  for (const pos of Object.keys(L.minPlay) as Pos[]) {
    if (xiPos[pos] < L.minPlay[pos] || xiPos[pos] > L.maxPlay[pos]) errs.push(`Starting 11 needs ${L.minPlay[pos]}–${L.maxPlay[pos]} ${pos}, has ${xiPos[pos]}.`);
  }
  if (sq.picks.filter((p) => p.is_captain).length !== 1) errs.push('Pick exactly one captain.');
  if (sq.picks.filter((p) => p.is_vice_captain).length !== 1) errs.push('Pick exactly one vice-captain.');
  return errs;
}

// ------------------------------------------------------------------ working-copy moves ("Mark as made", what-ifs)

/** Transfer `outId` -> `inId`. The new player takes the same slot. Uses a free transfer or costs a hit. */
export function applyTransfer(sq: Squad, outId: number, inId: number, elements: Map<number, Element>, at = new Date().toISOString(), L: Limits = DEFAULT_LIMITS): Squad {
  const slot = sq.picks.find((p) => p.element === outId);
  const inEl = elements.get(inId);
  const outEl = elements.get(outId);
  if (!slot || !inEl || !outEl) throw new Error('Unknown player in transfer.');
  if (inEl.pos !== outEl.pos) throw new Error(`Can only swap like for like (${outEl.pos} → ${inEl.pos}).`);
  if (sq.picks.some((p) => p.element === inId)) throw new Error('Player already in squad.');
  const sell = slot.selling_price;
  const cost = inEl.now_cost;
  const picks = sq.picks.map((p) => p.element === outId
    ? { ...p, element: inId, purchase_price: cost, selling_price: cost, is_captain: p.is_captain, is_vice_captain: p.is_vice_captain }
    : p);
  void L;
  const wcfh = sq.pending.some((m) => m.kind === 'chip' && WC_FH.has(m.name));
  const pending = [...sq.pending, { kind: 'transfer' as const, out: outId, in: inId, sell, cost, at }];
  // To undo a move, revert it in the move log and replay (see replayMoves), rather than transferring back.
  return { ...sq, picks, bank: sq.bank + sell - cost, pending, free_transfers: wcfh ? sq.free_transfers : sq.free_transfers - 1 };
}

/** Points hit for the transfers made so far this Gameweek (negative free transfers = hits). */
export function pendingHits(sq: Squad): number {
  return sq.free_transfers < 0 ? -sq.free_transfers * 4 : 0;
}

export function applyChip(sq: Squad, name: string, at = new Date().toISOString()): Squad {
  const idx = sq.chips_left.findIndex((c) => c.name === name && sq.gw >= c.start_event && sq.gw <= c.stop_event);
  if (idx < 0) throw new Error(`No ${name} chip available in GW${sq.gw}.`);
  if (sq.pending.some((m) => m.kind === 'chip')) throw new Error('Only one chip per Gameweek.');
  let ft = sq.free_transfers;
  // Transfers already made this week become free under Wildcard / Free Hit.
  if (WC_FH.has(name)) ft = Math.max(ft, 0) + sq.pending.filter((m) => m.kind === 'transfer').length;
  return { ...sq, chips_left: sq.chips_left.filter((_, i) => i !== idx), pending: [...sq.pending, { kind: 'chip', name, at }], free_transfers: ft };
}

export function setCaptain(sq: Squad, captain: number, vice: number): Squad {
  if (captain === vice) throw new Error('Captain and vice-captain must be different.');
  return { ...sq, picks: sq.picks.map((p) => ({ ...p, is_captain: p.element === captain, is_vice_captain: p.element === vice })) };
}

/** Swap the slots of two players (starter <-> bench, or reorder the bench). */
export function swapSlots(sq: Squad, a: number, b: number): Squad {
  const pa = sq.picks.find((p) => p.element === a)!;
  const pb = sq.picks.find((p) => p.element === b)!;
  return { ...sq, picks: sq.picks.map((p) => p.element === a ? { ...p, position: pb.position } : p.element === b ? { ...p, position: pa.position } : p) };
}

// ------------------------------------------------------------------ after the deadline

export interface SquadDiff { missing: number[]; extra: number[]; captain?: [number | null, number | null]; vice?: [number | null, number | null]; benchOrder: boolean; bankDelta: number }

/** What differs between MiGaffer's working squad and FPL's official picks. */
export function diffSquads(working: Squad, official: Squad): SquadDiff {
  const w = new Set(working.picks.map((p) => p.element));
  const o = new Set(official.picks.map((p) => p.element));
  const cap = (s: Squad, f: 'is_captain' | 'is_vice_captain') => s.picks.find((p) => p[f])?.element ?? null;
  const order = (s: Squad) => s.picks.filter((p) => p.position > 11).sort((x, y) => x.position - y.position).map((p) => p.element).join(',');
  const d: SquadDiff = {
    missing: [...o].filter((x) => !w.has(x)),
    extra: [...w].filter((x) => !o.has(x)),
    benchOrder: order(working) !== order(official),
    bankDelta: official.bank - working.bank,
  };
  if (cap(working, 'is_captain') !== cap(official, 'is_captain')) d.captain = [cap(working, 'is_captain'), cap(official, 'is_captain')];
  if (cap(working, 'is_vice_captain') !== cap(official, 'is_vice_captain')) d.vice = [cap(working, 'is_vice_captain'), cap(official, 'is_vice_captain')];
  return d;
}

export function isSame(d: SquadDiff): boolean {
  return !d.missing.length && !d.extra.length && !d.captain && !d.vice && !d.benchOrder && d.bankDelta === 0;
}

// ------------------------------------------------------------------ move log -> working squad

export type Move =
  | { kind: 'transfer'; payload: { out: number; in: number } }
  | { kind: 'captain'; payload: { captain: number; vice: number } }
  | { kind: 'chip'; payload: { name: string } }
  | { kind: 'bench'; payload: { a: number; b: number } };

/** Working squad = official squad + every move you've marked as made (in order), skipping reverted ones. */
export function replayMoves(official: Squad, moves: (Move & { reverted?: boolean; created_at?: string })[], elements: Map<number, Element>): { squad: Squad; errors: string[] } {
  let sq: Squad = { ...official, picks: official.picks.map((p) => ({ ...p })), pending: [...official.pending], warnings: [] };
  const errors: string[] = [];
  for (const m of moves) {
    if (m.reverted) continue;
    try {
      if (m.kind === 'transfer') sq = applyTransfer(sq, m.payload.out, m.payload.in, elements, m.created_at);
      else if (m.kind === 'captain') sq = setCaptain(sq, m.payload.captain, m.payload.vice);
      else if (m.kind === 'chip') sq = applyChip(sq, m.payload.name, m.created_at);
      else if (m.kind === 'bench') sq = swapSlots(sq, m.payload.a, m.payload.b);
    } catch (e) {
      errors.push(`${m.kind}: ${(e as Error).message}`);
    }
  }
  return { squad: sq, errors };
}
