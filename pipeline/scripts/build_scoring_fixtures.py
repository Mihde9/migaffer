"""Download finished Gameweeks once and save compact test fixtures.

  python scripts/build_scoring_fixtures.py --gws 1-11 --managers 6

Writes tests/fixtures/rules_bootstrap.json, players_gwNN.json and squads.json.
Manager data is anonymised (no names or IDs are stored).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from migaffer.fpl_client import FplClient  # noqa: E402

FIX = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
STAT_KEYS = ["minutes", "goals_scored", "assists", "clean_sheets", "goals_conceded", "own_goals",
             "penalties_saved", "penalties_missed", "yellow_cards", "red_cards", "saves", "bonus",
             "defensive_contribution"]


def parse_range(s: str) -> list[int]:
    a, _, b = s.partition("-")
    return list(range(int(a), int(b or a) + 1))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gws", default="1-11")
    ap.add_argument("--managers", type=int, default=6)
    args = ap.parse_args()
    gws = parse_range(args.gws)
    FIX.mkdir(parents=True, exist_ok=True)
    c = FplClient()

    bs = c.bootstrap()
    finished = {e["id"] for e in bs["events"] if e["finished"] and e["data_checked"]}
    gws = [g for g in gws if g in finished]
    keep = {k: bs[k] for k in ("chips", "element_types", "game_settings", "game_config")}
    keep["events"] = [{k: e[k] for k in ("id", "deadline_time", "finished")} for e in bs["events"]]
    (FIX / "rules_bootstrap.json").write_text(json.dumps(keep), encoding="utf-8")
    pos_of = {el["id"]: el["element_type"] for el in bs["elements"]}

    for gw in gws:
        live = c.live(gw, ttl=-1)
        players = []
        for el in live["elements"]:
            n_fix = len(el["explain"])
            row = {"id": el["id"], "type": pos_of.get(el["id"]), "n": n_fix,
                   "official": el["stats"]["total_points"]}
            if n_fix <= 1:
                row["matches"] = [{k: el["stats"][k] for k in STAT_KEYS}] if n_fix else []
            else:
                hist = c.element_summary(el["id"], ttl=-1)["history"]
                row["matches"] = [{k: h[k] for k in STAT_KEYS} for h in hist if h["round"] == gw]
            players.append(row)
        (FIX / f"players_gw{gw:02d}.json").write_text(json.dumps(players), encoding="utf-8")
        print(f"GW{gw}: {len(players)} players")

    # A few public managers: top of the overall league plus mid-table ones (more auto-subs).
    entries: list[int] = []
    for page in (1, 20000):
        st = c.get(f"leagues-classic/314/standings/?page_standings={page}", ttl=-1)
        entries += [r["entry"] for r in st["standings"]["results"][: args.managers // 2]]
    squads = []
    for i, entry in enumerate(entries):
        hist = {h["event"]: h for h in c.entry_history(entry, ttl=-1)["current"]}
        for gw in gws:
            if gw not in hist:
                continue
            p = c.entry_picks(entry, gw, ttl=-1)
            squads.append({
                "manager": i, "gw": gw, "chip": p["active_chip"],
                "picks": [{k: x[k] for k in ("element", "position", "is_captain", "is_vice_captain", "multiplier")}
                          for x in p["picks"]],
                "official_points": p["entry_history"]["points"],
                "transfers_cost": p["entry_history"]["event_transfers_cost"],
                "official_auto_subs": [[a["element_out"], a["element_in"]] for a in p["automatic_subs"]],
            })
    (FIX / "squads.json").write_text(json.dumps(squads), encoding="utf-8")
    print(f"squads: {len(squads)} manager-gameweeks")


if __name__ == "__main__":
    main()
