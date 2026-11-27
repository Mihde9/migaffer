"""Score players and squads with the rules read from FPL's own data."""
from __future__ import annotations

from dataclasses import dataclass, field

from .rules import (
    CAPTAIN_MULTIPLIER,
    DC_THRESHOLD,
    GOALS_CONCEDED_PER_POINT,
    HIT_COST,
    LONG_PLAY_MINUTES,
    SAVES_PER_POINT,
    TRIPLE_CAPTAIN_MULTIPLIER,
    Rules,
)


def player_match_points(stats: dict, pos: str, rules: Rules) -> dict[str, int]:
    """Points breakdown for ONE match. `stats` uses FPL's field names
    (minutes, goals_scored, assists, clean_sheets, goals_conceded, own_goals,
    penalties_saved, penalties_missed, yellow_cards, red_cards, saves, bonus,
    defensive_contribution). Returns {identifier: points}; sum it for the total."""
    out: dict[str, int] = {}
    mins = stats.get("minutes", 0)
    if mins <= 0:
        return out

    def add(key: str, value: int) -> None:
        if value:
            out[key] = out.get(key, 0) + value

    add("minutes", rules.pts("long_play", pos) if mins >= LONG_PLAY_MINUTES else rules.pts("short_play", pos))
    add("goals_scored", stats.get("goals_scored", 0) * rules.pts("goals_scored", pos))
    add("assists", stats.get("assists", 0) * rules.pts("assists", pos))
    # FPL only credits clean_sheets when the player played 60+ minutes; trust the stat but guard anyway.
    if stats.get("clean_sheets", 0) and mins >= LONG_PLAY_MINUTES:
        add("clean_sheets", rules.pts("clean_sheets", pos))
    add("goals_conceded", (stats.get("goals_conceded", 0) // GOALS_CONCEDED_PER_POINT) * rules.pts("goals_conceded", pos))
    add("own_goals", stats.get("own_goals", 0) * rules.pts("own_goals", pos))
    add("penalties_saved", stats.get("penalties_saved", 0) * rules.pts("penalties_saved", pos))
    add("penalties_missed", stats.get("penalties_missed", 0) * rules.pts("penalties_missed", pos))
    add("yellow_cards", stats.get("yellow_cards", 0) * rules.pts("yellow_cards", pos))
    add("red_cards", stats.get("red_cards", 0) * rules.pts("red_cards", pos))
    add("saves", (stats.get("saves", 0) // SAVES_PER_POINT) * rules.pts("saves", pos))
    add("bonus", stats.get("bonus", 0) * rules.pts("bonus", pos))
    thr = DC_THRESHOLD.get(pos)
    if thr is not None and stats.get("defensive_contribution", 0) >= thr:
        add("defensive_contribution", rules.pts("defensive_contribution", pos))
    return out


def player_gw_points(matches: list[dict], pos: str, rules: Rules) -> int:
    """Total for a Gameweek: sum over every match (double Gameweeks have two)."""
    return sum(sum(player_match_points(m, pos, rules).values()) for m in matches)


# ---------------------------------------------------------------- squads

@dataclass
class Pick:
    element: int
    position: int          # 1..15 (1-11 starters, 12 = bench GK, 13-15 outfield bench in order)
    pos: str               # GKP/DEF/MID/FWD
    is_captain: bool = False
    is_vice_captain: bool = False


@dataclass
class SquadResult:
    points: int                         # gross points (before hits)
    net_points: int                     # after hits
    counted: dict[int, int]             # element -> multiplier actually applied
    auto_subs: list[tuple[int, int]] = field(default_factory=list)  # (out, in)
    captain_used: int | None = None


def _formation_ok(players: list[Pick], rules: Rules) -> bool:
    counts = {p: 0 for p in rules.positions}
    for pk in players:
        counts[pk.pos] += 1
    return all(counts[p] >= rules.positions[p]["min_play"] and counts[p] <= rules.positions[p]["max_play"]
               for p in rules.positions)


def score_squad(
    picks: list[Pick],
    gw_points: dict[int, int],
    played: dict[int, bool],
    rules: Rules,
    chip: str | None = None,
    transfers_cost: int = 0,
) -> SquadResult:
    """Score a manager's Gameweek once all matches are done.

    gw_points: element -> that player's Gameweek points.
    played:    element -> True if the player got any minutes in the Gameweek.
    chip:      None | 'bboost' | '3xc' | 'freehit' | 'wildcard' (only bboost/3xc change scoring).
    """
    picks = sorted(picks, key=lambda p: p.position)
    starters = [p for p in picks if p.position <= rules.squad_play]
    bench = [p for p in picks if p.position > rules.squad_play]
    auto_subs: list[tuple[int, int]] = []

    if chip == "bboost":
        active = list(picks)
    else:
        active = list(starters)
        used: set[int] = set()
        for s in starters:
            if played.get(s.element, False):
                continue
            for b in bench:
                if b.element in used or not played.get(b.element, False):
                    continue
                if (s.pos == "GKP") != (b.pos == "GKP"):
                    continue
                trial = [b if x.element == s.element else x for x in active]
                if _formation_ok(trial, rules):
                    active = trial
                    used.add(b.element)
                    auto_subs.append((s.element, b.element))
                    break

    cap_mult = TRIPLE_CAPTAIN_MULTIPLIER if chip == "3xc" else CAPTAIN_MULTIPLIER
    captain = next((p for p in picks if p.is_captain), None)
    vice = next((p for p in picks if p.is_vice_captain), None)
    captain_used = None
    active_ids = {p.element for p in active}
    if captain and captain.element in active_ids and played.get(captain.element, False):
        captain_used = captain.element
    elif vice and vice.element in active_ids and played.get(vice.element, False):
        captain_used = vice.element

    counted: dict[int, int] = {}
    total = 0
    for p in active:
        m = cap_mult if p.element == captain_used else 1
        counted[p.element] = m
        total += gw_points.get(p.element, 0) * m
    return SquadResult(points=total, net_points=total - transfers_cost, counted=counted,
                       auto_subs=auto_subs, captain_used=captain_used)


def hits_cost(transfers_made: int, free_transfers: int, chip: str | None = None) -> int:
    if chip in ("wildcard", "freehit"):
        return 0
    return max(0, transfers_made - free_transfers) * HIT_COST
