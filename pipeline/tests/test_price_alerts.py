from migaffer.price_alerts import build_alerts


def _p(pid, name, pct, cost=60):
    return {"id": pid, "web_name": name, "now_cost": cost, "price_change_projections": [{"offset": 0, "projected_percent": str(pct)}]}


def test_alerts_only_for_planned_moves():
    players = {1: _p(1, "Out", -95), 2: _p(2, "In", 120), 3: _p(3, "Owned", -150), 4: _p(4, "Later", 85), 5: _p(5, "Sell later", -10)}
    plan = {"gw": 13, "moves": [{"out": 1, "in": 2}], "later": [{"gw": 14, "moves": [{"out": 5, "in": 4}]}]}
    items = build_alerts(plan, players, owned={1, 3, 5}, made=set())
    kinds = {(x["kind"], x["name"]) for x in items}
    assert kinds == {("fall", "Out"), ("rise", "In"), ("rise", "Later")}   # Owned (no planned move) is not alerted


def test_no_alert_once_move_is_made_or_without_plan():
    players = {1: _p(1, "Out", -95), 2: _p(2, "In", 120)}
    plan = {"gw": 13, "moves": [{"out": 1, "in": 2}], "later": []}
    assert build_alerts(plan, players, owned={1}, made={(1, 2)}) == []
    assert build_alerts(None, players, owned={1}, made=set()) == []
