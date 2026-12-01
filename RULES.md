# FPL rules, 2026/27 — MiGaffer's summary

MiGaffer reads the rules from FPL's own `bootstrap-static` feed (`game_settings`, `game_config.scoring`,
`chips`, `element_types`, `events`) every day. The few numbers FPL does not publish in the feed are marked
**(rules page)** and live in `pipeline/migaffer/rules.py`.

Checked on 27 Nov 2026 against the live feed and the Premier League's
"All you need to know about changes to FPL for 2026/27" article (31 Jul 2026).

## Squad

| Rule | Value | Source |
|---|---|---|
| Squad | 15 players: 2 GKP, 5 DEF, 5 MID, 3 FWD | feed |
| Starting 11 | 1 GKP, 3–5 DEF, 2–5 MID, 1–3 FWD | feed |
| Budget | £100.0m | feed |
| Players per club | max 3 | feed |

## Points (per match)

| Action | GKP | DEF | MID | FWD |
|---|---|---|---|---|
| Played 1–59 minutes | 1 | 1 | 1 | 1 |
| Played 60+ minutes **(rules page: 60)** | 2 | 2 | 2 | 2 |
| Goal | 10 | 6 | 5 | 4 |
| Assist | 3 | 3 | 3 | 3 |
| Clean sheet (60+ minutes) | 4 | 4 | 1 | 0 |
| Every 2 goals conceded **(rules page: per 2)** | −1 | −1 | 0 | 0 |
| Every 3 saves **(rules page: per 3)** | 1 | – | – | – |
| Penalty saved | 5 | – | – | – |
| Penalty missed | −2 | −2 | −2 | −2 |
| Defensive contribution (once per match, max 2) | – | 2 for 10+ CBIT | 2 for 12+ CBIRT | 2 for 12+ CBIRT |
| Bonus | 1–3 | 1–3 | 1–3 | 1–3 |
| Yellow card | −1 | −1 | −1 | −1 |
| Red card | −3 | −3 | −3 | −3 |
| Own goal | −2 | −2 | −2 | −2 |

CBIT = clearances, blocks, interceptions and tackles. CBIRT = CBIT plus ball recoveries.
In a double Gameweek each match is scored separately and the points are added up.

**Bonus Points System:** changed for 2026/27 to overlap less with defensive contributions and to help
goalkeepers, full-backs and attacking players. FPL does not publish the BPS table in its feed, so MiGaffer
uses each match's official `bonus` once it is final, and the Phase 3 bonus model will be fitted to this
season's actual BPS numbers rather than a hand-copied table.

## Captain, bench and automatic substitutions

- Captain scores double. If the captain doesn't play, the vice-captain scores double.
- Triple Captain chip: the captain scores triple. This also passes to the vice-captain.
- A starter who plays 0 minutes is replaced by the first bench player, in bench order, who played and
  keeps a valid formation. A goalkeeper can only be replaced by the bench goalkeeper.
- Bench Boost: all 15 players score, with no automatic substitutions.

## Transfers and prices

| Rule | Value | Source |
|---|---|---|
| Free transfers | 1 per Gameweek, up to **5** saved | feed (`max_extra_free_transfers` = 4) |
| Extra transfer | −4 points each | rules page |
| AFCON transfers | none this season | PL article |
| Selling price | Purchase price plus **half** of any rise, rounded down to £0.1m. Falls are passed on in full. | feed (`transfers_sell_on_fee` = 0.5) |
| Price changes | Once a day at 00:00 UK time | feed (`price_change_deadlines`) |
| Price predictor | FPL's own, per player: `price_change_projections`, `price_change_percent`, `price_change_hourly_rate` | feed (new for 2026/27) |
| Wildcard / Free Hit | Unlimited free transfers that week, with no hits. Free Hit squad reverts afterwards. Saved free transfers are kept, but you don't gain the weekly +1 that week. | rules page; confirmed against the FPL app (2 free for GW13 after a GW8 Wildcard) |

## Chips: two sets

| Chip | First set | Second set |
|---|---|---|
| Wildcard | GW2–GW19 | GW20–GW38 |
| Free Hit | GW2–GW19 | GW20–GW38 |
| Bench Boost | GW1–GW19 | GW20–GW38 |
| Triple Captain | GW1–GW19 | GW20–GW38 |

- First-set chips are lost after the **GW19 deadline**. They cannot be carried into the second half.
- The Assistant Manager chip is gone: the feed lists only these 8 chips.
- One chip per Gameweek.

**GW19 deadline:** the feed currently says **Friday 1 January 2027, 18:30 UTC (19:30 Lagos)**. The July
article said Saturday 2 January, 13:30. Fixtures have moved since then, and MiGaffer always uses the feed.

## Timing (shown in Lagos time in the app)

- Deadlines come from the feed (`events[].deadline_time`, in UTC).
- Scores become final at **09:00 UK time on the day after the last match** of the Gameweek (new for
  2026/27). Before then, bonus is provisional.
- Lagos is UTC+1 all year. The UK is UTC+0 in winter and UTC+1 in summer, so UK midnight is 01:00 Lagos
  in winter and 00:00 Lagos in summer.

## Verified by tests

`pipeline/tests/test_scoring.py` scores every player in every finished Gameweek (GW1–GW11: 7,236
player-Gameweeks) with this rules code and checks each total against FPL's official points.
All match.
