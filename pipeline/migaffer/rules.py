"""FPL rules, read from the `bootstrap-static` feed wherever FPL publishes them.

A few thresholds are not in the feed (they live only in the prose rules page).
Those are the `*_THRESHOLD` / `*_PER_*` constants below; see RULES.md for sources.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

LAGOS = ZoneInfo("Africa/Lagos")
UK = ZoneInfo("Europe/London")

# --- Not published in bootstrap-static (from the official rules page) ---
LONG_PLAY_MINUTES = 60          # 60+ minutes -> long_play points; also needed for a clean sheet
SAVES_PER_POINT = 3             # 1 point per 3 saves
GOALS_CONCEDED_PER_POINT = 2    # -1 per 2 goals conceded (GKP/DEF), while on the pitch
DC_THRESHOLD = {"GKP": None, "DEF": 10, "MID": 12, "FWD": 12}  # DEF: CBIT, MID/FWD: CBIRT
DC_CAP_PER_MATCH = 1            # threshold can be met at most once per match (2 pts)
MAX_BONUS_PER_MATCH = 3
CAPTAIN_MULTIPLIER = 2
TRIPLE_CAPTAIN_MULTIPLIER = 3
HIT_COST = 4                    # points per extra transfer

POSITIONS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}


@dataclass(frozen=True)
class Chip:
    id: int
    name: str            # wildcard | freehit | bboost | 3xc
    start_event: int
    stop_event: int
    chip_type: str       # transfer | team

    @property
    def half(self) -> int:
        return 1 if self.stop_event <= 19 else 2


@dataclass
class Rules:
    scoring: dict
    squad_size: int
    squad_play: int
    team_limit: int
    total_budget: int                      # in tenths of £m (1000 = £100.0m)
    sell_on_fee: float                     # share of a price rise you keep on sale (0.5)
    max_saved_free_transfers: int          # 1 + max_extra_free_transfers
    positions: dict                        # "GKP" -> {squad, min_play, max_play}
    chips: list[Chip]
    deadlines: dict[int, datetime] = field(default_factory=dict)
    price_change_deadlines: list[datetime] = field(default_factory=list)

    @classmethod
    def from_bootstrap(cls, bs: dict) -> "Rules":
        gs = bs["game_settings"]
        scoring = bs["game_config"]["scoring"]
        positions = {
            t["singular_name_short"]: {
                "squad": t["squad_select"],
                "min_play": t["squad_min_play"],
                "max_play": t["squad_max_play"],
            }
            for t in bs["element_types"]
        }
        chips = [
            Chip(c["id"], c["name"], c["start_event"], c["stop_event"], c["chip_type"])
            for c in bs["chips"]
        ]
        deadlines = {e["id"]: _ts(e["deadline_time"]) for e in bs["events"]}
        pcd = [_ts(t) for t in bs["game_config"].get("settings", {}).get("price_change_deadlines", [])]
        return cls(
            scoring=scoring,
            squad_size=gs["squad_squadsize"],
            squad_play=gs["squad_squadplay"],
            team_limit=gs["squad_team_limit"],
            total_budget=gs["squad_total_spend"],
            sell_on_fee=gs["transfers_sell_on_fee"],
            max_saved_free_transfers=1 + gs["max_extra_free_transfers"],
            positions=positions,
            chips=chips,
            deadlines=deadlines,
            price_change_deadlines=pcd,
        )

    # -- scoring lookups --
    def pts(self, key: str, pos: str) -> int:
        v = self.scoring[key]
        return v[pos] if isinstance(v, dict) else v

    def first_half_chip_deadline(self) -> datetime:
        stop = max(c.stop_event for c in self.chips if c.half == 1)
        return self.deadlines[stop]


def selling_price(purchase_price: int, now_cost: int, sell_on_fee: float = 0.5) -> int:
    """Selling price in tenths of £m. You keep `sell_on_fee` of any rise, rounded down to £0.1m;
    a fall is passed on in full."""
    rise = now_cost - purchase_price
    if rise <= 0:
        return now_cost
    return purchase_price + int(rise * sell_on_fee)  # int() floors for positive values


def _ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def to_lagos(dt: datetime) -> datetime:
    return dt.astimezone(LAGOS)
