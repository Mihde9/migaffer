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
            # (ep_next is kept: the daily projection job saves it before each deadline as the FPL benchmark)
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


def player_gw_rows(gw: int, live: dict) -> list[dict]:
    """Compact per-player rows for one finished Gameweek (stats are summed over a double Gameweek)."""
    rows = []
    for el in live["elements"]:
        s = el["stats"]
        if not s["minutes"] and not s["total_points"]:
            continue  # didn't feature: skip to keep the table small (absence = 0 minutes)
        rows.append({
            "player_id": el["id"], "gw": gw, "minutes": s["minutes"], "points": s["total_points"],
            "goals": s["goals_scored"], "assists": s["assists"], "clean_sheets": s["clean_sheets"],
            "goals_conceded": s["goals_conceded"], "bonus": s["bonus"], "bps": s["bps"], "saves": s["saves"],
            "dc": s.get("defensive_contribution", 0), "yellow": s["yellow_cards"], "red": s["red_cards"],
            "starts": s.get("starts", 0), "xg": _f(s.get("expected_goals")), "xa": _f(s.get("expected_assists")),
            "n_matches": max(1, len(el.get("explain", []))),
        })
    return rows


def sync_history(c: FplClient, db, bs: dict) -> int:
    """Add finished, final Gameweeks that aren't stored yet (catches up after missed runs)."""
    done = db.select("meta", "select=value&key=eq.player_gw_done")
    done_set = set(done[0]["value"]) if done else set()
    n = 0
    for e in bs["events"]:
        gw = e["id"]
        if not (e["finished"] and e["data_checked"]) or gw in done_set:
            continue
        n += db.upsert("player_gw", player_gw_rows(gw, c.live(gw, ttl=-1)), on_conflict="player_id,gw")
        done_set.add(gw)
    db.set_meta("player_gw_done", sorted(done_set))
    return n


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
        n["player_gw"] = sync_history(c, db, bs)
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
