import { describe, expect, it } from 'vitest';
import { deadlineChecklist, type CheckPlayer } from './checklist.ts';

const POS = ['GKP', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'DEF', 'GKP', 'DEF', 'MID', 'FWD'];
const players = new Map<number, CheckPlayer>(POS.map((pos, i) => [i + 1, { id: i + 1, web_name: `P${i + 1}`, pos, team: (i % 10) + 1, status: 'a', chance_next: null, news: null }]));
const picks = POS.map((_, i) => ({ element: i + 1, position: i + 1, is_captain: i === 9, is_vice_captain: i === 8 }));
const allPlay = new Map(Array.from({ length: 10 }, (_, i) => [i + 1, 1]));
const base = {
  gw: 13, picks, players, teamFixtures: allPlay, xp: () => 4, pPlay: () => 0.95, freeTransfers: 1, pendingTransfers: 0,
};

describe('deadline checklist', () => {
  it('all clear for a healthy squad', () => {
    const items = deadlineChecklist(base);
    expect(items.every((i) => i.level === 'ok')).toBe(true);
  });
  it('flags injured starters, blanks, a doubtful captain, 5 saved transfers and a chip to play', () => {
    const p = new Map(players);
    p.set(5, { ...p.get(5)!, status: 'i', chance_next: 0, news: 'Knee' });
    const tf = new Map(allPlay); tf.delete(3);   // team 3 (player 3) has no match
    const items = deadlineChecklist({ ...base, players: p, teamFixtures: tf, pPlay: (id) => (id === 10 ? 0.5 : 0.95), freeTransfers: 5,
      chipThisWeek: { name: 'Bench Boost', reason: 'double Gameweek' } });
    const by = Object.fromEntries(items.map((i) => [i.id, i.level]));
    expect(by).toMatchObject({ flags: 'bad', blank: 'bad', captain: 'bad', ft: 'warn', chip: 'warn' });
  });
  it('suggests starting a bench player who clearly projects higher', () => {
    const items = deadlineChecklist({ ...base, xp: (id) => (id === 14 ? 8 : id === 7 ? 2 : 4) });
    expect(items.find((i) => i.id === 'bench')?.level).toBe('warn');
  });
});
