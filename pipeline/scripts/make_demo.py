"""Write web/public/demo.json: real FPL players/fixtures plus a made-up squad, for previewing the app
without Supabase (run the web app with VITE_DEMO=1). Not committed."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from migaffer.fpl_client import FplClient  # noqa: E402
from migaffer.sync_data import event_rows, fixture_rows, player_gw_rows, player_rows, rules_meta, team_rows  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "web" / "public" / "demo.json"


def main() -> None:
    c = FplClient()
    bs = c.bootstrap(ttl=6 * 3600)
    fx = c.fixtures(ttl=6 * 3600)
    players = player_rows(bs)
    nxt = next(e["id"] for e in bs["events"] if e["is_next"])

    # A plausible squad: best total points per position within a rough budget, max 3 per club.
    need = {"GKP": 2, "DEF": 5, "MID": 5, "FWD": 3}
    caps = {"GKP": [55, 40], "DEF": [65, 60, 55, 45, 40], "MID": [140, 100, 80, 65, 50], "FWD": [150, 75, 50]}
    picked, per_team = [], {}
    for pos in ("GKP", "DEF", "MID", "FWD"):
        cands = sorted((p for p in players if p["pos"] == pos and p["status"] == "a"), key=lambda p: -p["total_points"])
        for cap in caps[pos]:
            for p in cands:
                if p in picked or p["now_cost"] > cap or per_team.get(p["team"], 0) >= 3:
                    continue
                picked.append(p)
                per_team[p["team"]] = per_team.get(p["team"], 0) + 1
                break
    order = [p for pos in ("GKP", "DEF", "MID", "FWD") for p in picked if p["pos"] == pos]
    starters = [order[0]] + order[2:6] + order[7:11] + order[12:14]   # 1-4-4-2
    bench = [order[1], order[6], order[11], order[14]]
    picks = []
    for i, p in enumerate(starters + bench):
        paid = p["now_cost"] - p["cost_change_start"]
        sell = p["now_cost"] if p["now_cost"] <= paid else paid + (p["now_cost"] - paid) // 2
        picks.append({"element": p["id"], "position": i + 1, "is_captain": False, "is_vice_captain": False,
                      "purchase_price": paid, "selling_price": sell})
    top = sorted(picks[:11], key=lambda x: -next(p["total_points"] for p in players if p["id"] == x["element"]))
    top[0]["is_captain"] = True
    top[1]["is_vice_captain"] = True
    used = {("wildcard", 1), ("bboost", 1)}
    chips_left = [{"name": ch["name"], "start_event": ch["start_event"], "stop_event": ch["stop_event"]}
                  for ch in bs["chips"] if (ch["name"], 1 if ch["stop_event"] <= 19 else 2) not in used]
    squad = {"gw": nxt, "picks": picks, "bank": 12, "free_transfers": 2, "chips_left": chips_left, "pending": []}

    history = []
    for e in bs["events"]:
        if e["finished"] and e["data_checked"]:
            history += player_gw_rows(e["id"], c.live(e["id"], ttl=-1))

    OUT.write_text(json.dumps({
        "player_gw": [{k: r[k] for k in ("player_id", "gw", "minutes", "points", "goals", "assists", "clean_sheets",
                                         "bonus", "saves", "dc", "yellow", "red", "xg", "xa")} for r in history],
        "players": players, "teams": team_rows(bs), "events": event_rows(bs), "fixtures": fixture_rows(fx),
        "squad": squad, "rules": rules_meta(bs),
    }, default=str), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
