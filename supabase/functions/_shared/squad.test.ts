import { describe, expect, it } from 'vitest';
import {
  applyChip, applyTransfer, baseGameweek, chipsLeft, diffSquads, freeTransfers, isSame, pendingHits,
  rebuildSquad, replayMoves, sellingPrice, validateSquad, type ChipDef, type Element, type HistoryGw, type Pos, type RawPick,
} from './squad.ts';

const CHIPS: ChipDef[] = [
  { name: 'wildcard', start_event: 2, stop_event: 19 }, { name: 'wildcard', start_event: 20, stop_event: 38 },
  { name: 'freehit', start_event: 2, stop_event: 19 }, { name: 'freehit', start_event: 20, stop_event: 38 },
  { name: 'bboost', start_event: 1, stop_event: 19 }, { name: 'bboost', start_event: 20, stop_event: 38 },
  { name: '3xc', start_event: 1, stop_event: 19 }, { name: '3xc', start_event: 20, stop_event: 38 },
];

// 15-man squad: ids 1..15 (2 GKP, 5 DEF, 5 MID, 3 FWD), teams spread out; spare players 101+.
const LAYOUT: Pos[] = ['GKP', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'DEF', 'GKP', 'DEF', 'MID', 'FWD'];
function elements(): Map<number, Element> {
  const m = new Map<number, Element>();
  LAYOUT.forEach((pos, i) => m.set(i + 1, { id: i + 1, pos, team: (i % 10) + 1, now_cost: 50, cost_change_start: 0 }));
  m.set(101, { id: 101, pos: 'MID', team: 11, now_cost: 80, cost_change_start: 3 });
  m.set(102, { id: 102, pos: 'FWD', team: 12, now_cost: 70, cost_change_start: 0 });
  m.set(103, { id: 103, pos: 'MID', team: 1, now_cost: 60, cost_change_start: 0 });
  return m;
}
const basePicks: RawPick[] = LAYOUT.map((_, i) => ({ element: i + 1, position: i + 1, is_captain: i === 8, is_vice_captain: i === 4 }));
const hist = (rows: [number, number, number][]): HistoryGw[] =>
  rows.map(([event, event_transfers, bank]) => ({ event, event_transfers, bank, value: 1000, event_transfers_cost: 0, points: 50 }));

describe('selling price', () => {
  it('keeps half of a rise, rounded down, and passes on falls', () => {
    expect(sellingPrice(50, 51)).toBe(50);
    expect(sellingPrice(50, 53)).toBe(51);
    expect(sellingPrice(50, 47)).toBe(47);
    expect(sellingPrice(127, 133)).toBe(130);
  });
});

describe('free transfers', () => {
  it('banks one per Gameweek up to five', () => {
    const h = hist([[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0], [5, 0, 0], [6, 0, 0], [7, 0, 0]]);
    expect(freeTransfers(h, [], 1, 2)).toBe(1);
    expect(freeTransfers(h, [], 1, 3)).toBe(2);
    expect(freeTransfers(h, [], 1, 8)).toBe(5);
  });
  it('uses them up, and hits leave zero then +1', () => {
    const h = hist([[1, 0, 0], [2, 0, 0], [3, 3, 0], [4, 1, 0]]);
    // GW2: 1 -> 0 made -> GW3: 2. GW3: made 3 (one hit) -> 0 left -> GW4: 1. GW4: made 1 -> GW5: 1
    expect(freeTransfers(h, [], 1, 4)).toBe(1);
    expect(freeTransfers(h, [], 1, 5)).toBe(1);
  });
  it('keeps them through a Wildcard, without the weekly +1', () => {
    const h = hist([[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 11, 0]]);
    expect(freeTransfers(h, [{ name: 'wildcard', event: 4 }], 1, 5)).toBe(3);
  });
  it('matches FPL for a real season (2 free for GW13 after a GW8 Wildcard)', () => {
    const h = hist([[1, 0, 0], [2, 1, 0], [3, 2, 4], [4, 1, 0], [5, 0, 0], [6, 0, 0], [7, 3, 0], [8, 0, 0], [9, 1, 0], [10, 0, 0], [11, 2, 0], [12, 0, 0]]);
    expect(freeTransfers(h, [{ name: 'wildcard', event: 8 }], 1, 13)).toBe(2);
  });
  it('starts from the Gameweek you joined', () => {
    const h = hist([[5, 15, 0], [6, 0, 0]]);
    expect(freeTransfers(h, [], 5, 6)).toBe(1);
    expect(freeTransfers(h, [], 5, 7)).toBe(2);
  });
});

describe('chips', () => {
  it('two sets; a used chip only removes the one from its half', () => {
    const left = chipsLeft(CHIPS, [{ name: 'wildcard', event: 5 }, { name: 'bboost', event: 1 }], 13);
    expect(left.filter((c) => c.name === 'wildcard').map((c) => c.start_event)).toEqual([20]);
    expect(left.filter((c) => c.name === 'freehit')).toHaveLength(2);
    expect(left.filter((c) => c.name === 'bboost').map((c) => c.start_event)).toEqual([20]);
  });
  it('first-half chips disappear after GW19', () => {
    expect(chipsLeft(CHIPS, [], 20).every((c) => c.start_event === 20)).toBe(true);
  });
  it('Free Hit week: squad comes from the Gameweek before', () => {
    expect(baseGameweek(12, [{ name: 'freehit', event: 12 }])).toBe(11);
    expect(baseGameweek(12, [{ name: 'freehit', event: 9 }])).toBe(12);
  });
});

describe('rebuild squad', () => {
  const els = elements();
  it('purchase prices from transfers, selling prices with the half-rise rule, bank and FTs', () => {
    els.get(9)!.now_cost = 56; // bought GW3 for 52 -> sells for 54
    const sq = rebuildSquad({
      currentEvent: 4, startedEvent: 1, basePicks, chips: [], elements: els, chipDefs: CHIPS,
      history: hist([[1, 0, 5], [2, 0, 5], [3, 1, 3], [4, 0, 3]]),
      transfers: [{ element_in: 9, element_in_cost: 52, element_out: 99, element_out_cost: 54, event: 3, time: '2026-09-01T10:00:00Z' }],
    });
    expect(sq.gw).toBe(5);
    expect(sq.bank).toBe(3);
    expect(sq.picks.find((p) => p.element === 9)).toMatchObject({ purchase_price: 52, selling_price: 54 });
    expect(sq.picks.find((p) => p.element === 1)).toMatchObject({ purchase_price: 50, selling_price: 50 });
    expect(sq.free_transfers).toBe(3); // GW2 unused -> GW3 2, used 1 -> GW4 2, unused -> GW5 3
  });
});

describe('working copy', () => {
  const els = elements();
  const official = rebuildSquad({
    currentEvent: 12, startedEvent: 1, basePicks, chips: [], elements: els, chipDefs: CHIPS,
    history: hist(Array.from({ length: 12 }, (_, i) => [i + 1, 1, 20] as [number, number, number])),
    transfers: [],
  });
  it('is a valid squad', () => {
    expect(validateSquad(official, els)).toEqual([]);
  });
  it('a transfer updates bank and free transfers; a second one is a hit', () => {
    expect(official.free_transfers).toBe(1);
    let sq = applyTransfer(official, 8, 101, els); // MID 50 -> MID 80
    expect(sq.bank).toBe(20 + 50 - 80);
    expect(sq.free_transfers).toBe(0);
    expect(validateSquad(sq, els)).toContain('Over budget by £1.0m.');
    sq = applyTransfer(sq, 10, 102, els);
    expect(pendingHits(sq)).toBe(4);
  });
  it('rejects swapping across positions and the 3-per-club limit is checked', () => {
    expect(() => applyTransfer(official, 8, 102, els)).toThrow(/like for like/);
    const sq = applyTransfer(applyTransfer(official, 6, 103, els), 7, 101, els);
    expect(validateSquad(sq, els).some((e) => e.includes('More than 3'))).toBe(false);
  });
  it('a Wildcard makes this week\'s transfers free', () => {
    let sq = applyTransfer(official, 8, 103, els);
    sq = applyTransfer(sq, 10, 102, els);
    expect(pendingHits(sq)).toBe(4);
    sq = applyChip(sq, 'wildcard');
    expect(pendingHits(sq)).toBe(0);
    expect(() => applyChip(sq, 'bboost')).toThrow(/one chip/);
  });
  it('replaying the move log skips reverted moves', () => {
    const { squad, errors } = replayMoves(official, [
      { kind: 'transfer', payload: { out: 8, in: 103 } },
      { kind: 'transfer', payload: { out: 10, in: 102 }, reverted: true },
      { kind: 'captain', payload: { captain: 103, vice: 9 } },
    ], els);
    expect(errors).toEqual([]);
    expect(squad.picks.find((p) => p.is_captain)?.element).toBe(103);
    expect(squad.free_transfers).toBe(0);
  });
  it('after the deadline, differences with the official picks are listed', () => {
    const working = applyTransfer(official, 8, 103, els);
    const d = diffSquads(working, official);
    expect(d.missing).toEqual([8]);
    expect(d.extra).toEqual([103]);
    expect(isSame(diffSquads(official, official))).toBe(true);
  });
});
