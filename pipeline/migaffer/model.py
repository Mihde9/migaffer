"""MiGaffer player model ("mg1") and Monte Carlo.

For each player and Gameweek it estimates, then simulates (10,000 runs per match, both teams together):

  minutes      chance of starting / coming on, and of 60+ minutes, from recent minutes (recent weighted)
               and FPL's availability flag;
  goals        the player's share of his team's expected goals (xG per 90, recent weighted, pulled toward
               the position average), times his team's expected goals in that match (MiPred's model);
  assists      the same with xA; ~72% of goals have an assist;
  clean sheet  his team concedes 0 while he is on the pitch for 60+ minutes (opponent xG from MiPred);
  goals conceded, saves (keepers), defensive contribution points (10+ CBIT / 12+ CBIRT), cards;
  bonus        a bonus-points proxy (base BPS per 90 + goal/assist/clean-sheet/saves events) ranked across
               both teams in each simulated match: top three get 3/2/1.

A double Gameweek simulates both matches and adds them up; a blank scores 0.
Everything is plain numpy so one daily run of ~700 players x 6 Gameweeks takes seconds.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

N_SIMS = 10_000
SEED = 20261128
HALF_LIFE = 4.0          # Gameweeks: weight of a match halves every 4 Gameweeks back
LOOKBACK = 10            # team matches used for minutes
ASSIST_RATE = 0.72       # share of goals with an FPL assist
POS = ("GKP", "DEF", "MID", "FWD")
GOAL_PTS = {"GKP": 10, "DEF": 6, "MID": 5, "FWD": 4}
CS_PTS = {"GKP": 4, "DEF": 4, "MID": 1, "FWD": 0}
GC_PER_POINT = {"GKP": 2, "DEF": 2}
DC_THR = {"DEF": 10, "MID": 12, "FWD": 12}
# Bonus-points proxy weights (2026/27 BPS: CBI worth less, keepers' saves count, goals by position).
BPS_GOAL = {"GKP": 12, "DEF": 12, "MID": 18, "FWD": 24}
BPS_ASSIST = 9
BPS_CS = {"GKP": 12, "DEF": 12, "MID": 0, "FWD": 0}
BPS_SAVE = 2
# Prior (position average) strength, in "matches" worth of data.
PRIOR_N = {"rate": 2.0, "minutes": 0.3, "dc": 4.0, "bonus": 4.0}


@dataclass
class PlayerHist:
    """One player's past matches, oldest first. Each entry: gw, minutes, start, goals, assists, xg, xa,
    bps, saves, dc, yellow, red, team_matches (1 normally, 2 in a double, 0 = team blank)."""
    id: int
    pos: str
    team: int
    rows: list[dict] = field(default_factory=list)


@dataclass
class Params:
    p_start: float
    p_sub: float          # chance of coming on, given not starting
    p60_start: float      # chance of 60+ minutes, given a start
    mins_start_short: float
    mins_sub: float
    xg90: float
    xa90: float
    dc_rate: float        # chance of DC points in a 60+ minute match
    saves90: float
    yc90: float
    bps90: float          # base BPS per 90 not explained by goals/assists/clean sheets/saves
    n_obs: float


def _weights(gws: np.ndarray, now_gw: int) -> np.ndarray:
    return 0.5 ** ((now_gw - gws) / HALF_LIFE)


def position_priors(hists: list[PlayerHist], now_gw: int) -> dict[str, dict]:
    """Average per-90 numbers by position among players with real minutes (the shrink targets)."""
    out = {}
    for pos in POS:
        mins = xg = xa = saves = yc = bps = 0.0
        dc_hits = dc_n = 0.0
        for h in hists:
            if h.pos != pos:
                continue
            for r in h.rows:
                if r["gw"] >= now_gw or r["minutes"] <= 0:
                    continue
                mins += r["minutes"]; xg += r["xg"]; xa += r["xa"]; saves += r["saves"]; yc += r["yellow"]
                bps += r["bps"] - _event_bps(pos, r)
                if r["minutes"] >= 60 and pos in DC_THR:
                    dc_n += 1; dc_hits += r["dc"] >= DC_THR[pos]
        m90 = max(mins / 90, 1e-6)
        out[pos] = {"xg90": xg / m90, "xa90": xa / m90, "saves90": saves / m90, "yc90": yc / m90,
                    "bps90": bps / m90, "dc_rate": dc_hits / dc_n if dc_n else 0.0}
    return out


def _event_bps(pos: str, r: dict) -> float:
    cs = BPS_CS[pos] if r.get("clean_sheets", 0) and r["minutes"] >= 60 else 0
    return r["goals"] * BPS_GOAL[pos] + r["assists"] * BPS_ASSIST + cs + (r["saves"] * BPS_SAVE if pos == "GKP" else 0)


def fit_params(h: PlayerHist, now_gw: int, prior: dict) -> Params:
    rows = [r for r in h.rows if r["gw"] < now_gw]
    # Minutes: the team's last LOOKBACK matches (a row per team match, 0 minutes if he didn't feature).
    recent = [r for r in rows if r.get("team_matches", 1) > 0][-LOOKBACK:]
    w = _weights(np.array([r["gw"] for r in recent], dtype=float), now_gw) if recent else np.array([])
    W = w.sum()
    starts = np.array([r["start"] for r in recent], dtype=float) if recent else np.array([])
    mins = np.array([r["minutes"] for r in recent], dtype=float) if recent else np.array([])
    k = PRIOR_N["minutes"]
    # Unknown players lean to "rarely plays"; regulars move quickly to their own numbers.
    p_start = ((w * starts).sum() + k * 0.15) / (W + k)
    subs = (starts == 0) & (mins > 0)
    not_start_w = (w * (starts == 0)).sum()
    p_sub = ((w * subs).sum() + k * 0.2) / (not_start_w + k)
    st_mask = starts == 1
    p60 = (((w * (st_mask & (mins >= 60))).sum() + 2 * 0.85) / ((w * st_mask).sum() + 2)) if len(w) else 0.85
    short = mins[st_mask & (mins < 60)]
    mins_short = float(short.mean()) if len(short) else 50.0
    sub_m = mins[subs]
    mins_sub = float(np.clip(sub_m.mean(), 5, 45)) if len(sub_m) else 18.0

    # Rates per 90: recent weighted, pulled toward the position average.
    played = [r for r in rows if r["minutes"] > 0]
    pw = _weights(np.array([r["gw"] for r in played], dtype=float), now_gw) if played else np.array([])
    m = np.array([r["minutes"] for r in played], dtype=float) if played else np.array([])
    m90 = (pw * m).sum() / 90
    kr = PRIOR_N["rate"]

    def rate(key: str, prior_key: str) -> float:
        v = np.array([r[key] for r in played], dtype=float) if played else np.array([])
        return float(((pw * v).sum() + kr * prior[prior_key]) / (m90 + kr))

    xg90, xa90 = rate("xg", "xg90"), rate("xa", "xa90")
    saves90, yc90 = rate("saves", "saves90"), rate("yellow", "yc90")
    ev = np.array([r["bps"] - _event_bps(h.pos, r) for r in played], dtype=float) if played else np.array([])
    kb = PRIOR_N["bonus"]
    bps90 = float(((pw * ev).sum() + kb * prior["bps90"]) / (m90 + kb))
    if h.pos in DC_THR:
        full = [(wi, r) for wi, r in zip(pw, played) if r["minutes"] >= 60]
        hits = sum(wi * (r["dc"] >= DC_THR[h.pos]) for wi, r in full)
        n = sum(wi for wi, _ in full)
        kd = PRIOR_N["dc"]
        dc_rate = float((hits + kd * prior["dc_rate"]) / (n + kd))
    else:
        dc_rate = 0.0
    return Params(float(p_start), float(p_sub), float(p60), mins_short, mins_sub, xg90, xa90, dc_rate,
                  saves90, yc90, bps90, float(W))


@dataclass
class Fixture:
    id: int
    gw: int
    team_h: int
    team_a: int
    xg_h: float
    xg_a: float
    xg_h_sd: float = 0.15   # spread of the team's expected goals (from MiPred's 80% range)
    xg_a_sd: float = 0.15


@dataclass
class Squadlet:
    """The players of one team considered for one match."""
    ids: list[int]
    pos: list[str]
    params: list[Params]
    avail: np.ndarray     # chance each is available for this match (FPL flag / status)


def _team_shares(sq: Squadlet) -> tuple[np.ndarray, np.ndarray]:
    """Each player's share of his team's xG and xA when on the pitch: rate / team rate per 90."""
    xg = np.array([p.xg90 for p in sq.params])
    xa = np.array([p.xa90 for p in sq.params])
    return xg, xa


def simulate_match(fx: Fixture, home: Squadlet, away: Squadlet, rng: np.random.Generator, n: int = N_SIMS) -> dict[int, np.ndarray]:
    """Returns {player_id: (n, k) array of [points, minutes, goals, assists, cs, dc, bonus]} for this match."""
    sides = []
    for sq, lam, sd in ((home, fx.xg_h, fx.xg_h_sd), (away, fx.xg_a, fx.xg_a_sd)):
        P = len(sq.ids)
        p_start = np.array([p.p_start for p in sq.params]) * sq.avail
        p_sub = np.array([p.p_sub for p in sq.params]) * sq.avail
        u = rng.random((n, P))
        start = u < p_start
        sub = (~start) & (rng.random((n, P)) < p_sub)
        full = start & (rng.random((n, P)) < np.array([p.p60_start for p in sq.params]))
        mins = np.where(full, 90.0, 0.0)
        mins = np.where(start & ~full, np.array([p.mins_start_short for p in sq.params]), mins)
        mins = np.where(sub, np.array([p.mins_sub for p in sq.params]), mins)
        # Team goals: expected goals vary between runs within MiPred's range.
        lam_s = np.maximum(0.05, lam * np.exp(rng.normal(0, sd, n) - sd * sd / 2))
        sides.append({"sq": sq, "mins": mins, "start": start, "lam": lam_s, "goals": rng.poisson(lam_s)})

    out: dict[int, np.ndarray] = {}
    for si, s in enumerate(sides):
        opp = sides[1 - si]
        sq, mins = s["sq"], s["mins"]
        P = len(sq.ids)
        on = mins / 90.0
        xg, xa = _team_shares(sq)
        # Goals scored by this team -> players, in proportion to xG share x time on the pitch.
        gw_ = xg[None, :] * on
        tot = gw_.sum(1, keepdims=True)
        probs = np.divide(gw_, tot, out=np.zeros_like(gw_), where=tot > 0)
        max_g = int(s["goals"].max()) if s["goals"].size else 0
        goals = np.zeros((len(mins), P))
        assists = np.zeros((len(mins), P))
        aw = xa[None, :] * on
        cum = probs.cumsum(1)
        for g in range(max_g):
            has = s["goals"] > g
            if not has.any():
                break
            r = rng.random(len(mins))[:, None]
            scorer = (r < cum).argmax(1)
            valid = has & (tot[:, 0] > 0)
            goals[np.arange(len(mins))[valid], scorer[valid]] += 1
            # Assist: someone other than the scorer, weighted by xA share x time on.
            a_w = aw.copy()
            a_w[np.arange(len(mins)), scorer] = 0
            at = a_w.sum(1, keepdims=True)
            a_p = np.divide(a_w, at, out=np.zeros_like(a_w), where=at > 0).cumsum(1)
            ra = rng.random(len(mins))[:, None]
            assister = (ra < a_p).argmax(1)
            gets = valid & (rng.random(len(mins)) < ASSIST_RATE) & (at[:, 0] > 0)
            assists[np.arange(len(mins))[gets], assister[gets]] += 1
        # Goals conceded while on the pitch: each opposition goal lands while he is on with chance mins/90.
        conceded = rng.binomial(opp["goals"][:, None].repeat(P, 1), np.clip(on, 0, 1))
        cs = (mins >= 60) & (conceded == 0)
        pos = sq.pos
        pts = np.where(mins >= 60, 2.0, np.where(mins > 0, 1.0, 0.0))
        bps = np.zeros_like(pts)
        dc = np.zeros_like(pts, dtype=bool)
        opp_scale = opp["lam"] / 1.35  # busier keepers against stronger attacks
        for j, (p, pp) in enumerate(zip(pos, sq.params)):
            pts[:, j] += goals[:, j] * GOAL_PTS[p] + assists[:, j] * 3 + cs[:, j] * CS_PTS[p]
            if p in GC_PER_POINT:
                pts[:, j] -= conceded[:, j] // GC_PER_POINT[p]
            saves = np.zeros(len(mins))
            if p == "GKP":
                saves = rng.poisson(pp.saves90 * on[:, j] * opp_scale)
                pts[:, j] += saves // 3
            if p in DC_THR:
                # DC chance for a full match; shorter spells scaled by time on.
                pr = np.where(mins[:, j] >= 60, pp.dc_rate, pp.dc_rate * 0.35 * on[:, j])
                dc[:, j] = rng.random(len(mins)) < pr
                pts[:, j] += dc[:, j] * 2
            yc = rng.random(len(mins)) < pp.yc90 * on[:, j]
            red = rng.random(len(mins)) < 0.0025 * on[:, j]
            pts[:, j] -= yc * 1 + red * 3
            bps[:, j] = np.where(mins[:, j] > 0, pp.bps90 * on[:, j] + goals[:, j] * BPS_GOAL[p]
                                 + assists[:, j] * BPS_ASSIST + cs[:, j] * BPS_CS[p] + saves * (BPS_SAVE if p == "GKP" else 0)
                                 + rng.normal(0, 3, len(mins)), -1e9)
        s.update({"pts": pts, "bps": bps, "goals_p": goals, "assists_p": assists, "cs": cs, "dc": dc})

    # Bonus: rank the proxy across both teams; top three get 3, 2, 1.
    all_bps = np.concatenate([sides[0]["bps"], sides[1]["bps"]], axis=1)
    order = np.argsort(-all_bps, axis=1)[:, :3]
    bonus = np.zeros_like(all_bps)
    rows = np.arange(all_bps.shape[0])
    for rank, b in enumerate((3, 2, 1)):
        bonus[rows, order[:, rank]] = b
    bonus[all_bps < -1e8] = 0
    P0 = sides[0]["bps"].shape[1]
    for si, s in enumerate(sides):
        b = bonus[:, :P0] if si == 0 else bonus[:, P0:]
        s["pts"] = s["pts"] + b
        for j, pid in enumerate(s["sq"].ids):
            out[pid] = np.stack([s["pts"][:, j], s["mins"][:, j], s["goals_p"][:, j], s["assists_p"][:, j],
                                 s["cs"][:, j], s["dc"][:, j], b[:, j]], axis=1)
    return out


def summarise(arr: np.ndarray) -> dict:
    """arr: (n, 7) summed over a Gameweek's matches."""
    pts, mins, goals, assists, cs, dc, bonus = (arr[:, i] for i in range(7))
    return {
        "p_play": float((mins > 0).mean()), "p_60": float((mins >= 60).mean()), "x_mins": float(mins.mean()),
        "p_goal": float((goals > 0).mean()), "p_assist": float((assists > 0).mean()),
        "p_cs": float((cs > 0).mean()), "p_dc": float((dc > 0).mean()), "p_bonus": float((bonus > 0).mean()),
        "xg_sim": float(goals.mean()), "xa_sim": float(assists.mean()),
        "xpts": float(pts.mean()), "p10": int(np.percentile(pts, 10)), "p50": int(np.percentile(pts, 50)),
        "p90": int(np.percentile(pts, 90)), "p_return": float((pts >= 4).mean()), "p_haul": float((pts >= 10).mean()),
    }


def project_gameweek(gw: int, fixtures: list[Fixture], hists: dict[int, PlayerHist], params: dict[int, Params],
                     avail: dict[int, float], rng: np.random.Generator, n: int = N_SIMS,
                     min_p: float = 0.02) -> dict[int, dict]:
    """Projections for every player whose team plays in Gameweek gw. avail: player -> chance available."""
    by_team: dict[int, list[int]] = {}
    for pid, h in hists.items():
        if pid in params and avail.get(pid, 1.0) > 0 and params[pid].p_start + params[pid].p_sub > min_p:
            by_team.setdefault(h.team, []).append(pid)
    acc: dict[int, np.ndarray] = {}
    nm: dict[int, int] = {}
    for fx in fixtures:
        if fx.gw != gw:
            continue
        sq = []
        for t in (fx.team_h, fx.team_a):
            ids = by_team.get(t, [])
            sq.append(Squadlet(ids, [hists[i].pos for i in ids], [params[i] for i in ids],
                               np.array([avail.get(i, 1.0) for i in ids])))
        if not sq[0].ids or not sq[1].ids:
            continue
        res = simulate_match(fx, sq[0], sq[1], rng, n)
        for pid, a in res.items():
            acc[pid] = acc[pid] + a if pid in acc else a
            nm[pid] = nm.get(pid, 0) + 1
    out = {}
    for pid, a in acc.items():
        s = summarise(a)
        s["n_matches"] = nm[pid]
        s["p_start"] = float(1 - (1 - params[pid].p_start * avail.get(pid, 1.0)) ** nm[pid])
        out[pid] = s
    return out
