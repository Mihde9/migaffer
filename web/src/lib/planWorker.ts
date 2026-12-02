/// <reference lib="webworker" />
// Runs the optimiser (HiGHS compiled to WebAssembly) off the main thread, so the page stays responsive.
import highsLoader from 'highs';
import wasmUrl from 'highs/runtime?url';
import { buildAdvice, type AdvPlayer, type MatchRow, type PlanRules, type ProjCell } from '@shared/advice.ts';

export interface PlanRequest {
  squad: { element: number; selling_price: number; position: number; is_captain: boolean; is_vice_captain: boolean }[];
  bank: number; freeTransfers: number; gws: number[]; players: AdvPlayer[];
  proj: [string, ProjCell][]; matches: MatchRow[]; teamShort: [number, string][]; hitMargin: number;
  rules?: PlanRules;
}

let highsP: ReturnType<typeof highsLoader> | null = null;

self.onmessage = async (e: MessageEvent<PlanRequest>) => {
  try {
    highsP ??= highsLoader({ locateFile: () => wasmUrl });
    const highs = await highsP;
    const r = e.data;
    const pm = new Map(r.proj);
    const advice = buildAdvice({
      squad: r.squad, bank: r.bank, freeTransfers: r.freeTransfers, gws: r.gws, players: r.players,
      proj: (id, gw) => pm.get(`${id}|${gw}`), matches: r.matches, teamShort: new Map(r.teamShort), hitMargin: r.hitMargin, rules: r.rules,
    }, (lp, o) => highs.solve(lp, o) as unknown as ReturnType<Parameters<typeof buildAdvice>[1]>);
    self.postMessage({ ok: true, advice });
  } catch (err) {
    self.postMessage({ ok: false, error: (err as Error).message });
  }
};
