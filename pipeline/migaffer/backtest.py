"""Walk-forward backtest of the mg1 model on last season (2025/26).

For each Gameweek g the model only sees matches before g, and MiPred's match numbers fitted on matches
before g's first kickoff (pipeline/data/hist/2025-26/mipred_matches.csv, from `mipred.fpl_export --backtest`).
Compared with two simple benchmarks:
  form    average points over the player's last 4 team matches
  fpl_ep  FPL's own expected points for that Gameweek (the `xP` column of the public vaastav dataset)

  python -m migaffer.backtest [--sims 2000] [--from 5]

Writes reports/backtest_2025-26.json and .md. Note: last season's availability flags aren't in the dataset,
so mg1 runs without them here (FPL's xP had them), which makes this a harder test for mg1 than live use.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path

import numpy as np

from .model import Fixture, PlayerHist, fit_params, position_priors, project_gameweek

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "hist" / "2025-26"
REPORTS = ROOT.parent / "reports"
POSMAP = {"GK": "GKP", "GKP": "GKP", "DEF": "DEF", "MID": "MID", "FWD": "FWD", "AM": "MID"}


def load_season() -> tuple[dict[int, PlayerHist], dict[tuple[int, int], dict], list[Fixture]]:
    teams = {r["name"]: int(r["id"]) for r in csv.DictReader((DATA / "teams.csv").open(encoding="utf-8"))}
    hists: dict[int, PlayerHist] = {}
    actual: dict[tuple[int, int], dict] = {}
    rows = list(csv.DictReader((DATA / "merged_gw.csv").open(encoding="utf-8")))
    rows.sort(key=lambda r: (int(r["GW"]), r["kickoff_time"]))
    for r in rows:
        pid, gw = int(r["element"]), int(r["GW"])
        pos = POSMAP.get(r["position"], "MID")
        team = teams.get(r["team"])
        if team is None:
            continue
        h = hists.setdefault(pid, PlayerHist(pid, pos, team))
        h.team, h.pos = team, pos
        f = lambda k: float(r.get(k) or 0)  # noqa: E731
        h.rows.append({"gw": gw, "minutes": f("minutes"), "start": int(f("starts") > 0), "goals": f("goals_scored"),
                       "assists": f("assists"), "xg": f("expected_goals"), "xa": f("expected_assists"),
                       "bps": f("bps"), "saves": f("saves"), "dc": f("defensive_contribution"),
                       "yellow": f("yellow_cards"), "red": f("red_cards"), "clean_sheets": f("clean_sheets"),
                       "team_matches": 1, "points": f("total_points"), "xP": f("xP")})
        a = actual.setdefault((pid, gw), {"points": 0.0, "minutes": 0.0, "xP": 0.0})
        a["points"] += f("total_points"); a["minutes"] += f("minutes"); a["xP"] += f("xP")
    fixtures = []
    for r in csv.DictReader((DATA / "mipred_matches.csv").open(encoding="utf-8")):
        sd = lambda lo, hi: max(0.05, (math.log(float(hi)) - math.log(float(lo))) / 2.56)  # noqa: E731
        fixtures.append(Fixture(int(r["fixture_id"]), int(r["event"]), int(r["team_h"]), int(r["team_a"]),
                                float(r["xg_h"]), float(r["xg_a"]), sd(r["xg_h_lo"], r["xg_h_hi"]), sd(r["xg_a_lo"], r["xg_a_hi"])))
    return hists, actual, fixtures


def spearman(a: np.ndarray, b: np.ndarray) -> float:
    ra, rb = a.argsort().argsort().astype(float), b.argsort().argsort().astype(float)
    return float(np.corrcoef(ra, rb)[0, 1])


def evaluate(pred: dict[int, float], act: dict[int, float], keys: list[int], p_ret: dict[int, float] | None = None) -> dict:
    y = np.array([act.get(k, 0.0) for k in keys])
    x = np.array([pred.get(k, 0.0) for k in keys])
    top = sorted(keys, key=lambda k: -pred.get(k, 0.0))[:20]
    out = {"n": len(keys), "mae": float(np.abs(x - y).mean()), "rmse": float(np.sqrt(((x - y) ** 2).mean())),
           "corr": spearman(x, y), "top20_return": float(np.mean([act.get(k, 0) >= 4 for k in top])),
           "bias": float((x - y).mean())}
    if p_ret:
        bins = [0, .1, .2, .3, .4, .5, .6, .8, 1.01]
        cal = []
        for lo, hi in zip(bins[:-1], bins[1:]):
            ks = [k for k in keys if lo <= p_ret.get(k, 0) < hi]
            if ks:
                cal.append({"bin": f"{lo:.0%}-{min(hi, 1):.0%}", "n": len(ks),
                            "predicted": float(np.mean([p_ret.get(k, 0) for k in ks])),
                            "actual": float(np.mean([act.get(k, 0) >= 4 for k in ks]))})
        out["calibration"] = cal
    return out


def run(sims: int = 2000, start_gw: int = 5) -> dict:
    hists, actual, fixtures = load_season()
    rng = np.random.default_rng(7)
    per_gw = []
    records: list[dict] = []   # one row per judged player-Gameweek, for the segment tables
    for gw in range(start_gw, 39):
        priors = position_priors(list(hists.values()), gw)
        live = {pid: PlayerHist(h.id, h.pos, _team_at(h, gw), [r for r in h.rows if r["gw"] < gw]) for pid, h in hists.items()}
        live = {pid: h for pid, h in live.items() if h.rows}
        params = {pid: fit_params(h, gw, priors[h.pos]) for pid, h in live.items()}
        proj = project_gameweek(gw, [f for f in fixtures if f.gw == gw], live, params, {}, rng, sims)
        act = {pid: a["points"] for (pid, g), a in actual.items() if g == gw}
        mins = {pid: a["minutes"] for (pid, g), a in actual.items() if g == gw}
        xp = {pid: a["xP"] for (pid, g), a in actual.items() if g == gw}
        form = {pid: float(np.mean([r["points"] for r in h.rows[-4:]])) for pid, h in live.items()}
        ppm = {pid: float(np.mean([r["points"] for r in h.rows])) for pid, h in live.items()}
        # Judge everyone who actually played, plus anyone a model expected to play.
        keys = sorted({p for p, m in mins.items() if m > 0} | {p for p, s in proj.items() if s["p_play"] >= 0.5})
        res = {"gw": gw,
               "mg1": evaluate({p: s["xpts"] for p, s in proj.items()}, act, keys, {p: s["p_return"] for p, s in proj.items()}),
               "form": evaluate(form, act, keys),
               "season_ppm": evaluate(ppm, act, keys),
               "fpl_ep": evaluate(xp, act, keys)}
        # Minutes: did players we gave a high chance of playing actually play?
        pp = [(proj[p]["p_play"], mins.get(p, 0) > 0) for p in keys if p in proj]
        res["mg1"]["play_brier"] = float(np.mean([(a - b) ** 2 for a, b in pp])) if pp else None
        per_gw.append(res)
        for p in keys:
            if p in live:
                records.append({"gw": gw, "pos": live[p].pos, "mins": mins.get(p, 0), "act": float(act.get(p, 0)),
                                "mg1": float(proj[p]["xpts"]) if p in proj else 0.0, "form": form.get(p, 0.0), "ppm": ppm.get(p, 0.0)})
        print(f"GW{gw}: mg1 MAE {res['mg1']['mae']:.2f} | form {res['form']['mae']:.2f} | FPL xP {res['fpl_ep']['mae']:.2f}"
              f" | corr {res['mg1']['corr']:.2f}/{res['form']['corr']:.2f}/{res['fpl_ep']['corr']:.2f}")
    summary = {}
    for m in ("mg1", "form", "season_ppm", "fpl_ep"):
        summary[m] = {k: float(np.mean([g[m][k] for g in per_gw])) for k in ("mae", "rmse", "corr", "top20_return", "bias")}
    cal: dict[str, list] = {}
    for g in per_gw:
        for c in g["mg1"].get("calibration", []):
            cal.setdefault(c["bin"], []).append(c)
    summary["mg1"]["calibration"] = [{"bin": b, "n": sum(c["n"] for c in cs),
                                      "predicted": sum(c["predicted"] * c["n"] for c in cs) / sum(c["n"] for c in cs),
                                      "actual": sum(c["actual"] * c["n"] for c in cs) / sum(c["n"] for c in cs)}
                                     for b, cs in cal.items()]
    summary["mg1"]["play_brier"] = float(np.mean([g["mg1"]["play_brier"] for g in per_gw if g["mg1"]["play_brier"] is not None]))
    wins = {m: sum(g["mg1"]["mae"] < g[m]["mae"] for g in per_gw) for m in ("form", "fpl_ep")}
    report = {"season": "2025-26", "gws": [start_gw, 38], "sims": sims, "summary": summary,
              "mg1_beats_by_mae": wins, "segments": segments(records), "per_gw": per_gw}
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "backtest_2025-26.json").write_text(json.dumps(report, indent=1))
    (REPORTS / "backtest_2025-26.md").write_text(markdown(report), encoding="utf-8")
    return report


MODELS = ("mg1", "form", "ppm")


def _seg(rows: list[dict]) -> dict:
    """Pooled errors over a set of player-Gameweeks (not an average of weekly averages)."""
    if not rows:
        return {"n": 0}
    y = np.array([r["act"] for r in rows])
    out = {"n": len(rows)}
    for m in MODELS:
        x = np.array([r[m] for r in rows])
        out[m] = {"mae": float(np.abs(x - y).mean()), "rmse": float(np.sqrt(((x - y) ** 2).mean())),
                  "corr": spearman(x, y) if len(rows) > 2 else 0.0}
    return out


def segments(records: list[dict]) -> dict:
    """Where mg1 wins or lags: players who actually played, each position, and captain picks."""
    seg = {"all": _seg(records), "played": _seg([r for r in records if r["mins"] > 0])}
    for pos in ("GKP", "DEF", "MID", "FWD"):
        seg[pos] = _seg([r for r in records if r["pos"] == pos])
        seg[f"{pos}_played"] = _seg([r for r in records if r["pos"] == pos and r["mins"] > 0])
    # Captaincy: each model's top pick per Gameweek, and the actual points it scored (doubled as captain).
    cap = {}
    for m in MODELS:
        pts = []
        for gw in sorted({r["gw"] for r in records}):
            wk = [r for r in records if r["gw"] == gw]
            pts.append(max(wk, key=lambda r: r[m])["act"] * 2)
        best = [max(r["act"] for r in records if r["gw"] == gw) * 2 for gw in sorted({r["gw"] for r in records})]
        cap[m] = {"avg_captain_pts": float(np.mean(pts)), "best_possible": float(np.mean(best))}
    # The 10 highest-projected players each week by mg1: how good are its numbers for the players you'd captain?
    top = []
    for gw in sorted({r["gw"] for r in records}):
        top += sorted([r for r in records if r["gw"] == gw], key=lambda r: -r["mg1"])[:10]
    seg["mg1_top10"] = _seg(top)
    seg["captain"] = cap
    return seg


def _team_at(h: PlayerHist, gw: int) -> int:
    before = [r for r in h.rows if r["gw"] < gw]
    return h.team if not before else _row_team(h, before[-1])


def _row_team(h: PlayerHist, _row: dict) -> int:
    return h.team  # the dataset's team column is the club at the time; latest is kept on the object


def markdown(rep: dict) -> str:
    s = rep["summary"]
    lines = [f"# Backtest: {rep['season']}, GW{rep['gws'][0]}–GW{rep['gws'][1]} (walk-forward)", "",
             "Average per Gameweek. Lower MAE/RMSE is better; higher correlation and top-20 return rate are better.", "",
             "| Model | MAE | RMSE | Rank correlation | Top-20 who returned (4+) | Bias |", "|---|---|---|---|---|---|"]
    names = {"mg1": "MiGaffer mg1", "form": "Recent form (last 4)", "season_ppm": "Season points per match",
             "fpl_ep": "FPL xP as stored in the dataset*"}
    for m in ("mg1", "form", "season_ppm", "fpl_ep"):
        r = s[m]
        lines.append(f"| {names[m]} | {r['mae']:.3f} | {r['rmse']:.3f} | {r['corr']:.3f} | {r['top20_return']:.1%} | {r['bias']:+.2f} |")
    n = rep["gws"][1] - rep["gws"][0] + 1
    lines += ["", f"mg1 had the lower MAE in {rep['mg1_beats_by_mae']['form']} of {n} Gameweeks against form and "
              f"{rep['mg1_beats_by_mae']['fpl_ep']} of {n} against FPL's expected points.", "",
              "## Is a “40% chance of a return” really 40%?", "", "| Predicted | Players | Predicted rate | Actual rate |", "|---|---|---|---|"]
    for c in s["mg1"]["calibration"]:
        lines.append(f"| {c['bin']} | {c['n']} | {c['predicted']:.1%} | {c['actual']:.1%} |")
    lines += ["", f"Chance-of-playing accuracy (Brier score, 0 = perfect, 0.25 = coin flip): {s['mg1']['play_brier']:.3f}", ""]
    sg = rep.get("segments")
    if sg:
        lines += ["## Where mg1 wins and where it lags", "",
                  "All player-Gameweeks pooled. MAE (lower is better) and rank correlation (higher is better).", "",
                  "| Group | Player-GWs | mg1 MAE | Form MAE | Season avg MAE | mg1 corr | Form corr |", "|---|---|---|---|---|---|---|"]
        label = {"all": "Everyone judged", "played": "Only players who played", "mg1_top10": "mg1's top 10 each week"}
        for k in ["all", "played", "GKP_played", "DEF_played", "MID_played", "FWD_played", "mg1_top10"]:
            g = sg.get(k, {})
            if not g.get("n"):
                continue
            name = label.get(k, k.replace("_played", " (played)"))
            lines.append(f"| {name} | {g['n']} | {g['mg1']['mae']:.2f} | {g['form']['mae']:.2f} | {g['ppm']['mae']:.2f} | "
                         f"{g['mg1']['corr']:.3f} | {g['form']['corr']:.3f} |")
        c = sg["captain"]
        lines += ["", "**Captaincy**: average captain points per Gameweek if you always captained each model's top pick "
                  f"(best possible: {c['mg1']['best_possible']:.1f}): mg1 **{c['mg1']['avg_captain_pts']:.1f}**, "
                  f"recent form {c['form']['avg_captain_pts']:.1f}, season average {c['ppm']['avg_captain_pts']:.1f}.", ""]
    lines += [
              "Note: last season's injury/suspension flags aren't in the public data, so mg1 ran without them. "
              "Live, mg1 uses the flags.", "",
              "*The dataset's FPL xP was captured after each Gameweek and appears to contain information from the "
              "matches themselves in some weeks (e.g. 12.8 expected vs 13 scored), but is badly misaligned in others. "
              "It is shown for reference only. A fair comparison with FPL's expected points starts this season: "
              "the daily job saves FPL's numbers before each deadline."]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--sims", type=int, default=2000)
    ap.add_argument("--from", dest="start", type=int, default=5)
    a = ap.parse_args()
    run(a.sims, a.start)
