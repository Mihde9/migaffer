# Backtest: 2025-26, GW5–GW38 (walk-forward)

Average per Gameweek. Lower MAE/RMSE is better; higher correlation and top-20 return rate are better.

| Model | MAE | RMSE | Rank correlation | Top-20 who returned (4+) | Bias |
|---|---|---|---|---|---|
| MiGaffer mg1 | 1.992 | 2.873 | 0.309 | 47.5% | -0.26 |
| Recent form (last 4) | 2.206 | 3.130 | 0.267 | 39.3% | -0.08 |
| Season points per match | 2.081 | 2.971 | 0.263 | 41.2% | -0.19 |
| FPL xP as stored in the dataset* | 2.364 | 3.589 | 0.087 | 39.6% | -2.05 |

mg1 had the lower MAE in 34 of 34 Gameweeks against form and 27 of 34 against FPL's expected points.

## Is a “40% chance of a return” really 40%?

| Predicted | Players | Predicted rate | Actual rate |
|---|---|---|---|
| 0%-10% | 2826 | 4.9% | 12.5% |
| 10%-20% | 3218 | 15.1% | 17.8% |
| 20%-30% | 3201 | 24.8% | 25.9% |
| 30%-40% | 1888 | 34.3% | 34.6% |
| 40%-50% | 733 | 44.0% | 45.4% |
| 50%-60% | 148 | 53.6% | 55.4% |
| 60%-80% | 53 | 70.1% | 77.4% |
| 80%-100% | 17 | 84.4% | 82.4% |

Chance-of-playing accuracy (Brier score, 0 = perfect, 0.25 = coin flip): 0.187

Note: last season's injury/suspension flags aren't in the public data, so mg1 ran without them. Live, mg1 uses the flags.

*The dataset's FPL xP was captured after each Gameweek and appears to contain information from the matches themselves in some weeks (e.g. 12.8 expected vs 13 scored), but is badly misaligned in others. It is shown for reference only. A fair comparison with FPL's expected points starts this season: the daily job saves FPL's numbers before each deadline.
