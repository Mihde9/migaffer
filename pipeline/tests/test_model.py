"""Sanity checks for the mg1 Monte Carlo."""
import numpy as np

from migaffer.model import Fixture, Params, PlayerHist, Squadlet, fit_params, position_priors, project_gameweek, simulate_match


def _p(xg=0.3, xa=0.15, start=0.95):
    return Params(p_start=start, p_sub=0.5, p60_start=0.9, mins_start_short=50, mins_sub=20, xg90=xg, xa90=xa,
                  dc_rate=0.3, saves90=3.0, yc90=0.1, bps90=12, n_obs=5)


def _side(base):
    pos = ["GKP"] + ["DEF"] * 4 + ["MID"] * 4 + ["FWD"] * 2
    ids = list(range(base, base + 11))
    params = [_p(0.02, 0.02)] + [_p(0.05, 0.05)] * 4 + [_p(0.25, 0.2)] * 4 + [_p(0.5, 0.1)] * 2
    return Squadlet(ids, pos, params, np.ones(11))


def test_goals_add_up_to_team_expected_goals():
    fx = Fixture(1, 1, 1, 2, xg_h=1.8, xg_a=0.9, xg_h_sd=0.01, xg_a_sd=0.01)
    res = simulate_match(fx, _side(100), _side(200), np.random.default_rng(1), n=20000)
    home_goals = sum(res[i][:, 2].mean() for i in range(100, 111))
    away_goals = sum(res[i][:, 2].mean() for i in range(200, 211))
    assert abs(home_goals - 1.8) < 0.08 and abs(away_goals - 0.9) < 0.06
    # Exactly 3, 2 and 1 bonus points are handed out in every simulated match.
    total_bonus = sum(res[i][:, 6] for i in [*range(100, 111), *range(200, 211)])
    assert (total_bonus == 6).all()


def test_clean_sheet_tracks_opponent_strength():
    weak = Fixture(1, 1, 1, 2, xg_h=1.5, xg_a=0.4, xg_h_sd=0.01, xg_a_sd=0.01)
    strong = Fixture(1, 1, 1, 2, xg_h=1.5, xg_a=2.2, xg_h_sd=0.01, xg_a_sd=0.01)
    rng = np.random.default_rng(2)
    cs_weak = simulate_match(weak, _side(100), _side(200), rng, 20000)[101][:, 4].mean()
    cs_strong = simulate_match(strong, _side(100), _side(200), rng, 20000)[101][:, 4].mean()
    assert cs_weak > 0.5 > cs_strong


def test_regular_starter_gets_high_chance_to_play_and_blank_gets_nothing():
    rows = [{"gw": g, "minutes": 90, "start": 1, "goals": 0, "assists": 0, "xg": 0.4, "xa": 0.1, "bps": 15, "saves": 0,
             "dc": 3, "yellow": 0, "red": 0, "clean_sheets": 0, "team_matches": 1} for g in range(1, 11)]
    h = PlayerHist(7, "FWD", 1, rows)
    priors = position_priors([h], 11)
    pr = fit_params(h, 11, priors["FWD"])
    assert pr.p_start > 0.93  # keeps a little room for surprise rotation
    others = {i: PlayerHist(i, "MID", 1 if i < 20 else 2, rows) for i in range(8, 30)}
    hists = {7: h, **others}
    params = {i: fit_params(x, 11, priors["FWD"] if x.pos == "FWD" else position_priors([x], 11)["MID"]) for i, x in hists.items()}
    fxs = [Fixture(1, 11, 1, 2, 1.4, 1.2)]
    out = project_gameweek(11, fxs, hists, params, {}, np.random.default_rng(3), 4000)
    assert out[7]["p_play"] > 0.9 and 0 < out[7]["xpts"] < 15
    assert out[7]["p10"] <= out[7]["p50"] <= out[7]["p90"]
    assert project_gameweek(12, fxs, hists, params, {}, np.random.default_rng(3), 1000) == {}  # blank Gameweek
