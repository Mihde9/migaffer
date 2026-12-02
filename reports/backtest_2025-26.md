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

## Where mg1 wins and where it lags

All player-Gameweeks pooled. MAE (lower is better) and rank correlation (higher is better).

| Group | Player-GWs | mg1 MAE | Form MAE | Season avg MAE | mg1 corr | Form corr |
|---|---|---|---|---|---|---|
| Everyone judged | 12068 | 1.99 | 2.21 | 2.08 | 0.311 | 0.265 |
| Only players who played | 10127 | 1.99 | 2.26 | 2.09 | 0.329 | 0.266 |
| GKP (played) | 677 | 2.05 | 2.34 | 2.24 | 0.139 | 0.077 |
| DEF (played) | 3482 | 2.19 | 2.48 | 2.31 | 0.256 | 0.180 |
| MID (played) | 4690 | 1.83 | 2.09 | 1.90 | 0.378 | 0.323 |
| FWD (played) | 1278 | 2.03 | 2.24 | 2.12 | 0.400 | 0.360 |
| mg1's top 10 each week | 340 | 3.14 | 3.55 | 3.09 | 0.219 | 0.033 |

**Captaincy**: average captain points per Gameweek if you always captained each model's top pick (best possible: 34.5): mg1 **13.8**, recent form 9.2, season average 12.9.

Note: last season's injury/suspension flags aren't in the public data, so mg1 ran without them. Live, mg1 uses the flags.

*The dataset's FPL xP was captured after each Gameweek and appears to contain information from the matches themselves in some weeks (e.g. 12.8 expected vs 13 scored), but is badly misaligned in others. It is shown for reference only. A fair comparison with FPL's expected points starts this season: the daily job saves FPL's numbers before each deadline.
