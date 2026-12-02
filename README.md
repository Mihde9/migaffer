# MiGaffer

Private Fantasy Premier League assistant for one manager. **It only advises:** it never asks for or stores
the FPL password and never makes transfers. You make the moves in the FPL app.

Version 1.0.0 (all 7 phases built). Live at **https://dev--migaffer.netlify.app** (the `dev` branch is the
real app; there is no `main`). Everything runs on free tiers: no payment card, no paid APIs.
Times are shown in Lagos time.

## What it does

| Tab | What's there |
|---|---|
| **Team** | Your squad on a pitch (or as a list), expected points over the next 5 GWs, over/under-performing icons, live matchday points, team rating, what-if squad |
| **Players** | Every player with projections and fixtures; **Compare** two players; **Rivals** in your mini-leagues |
| **Transfers** | **Advice**: suggested moves with money (sell/buy/bank), free transfers or −4 hits, reasons, risks, alternatives, captain (with rivals' ownership), lineup; **Your rules** (Keep / Must buy / Avoid, with what they cost); **Check with Claude** (copy, then paste the reply back); **Transfer** picker; **Review** of last week's moves |
| **Planner** | Chip planner (best Gameweek for each chip, use-it-or-lose-it), fixture ticker, deadline checklist, price alerts |
| **Settings** | FPL team ID, mini-leagues, planning options, theme, **Face ID lock**, phone notifications, projection accuracy, version |

- **Projections (model `mg1`)**: 10,000 simulated matches per fixture for the next 8 Gameweeks, using
  MiPred's expected goals for each team, minutes, xG/xA per 90, defensive contributions, saves, cards and
  bonus. Backtest on 2025-26: average error 1.99 points per player vs 2.21 for recent form (`reports/`).
- **Optimiser**: HiGHS (free, runs in GitHub Actions and in your browser) picks transfers across several
  Gameweeks with free transfers, saved transfers (up to 5) and hits.
- **Check with Claude** (no API): copies a pre-deadline check or "explain this move" message to paste into
  the *MiGaffer scout* project in the Claude app. Paste its reply back: its Fit / Doubt / Out verdicts are recorded and the projections
  and suggestions update.
- **Notifications**: deadline reminders (24 h and 2 h), injury news, price changes, fixture changes, chip
  expiry and the Gameweek summary, with quiet hours.

## How it runs

| What | Where | When (Lagos) |
|---|---|---|
| `daily` job: FPL data, your team, projections, plan, chips, rivals, live points | GitHub Actions | 07:47 |
| `evening` job: data after the day's matches, price alerts, live points | GitHub Actions | 22:47 |
| `checkin` job: refreshes injury flags | GitHub Actions | 11:30 |
| Pre-deadline runs: flags, team, projections, plan | GitHub Actions, started by the 15-min check | 15:00 UK the day before deadline day; ~90 and ~30 min before |
| Notification check (`notify-tick`) | Supabase pg_cron → Edge Function `fpl` | every 15 min |
| Team sync from the app | Edge Function → GitHub `team-sync` workflow | when you tap Sync |

New data never triggers a deploy: the app reads Supabase directly. Budget: about 240 GitHub minutes a month
and under 5 MB of the database (shared with MiPred). See `SETUP.md` for the full budget.

## Repo

- `RULES.md`: the FPL rules MiGaffer uses, checked against FPL's own data.
- `SETUP.md`: one-time setup (Supabase, secrets, Netlify, notifications) and the usage budget.
- `pipeline/migaffer/`: Python jobs (FPL client, data sync, scoring, `mg1` model, projections, backtest, price alerts).
- `pipeline/team/`: Node jobs (team sync, plan, rivals/review/rating, live points, notifications).
- `supabase/functions/_shared/`: TypeScript shared by the jobs, the Edge Function and the app (squad rules,
  optimiser, advice, chips, checklist, notifications, verdicts).
- `supabase/functions/fpl/`: the Edge Function.
- `supabase/migrations/`: SQL `0001`–`0007` (schema `fpl` in MiPred's project). Run them in the SQL Editor.
- `web/`: React + Vite + TypeScript + Tailwind installable app (PWA).
- `.github/workflows/`: `daily`, `evening`, `checkin`, `team-sync`, `tests`.

## Tests

```bash
cd pipeline && pip install -r requirements.txt && pytest
```

```bash
cd web && npm install && npm test
```

## Local app

`VITE_DEMO=1` runs the app on sample data with no login (needs `web/public/demo.json`, not committed):

```bash
cd web && npm run dev
```

Deploys are made from the command line to the dev address only (`netlify deploy --dir dist --alias dev`).
Secrets live in GitHub, Supabase and Netlify settings, never in the repo.
