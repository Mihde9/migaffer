"""Daily projections: Supabase data -> mg1 model -> fpl.projections (next 6 Gameweeks), plus the accuracy
record for finished Gameweeks. Safe to run twice; Gameweeks whose deadline has passed are never rewritten,
so the accuracy check always uses what was projected before the deadline.

  python -m migaffer.project [--dry-run]
"""
from __future__ import annotations

import math
import sys
from datetime import datetime, timezone

import numpy as np

from .model import N_SIMS, Fixture, PlayerHist, fit_params, position_priors, project_gameweek
from .supa import Supa

HORIZON = 8   # covers the first-half chip deadline (GW19) from GW12 on
LATER_AVAIL = {"a": 1.0, "d": 0.8, "i": 0.4, "s": 0.6, "u": 0.0, "n": 0.0}
NEXT_AVAIL = {"a": 1.0, "d": 0.5, "i": 0.0, "s": 0.0, "u": 0.0, "n": 0.0}


def _all(db: Supa, table: str, select: str, extra: str = "", page: int = 1000) -> list[dict]:
    out, start = [], 0
    while True:
        rows = db.select(table, f"select={select}{extra}&limit={page}&offset={start}")
        out += rows
        if len(rows) < page:
            return out
        start += page


def build_hists(players: list[dict], pgw: list[dict], fixtures: list[dict]) -> dict[int, PlayerHist]:
    """One row per team Gameweek for each player (0 minutes when he didn't feature)."""
    team_gws: dict[int, dict[int, int]] = {}
    for f in fixtures:
        if f["finished"] and f["event"]:
            for t in (f["team_h"], f["team_a"]):
                team_gws.setdefault(t, {}).setdefault(f["event"], 0)
                team_gws[t][f["event"]] += 1
    by_p: dict[int, dict[int, dict]] = {}
    for r in pgw:
        by_p.setdefault(r["player_id"], {})[r["gw"]] = r
    hists = {}
    for p in players:
        rows = []
        mine = by_p.get(p["id"], {})
        for gw, n in sorted(team_gws.get(p["team"], {}).items()):
            r = mine.get(gw)
            if r:
                rows.append({"gw": gw, "minutes": float(r["minutes"]), "start": int(r["starts"] > 0), "goals": r["goals"],
                             "assists": r["assists"], "xg": float(r["xg"] or 0), "xa": float(r["xa"] or 0), "bps": r["bps"],
                             "saves": r["saves"], "dc": r["dc"] / max(1, r["n_matches"]), "yellow": r["yellow"], "red": r["red"],
                             "clean_sheets": r["clean_sheets"], "team_matches": n, "points": r["points"]})
            else:
                rows.append({"gw": gw, "minutes": 0.0, "start": 0, "goals": 0, "assists": 0, "xg": 0.0, "xa": 0.0, "bps": 0,
                             "saves": 0, "dc": 0, "yellow": 0, "red": 0, "clean_sheets": 0, "team_matches": n, "points": 0})
        hists[p["id"]] = PlayerHist(p["id"], p["pos"], p["team"], rows)
    return hists


def fallback_rates(fixtures: list[dict]) -> tuple[dict, dict, float, float]:
    """Simple attack/defence strengths from this season's scores (used only if MiPred has no row)."""
    done = [f for f in fixtures if f["finished"] and f["team_h_score"] is not None]
    hg = np.mean([f["team_h_score"] for f in done]) if done else 1.5
    ag = np.mean([f["team_a_score"] for f in done]) if done else 1.2
    att, dfn = {}, {}
    for t in {f["team_h"] for f in fixtures} | {f["team_a"] for f in fixtures}:
        gf = sum(f["team_h_score"] for f in done if f["team_h"] == t) + sum(f["team_a_score"] for f in done if f["team_a"] == t)
        ga = sum(f["team_a_score"] for f in done if f["team_h"] == t) + sum(f["team_h_score"] for f in done if f["team_a"] == t)
        n = sum(1 for f in done if t in (f["team_h"], f["team_a"]))
        avg = (hg + ag) / 2
        att[t] = (gf + 6 * avg) / ((n + 6) * avg)
        dfn[t] = (ga + 6 * avg) / ((n + 6) * avg)
    return att, dfn, float(hg), float(ag)


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    dry = "--dry-run" in argv
    db = Supa()
    run = None if dry else db.insert("job_runs", {"job": "project"})
    try:
        events = db.select("events", "select=id,deadline_utc,finished,data_checked&order=id")
        now = datetime.now(timezone.utc)
        future = [e["id"] for e in events if datetime.fromisoformat(e["deadline_utc"].replace("Z", "+00:00")) > now][:HORIZON]
        if not future:
            print("project: season over")
            return 0
        next_gw = future[0]
        players = _all(db, "players", "id,team,pos,status,chance_next,ep_next")
        fixtures = _all(db, "fixtures", "id,event,team_h,team_a,finished,team_h_score,team_a_score")
        pgw = _all(db, "player_gw", "*")
        try:
            mm = {r["fixture_id"]: r for r in _all(db, "match_model", "*")}
        except Exception:  # MiPred hasn't written any yet (or the table isn't there): use the fallback rates
            mm = {}
        hists = build_hists(players, pgw, fixtures)
        priors = position_priors(list(hists.values()), next_gw)
        params = {pid: fit_params(h, next_gw, priors[h.pos]) for pid, h in hists.items()}
        att, dfn, hg, ag = fallback_rates(fixtures)

        fx_objs, used_mipred = [], 0
        for f in fixtures:
            if f["event"] not in future or f["finished"]:
                continue
            m = mm.get(f["id"])
            if m:
                used_mipred += 1
                sd = lambda lo, hi, x: max(0.05, (math.log(float(hi)) - math.log(float(lo))) / 2.56) if lo and hi else 0.15  # noqa: E731
                fx_objs.append(Fixture(f["id"], f["event"], f["team_h"], f["team_a"], float(m["xg_h"]), float(m["xg_a"]),
                                       sd(m["xg_h_lo"], m["xg_h_hi"], 0), sd(m["xg_a_lo"], m["xg_a_hi"], 0)))
            else:
                fx_objs.append(Fixture(f["id"], f["event"], f["team_h"], f["team_a"],
                                       hg * att[f["team_h"]] * dfn[f["team_a"]], ag * att[f["team_a"]] * dfn[f["team_h"]], 0.25, 0.25))

        # Your recorded verdicts (after Claude checks the team news) override FPL's flag for that Gameweek.
        try:
            verdicts = {(v["player_id"], v["gw"]): v["verdict"] for v in db.select("verdicts", f"select=player_id,gw,verdict&gw=gte.{next_gw}")}
        except Exception:  # table not created yet (migration 0006)
            verdicts = {}
        VERDICT_PLAY = {"fit": 0.95, "doubt": 0.5, "out": 0.0}

        rng = np.random.default_rng(int(now.strftime("%Y%m%d")))
        rows = []
        made = now.isoformat()
        for gw in future:
            avail = {}
            for p in players:
                if gw == next_gw:
                    avail[p["id"]] = p["chance_next"] / 100 if p["chance_next"] is not None else NEXT_AVAIL.get(p["status"], 1.0)
                else:
                    avail[p["id"]] = LATER_AVAIL.get(p["status"], 1.0)
                v = verdicts.get((p["id"], gw))
                if v:
                    avail[p["id"]] = max(avail[p["id"]], VERDICT_PLAY[v]) if v == "fit" else VERDICT_PLAY[v]
            proj = project_gameweek(gw, fx_objs, hists, params, avail, rng, N_SIMS)
            for pid, s in proj.items():
                rows.append({"player_id": pid, "gw": gw, "n_matches": s["n_matches"],
                             "p_play": round(s["p_play"], 3), "p_start": round(s["p_start"], 3), "p_60": round(s["p_60"], 3),
                             "x_mins": round(s["x_mins"], 1), "p_goal": round(s["p_goal"], 3), "p_assist": round(s["p_assist"], 3),
                             "p_cs": round(s["p_cs"], 3), "p_dc": round(s["p_dc"], 3), "p_bonus": round(s["p_bonus"], 3),
                             "xg": round(s["xg_sim"], 3), "xa": round(s["xa_sim"], 3), "xpts": round(s["xpts"], 2),
                             "p10": s["p10"], "p50": s["p50"], "p90": s["p90"],
                             "p_return": round(s["p_return"], 3), "p_haul": round(s["p_haul"], 3), "model": "mg1", "made_at": made})
        top = sorted((r for r in rows if r["gw"] == next_gw), key=lambda r: -r["xpts"])[:5]
        print(f"project: {len(rows)} rows for GW{future[0]}-GW{future[-1]}; {used_mipred}/{len(fx_objs)} fixtures from MiPred")
        print("  top GW%d: %s" % (next_gw, ", ".join(f"{r['player_id']}={r['xpts']}" for r in top)))
        if dry:
            if "--out" in argv:  # dry run that writes the rows to a file (used for the demo preview)
                import json
                from pathlib import Path
                Path(argv[argv.index("--out") + 1]).write_text(json.dumps(rows))
            return 0
        db.upsert("projections", rows, on_conflict="player_id,gw")
        # FPL's own expected points before the deadline: the fair benchmark for this season.
        db.set_meta(f"fpl_ep_gw{next_gw}", {str(p["id"]): float(p["ep_next"] or 0) for p in players})
        acc = update_accuracy(db, events, players)
        try:
            db.s.post(db.url + "rpc/prune_projections", headers=db.h, data="{}", timeout=30)
        except Exception:  # pruning is housekeeping; never fail the job for it
            pass
        detail = {"rows": len(rows), "from_mipred": used_mipred, "fixtures": len(fx_objs), "accuracy_gws": acc}
        db.update("job_runs", f"id=eq.{run['id']}", {"finished_at": datetime.now(timezone.utc).isoformat(), "ok": True, "detail": detail})
        db.set_meta("last_projection", {"at": made, **detail, "next_gw": next_gw})
        return 0
    except Exception as e:
        if run:
            db.update("job_runs", f"id=eq.{run['id']}", {"finished_at": datetime.now(timezone.utc).isoformat(), "ok": False,
                                                        "detail": {"error": str(e)[:500]}})
        raise


def update_accuracy(db: Supa, events: list[dict], players: list[dict]) -> list[int]:
    """Score every finished, final Gameweek we projected but haven't scored yet (catches up after missed runs)."""
    have = {r["gw"] for r in db.select("accuracy", "select=gw&model=eq.mg1")}
    done = []
    for e in events:
        gw = e["id"]
        if not (e["finished"] and e["data_checked"]) or gw in have:
            continue
        proj = {r["player_id"]: r for r in db.select("projections", f"select=player_id,xpts,p_return,p_play&gw=eq.{gw}&limit=2000")}
        if not proj:
            continue
        actual = {r["player_id"]: r for r in db.select("player_gw", f"select=player_id,points,minutes&gw=eq.{gw}&limit=2000")}
        keys = sorted({p for p, a in actual.items() if a["minutes"] > 0} | {p for p, r in proj.items() if float(r["p_play"]) >= 0.5})
        act = {p: float(actual.get(p, {}).get("points", 0)) for p in keys}
        from .backtest import evaluate
        rows = [{"gw": gw, "model": "mg1", **_acc(evaluate({p: float(r["xpts"]) for p, r in proj.items()}, act, keys,
                                                          {p: float(r["p_return"]) for p, r in proj.items()}))}]
        ep = db.select("meta", f"select=value&key=eq.fpl_ep_gw{gw}")
        if ep:
            rows.append({"gw": gw, "model": "fpl_ep", **_acc(evaluate({int(k): v for k, v in ep[0]["value"].items()}, act, keys))})
        db.upsert("accuracy", rows, on_conflict="gw,model")
        done.append(gw)
    return done


def _acc(r: dict) -> dict:
    return {"n_players": r["n"], "mae": round(r["mae"], 3), "rmse": round(r["rmse"], 3), "corr": round(r["corr"], 3),
            "top_hits": round(r["top20_return"], 3), "calib": r.get("calibration")}


if __name__ == "__main__":
    sys.exit(main())
