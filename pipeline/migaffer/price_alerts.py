"""Evening price alerts (run after a fresh FPL data sync, before UK midnight price changes).

Only alerts that affect a move you're planning anyway (from MiGaffer's plan):
  - a player you plan to SELL is likely to FALL tonight  -> sell tonight to keep the money
  - a player you plan to BUY is likely to RISE tonight   -> buy tonight before he costs more
Uses FPL's own price-change predictor (price_change_projections, offset 0 = tonight).
Writes fpl.meta 'price_alerts'; Phase 6 sends them to your phone.

  python -m migaffer.price_alerts
"""
from __future__ import annotations

import sys
from datetime import datetime, timezone

from .supa import Supa

LIKELY = 80.0   # % of the way to a change by tonight's update (100 = expected)


def tonight(p: dict) -> float:
    for x in p.get("price_change_projections") or []:
        if x.get("offset") == 0:
            try:
                return float(x["projected_percent"])
            except (TypeError, ValueError):
                return 0.0
    return 0.0


def build_alerts(plan: dict | None, players: dict[int, dict], owned: set[int], made: set[tuple[int, int]]) -> list[dict]:
    if not plan:
        return []
    moves = [(m["out"], m["in"], plan["gw"]) for m in plan.get("moves", [])]
    for later in plan.get("later", []):
        moves += [(m["out"], m["in"], later["gw"]) for m in later["moves"]]
    items = []
    for out_id, in_id, gw in moves:
        if (out_id, in_id) in made:
            continue
        o, i = players.get(out_id), players.get(in_id)
        if o and out_id in owned and tonight(o) <= -LIKELY:
            items.append({"kind": "fall", "player": out_id, "name": o["web_name"], "pct": tonight(o), "gw": gw,
                          "move": [out_id, in_id], "price": o["now_cost"],
                          "text": f"{o['web_name']} is likely to fall £0.1m tonight ({abs(tonight(o)):.0f}% of the way). "
                                  f"You plan to sell him{'' if gw == plan['gw'] else f' in GW{gw}'}: selling tonight keeps the money."})
        if i and tonight(i) >= LIKELY:
            items.append({"kind": "rise", "player": in_id, "name": i["web_name"], "pct": tonight(i), "gw": gw,
                          "move": [out_id, in_id], "price": i["now_cost"],
                          "text": f"{i['web_name']} is likely to rise £0.1m tonight ({tonight(i):.0f}% of the way). "
                                  f"You plan to buy him{'' if gw == plan['gw'] else f' in GW{gw}'}: buying tonight saves £0.1m."})
    return items


def main() -> int:
    db = Supa()
    players = {p["id"]: p for p in db.select("players", "select=id,web_name,now_cost,price_change_projections&limit=2000")}
    plan_rows = db.select("meta", "select=value&key=eq.plan")
    plan = plan_rows[0]["value"] if plan_rows else None
    sq = db.select("squads", "select=picks,pending&kind=eq.working")
    owned = {p["element"] for p in sq[0]["picks"]} if sq else set()
    made = {(m["out"], m["in"]) for m in (sq[0]["pending"] if sq else []) if m.get("kind") == "transfer"}
    items = build_alerts(plan, players, owned, made)
    db.set_meta("price_alerts", {"at": datetime.now(timezone.utc).isoformat(), "items": items})
    print(f"price alerts: {len(items)}" + "".join(f"\n  - {x['text']}" for x in items))
    return 0


if __name__ == "__main__":
    sys.exit(main())
