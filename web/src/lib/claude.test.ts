import { describe, expect, it } from 'vitest';
import { parseClaudeReply } from './claude';

const names: Record<string, number> = { saka: 328, 'alexander-arnold': 311, haaland: 430 };
const lookup = (n: string) => names[n.trim().toLowerCase()];

describe('parseClaudeReply', () => {
  it('reads the JSON block at the end', () => {
    const text = 'Saka looks fine...\n\n```json\n{"verdicts":[{"id":328,"status":"Fit","reason":"trained"},{"id":430,"status":"doubt","reason":"knock"}]}\n```';
    expect(parseClaudeReply(text, lookup)).toEqual([
      { id: 328, status: 'fit', reason: 'trained' },
      { id: 430, status: 'doubt', reason: 'knock' },
    ]);
  });
  it('ignores bad statuses and uses the last block', () => {
    const text = '{"verdicts":[{"id":1,"status":"Fit"}]} later {"verdicts":[{"id":328,"status":"Maybe"},{"id":430,"status":"OUT"}]}';
    expect(parseClaudeReply(text, lookup)).toEqual([{ id: 430, status: 'out', reason: '' }]);
  });
  it('falls back to "Record:" lines, including hyphenated names', () => {
    const text = 'Record: Saka – Doubt\n- Alexander-Arnold – Fit\nHaaland: **Out**';
    expect(parseClaudeReply(text, lookup).map((v) => [v.id, v.status])).toEqual([[328, 'doubt'], [311, 'fit'], [430, 'out']]);
  });
  it('returns nothing for a reply without verdicts', () => {
    expect(parseClaudeReply('No news found for anyone.', lookup)).toEqual([]);
  });
});
