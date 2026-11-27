"""Score real, finished Gameweeks with MiGaffer's rules code and compare with FPL's official points.

Fixtures come from scripts/build_scoring_fixtures.py (compact copies of FPL's public data).
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from migaffer.rules import POSITIONS, Rules, selling_price
from migaffer.scoring import Pick, hits_cost, player_gw_points, player_match_points, score_squad

FIX = Path(__file__).parent / "fixtures"
PLAYER_FILES = sorted(FIX.glob("players_gw*.json"))


@pytest.fixture(scope="module")
def rules() -> Rules:
    return Rules.from_bootstrap(json.loads((FIX / "rules_bootstrap.json").read_text(encoding="utf-8")))


# ------------------------------------------------------------ rules read from FPL's data

def test_rules_from_feed(rules: Rules):
    assert rules.squad_size == 15 and rules.squad_play == 11 and rules.team_limit == 3
    assert rules.total_budget == 1000
    assert rules.sell_on_fee == 0.5
    assert rules.max_saved_free_transfers == 5
    assert {p: v["squad"] for p, v in rules.positions.items()} == {"GKP": 2, "DEF": 5, "MID": 5, "FWD": 3}
    names = sorted(c.name for c in rules.chips)
    assert names == sorted(["wildcard", "freehit", "bboost", "3xc"] * 2)  # two sets, no Assistant Manager
    assert {c.half for c in rules.chips} == {1, 2}
    assert all(c.stop_event == 19 for c in rules.chips if c.half == 1)


# ------------------------------------------------------------ player points vs official

@pytest.mark.parametrize("path", PLAYER_FILES, ids=[p.stem for p in PLAYER_FILES])
def test_player_points_match_official(path: Path, rules: Rules):
    rows = json.loads(path.read_text(encoding="utf-8"))
    mismatches = []
    for r in rows:
        if r["type"] is None:
            continue
        pos = POSITIONS[r["type"]]
        ours = player_gw_points(r["matches"], pos, rules)
        if ours != r["official"]:
            mismatches.append((r["id"], pos, ours, r["official"], r["matches"]))
    assert not mismatches, f"{len(mismatches)} of {len(rows)} differ, e.g. {mismatches[:3]}"


def test_scoring_examples(rules: Rules):
    # Defender: 90 mins, clean sheet, goal, 10 CBIT, 2 bonus -> 2 + 4 + 6 + 2 + 2 = 16
    s = dict(minutes=90, clean_sheets=1, goals_scored=1, defensive_contribution=10, bonus=2)
    assert sum(player_match_points(s, "DEF", rules).values()) == 16
    # Midfielder needs 12 CBIRT, 11 is not enough
    assert "defensive_contribution" not in player_match_points(dict(minutes=90, defensive_contribution=11), "MID", rules)
    # Goalkeeper: 7 saves (2 pts), 3 conceded (-1), no DC points ever
    gk = player_match_points(dict(minutes=90, saves=7, goals_conceded=3, defensive_contribution=20), "GKP", rules)
    assert gk == {"minutes": 2, "saves": 2, "goals_conceded": -1}
    # Sub appearance under 60 mins: 1 pt, and no clean sheet
    assert player_match_points(dict(minutes=30, clean_sheets=1), "DEF", rules) == {"minutes": 1}
    assert player_match_points(dict(minutes=0, yellow_cards=1), "MID", rules) == {}


# ------------------------------------------------------------ selling prices and hits

@pytest.mark.parametrize("bought,now,sell", [
    (50, 50, 50),   # no change
    (50, 51, 50),   # +0.1 -> keep 0.05, rounded down -> 0
    (50, 52, 51),   # +0.2 -> keep 0.1
    (50, 53, 51),   # +0.3 -> keep 0.15 -> 0.1
    (50, 48, 48),   # falls are passed on in full
    (127, 133, 130),
])
def test_selling_price(bought, now, sell):
    assert selling_price(bought, now) == sell


def test_hits():
    assert hits_cost(1, 1) == 0
    assert hits_cost(3, 1) == 8
    assert hits_cost(6, 5) == 4
    assert hits_cost(9, 1, chip="wildcard") == 0


# ------------------------------------------------------------ squads: captain, chips, auto-subs

def _squad(**over):
    # 2 GKP, 5 DEF, 5 MID, 3 FWD; starters in a 3-5-2... positions 1..11, bench 12..15
    layout = ["GKP", "DEF", "DEF", "DEF", "MID", "MID", "MID", "MID", "MID", "FWD", "FWD",
              "GKP", "DEF", "DEF", "FWD"]
    return [Pick(element=i + 1, position=i + 1, pos=p, is_captain=(i == 9), is_vice_captain=(i == 4))
            for i, p in enumerate(layout)]


def test_auto_sub_keeps_valid_formation(rules: Rules):
    picks = _squad()
    pts = {i: 2 for i in range(1, 16)}
    played = {i: True for i in range(1, 16)}
    played[2] = False  # a starting defender didn't play -> must be replaced by a defender (3 DEF minimum)
    played[13] = False  # first bench defender didn't play either
    res = score_squad(picks, pts, played, rules)
    assert res.auto_subs == [(2, 14)]


def test_captain_falls_back_to_vice(rules: Rules):
    picks = _squad()
    pts = {i: 1 for i in range(1, 16)} | {5: 10}
    played = {i: True for i in range(1, 16)} | {10: False}
    res = score_squad(picks, pts, played, rules)
    assert res.captain_used == 5 and res.counted[5] == 2


def test_triple_captain_and_bench_boost(rules: Rules):
    picks = _squad()
    pts = {i: 1 for i in range(1, 16)} | {10: 10}
    played = {i: True for i in range(1, 16)}
    assert score_squad(picks, pts, played, rules, chip="3xc").points == 10 * 3 + 10
    assert score_squad(picks, pts, played, rules, chip="bboost").points == 10 * 2 + 14


SQUADS = FIX / "squads.json"


@pytest.mark.skipif(not SQUADS.exists(), reason="squad fixtures not downloaded yet")
def test_real_squads_match_official(rules: Rules):
    gw_pts, played, pos_of = {}, {}, {}
    for path in PLAYER_FILES:
        gw = int(path.stem[-2:])
        for r in json.loads(path.read_text(encoding="utf-8")):
            gw_pts[(gw, r["id"])] = r["official"]
            played[(gw, r["id"])] = any(m["minutes"] > 0 for m in r["matches"])
            if r["type"]:
                pos_of[r["id"]] = POSITIONS[r["type"]]
    bad = []
    rows = json.loads(SQUADS.read_text(encoding="utf-8"))
    for s in rows:
        gw = s["gw"]
        picks = [Pick(p["element"], p["position"], pos_of[p["element"]], p["is_captain"], p["is_vice_captain"])
                 for p in s["picks"]]
        ids = [p.element for p in picks]
        res = score_squad(picks, {i: gw_pts.get((gw, i), 0) for i in ids},
                          {i: played.get((gw, i), False) for i in ids}, rules, chip=s["chip"],
                          transfers_cost=s["transfers_cost"])
        if res.points != s["official_points"] or sorted(map(tuple, s["official_auto_subs"])) != sorted(res.auto_subs):
            bad.append((s["manager"], gw, res.points, s["official_points"], res.auto_subs, s["official_auto_subs"]))
    assert not bad, f"{len(bad)} of {len(rows)} squads differ: {bad[:3]}"
