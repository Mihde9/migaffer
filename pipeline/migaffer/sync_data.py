"""Daily job: copy FPL's public data (rules, Gameweeks, teams, players, fixtures) into Supabase.

Compact rows only; raw API responses are never stored. Safe to run twice (everything is an upsert).

  python -m migaffer.sync_data
"""
from __future__ import annotations

import sys
from datetime import datetime, timezone

from .fpl_client import FplClient
from .rules import POSITIONS


def _f(x, nd=2):
    try:
        return round(float(x), nd)
    except (TypeError, ValueError):
        return None


def rules_meta(bs: dict) -> dict:
    gs = bs["game_settings"]
    return {
        "game_settings": {k: gs[k] for k in ("squad_squadsize", "squad_squadplay", "squad_team_limit",
                                              "squad_total_spend", "transfers_sell_on_fee",
                                              "max_extra_free_transfers", "timezone")},
        "scoring": bs["game_config"]["scoring"],
        "price_change_deadlines": bs["game_config"].get("settings", {}).get("price_change_deadlines", []),
        "chips": [{k: c[k] for k in ("id", "name", "start_event", "stop_event", "chip_type")} for c in bs["chips"]],
        "element_types": [{k: t[k] for k in ("id", "singular_name_short", "squad_select", "squad_min_play",
                                             "squad_max_play")} for t in bs["element_types"]],
    }


def event_rows(bs: dict) -> list[dict]:
    return [{
        "id": e["id"], "deadline_utc": e["deadline_time"], "finished": e["finished"],
        "data_checked": e["data_checked"], "is_current": e["is_current"], "is_next": e["is_next"],
        "average_score": e.get("average_entry_score"), "highest_score": e.get("highest_score"),
    } for e in bs["events"]]


def team_rows(bs: dict) -> list[dict]:
    return [{"id": t["id"], "code": t["code"], "name": t["name"], "short_name": t["short_name"],
             "strength": t.get("strength")} for t in bs["teams"]]


def player_rows(bs: dict) -> list[dict]:
    now = datetime.now(timezone.utc).isoformat()
    out = []
    for p in bs["elements"]:
        out.append({
            "id": p["id"], "code": p["code"], "web_name": p["web_name"], "first_name": p["first_name"],
            "second_name": p["second_name"], "team": p["team"], "pos": POSITIONS[p["element_type"]],
            "now_cost": p["now_cost"], "cost_change_start": p["cost_change_start"], "status": p["status"],
            "chance_next": p["chance_of_playing_next_round"], "news": p["news"] or None,
            "news_added": p["news_added"], "selected_by": _f(p["selected_by_percent"]),
            "form": _f(p["form"], 1), "points_per_game": _f(p["points_per_game"], 1),
            "total_points": p["total_points"], "minutes": p["minutes"], "starts": p["starts"],
            "ep_next": _f(p["ep_next"], 1), "xg90": _f(p["expected_goals_per_90"]),
            "xa90": _f(p["expected_assists_per_90"]), "dc90": _f(p.get("defensive_contribution_per_90")),
            "saves90": _f(p.get("saves_per_90")), "pen_order": p["penalties_order"],
            "corner_order": p["corners_and_indirect_freekicks_order"], "fk_order": p["direct_freekicks_order"],
            "transfers_in_event": p["transfers_in_event"], "transfers_out_event": p["transfers_out_event"],
            "price_change_percent": _f(p.get("price_change_percent"), 1),
            "price_change_projections": p.get("price_change_projections"),
            "price_change_locked_until": p.get("price_change_locked_until"),
            "updated_at": now,
        })
    return out


def fixture_rows(fixtures: list) -> list[dict]:
    return [{
        "id": f["id"], "event": f["event"], "kickoff_utc": f["kickoff_time"], "team_h": f["team_h"],
        "team_a": f["team_a"], "team_h_difficulty": f["team_h_difficulty"],
        "team_a_difficulty": f["team_a_difficulty"], "started": bool(f["started"]),
        "finished": bool(f["finished"]), "team_h_score": f["team_h_score"], "team_a_score": f["team_a_score"],
    } for f in fixtures]


def main() -> int:
    from .supa import Supa

    db = Supa()
    run = db.insert("job_runs", {"job": "sync_data"})
    try:
        c = FplClient()
        bs = c.bootstrap(ttl=0)
        fx = c.fixtures(ttl=0)
        db.set_meta("rules", rules_meta(bs))
        n = {
            "events": db.upsert("events", event_rows(bs)),
            "teams": db.upsert("teams", team_rows(bs)),
            "players": db.upsert("players", player_rows(bs)),
            "fixtures": db.upsert("fixtures", fixture_rows(fx)),
        }
        db.set_meta("last_sync", {"at": datetime.now(timezone.utc).isoformat(), **n})
        db.update("job_runs", f"id=eq.{run['id']}", {"finished_at": datetime.now(timezone.utc).isoformat(),
                                                    "ok": True, "detail": n})
        print("synced", n)
        return 0
    except Exception as e:  # record the failure, then fail the run
        db.update("job_runs", f"id=eq.{run['id']}", {"finished_at": datetime.now(timezone.utc).isoformat(),
                                                    "ok": False, "detail": {"error": str(e)[:500]}})
        raise


if __name__ == "__main__":
    sys.exit(main())
