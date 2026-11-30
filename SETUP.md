# MiGaffer setup (one time)

Everything below is free. Nothing here needs a payment card.

## 1. Supabase (MiPred's project)

1. **SQL Editor** → paste and run `supabase/migrations/0001_fpl_schema.sql`. It is safe to run again.
2. Make sure the MiPred project is selected (top bar), then **Integrations → Data API → Settings tab → Exposed schemas**:
   add `fpl`, then save.
3. **Login.** MiGaffer uses MiPred's owner list (`public.app_owner`), so the same single account works
   for both apps.
   - If `odusanyamd@gmail.com` is already your MiPred login, there's nothing to do.
   - If it isn't: **Authentication → Users → Add user**, enter that email, set your own password and
     tick "Auto confirm". Then, in the SQL Editor, run:
     `insert into public.app_owner (user_id) select id from auth.users where email = 'odusanyamd@gmail.com' on conflict do nothing;`
   - Sign-ups should stay **off** (Authentication → Sign In / Providers → Allow new users to sign up).
   - In the app you type the username **Mihde**. The app maps it to that email.
4. **Edge Function.** From the `migaffer` folder:

   ```bash
   npx supabase login
   ```

   ```bash
   npx supabase functions deploy fpl --project-ref YOUR_PROJECT_REF --no-verify-jwt
   ```

   ```bash
   npx supabase secrets set CRON_SECRET=PICK_A_LONG_RANDOM_STRING --project-ref YOUR_PROJECT_REF
   ```

   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically.
   Edge Functions are free up to 500,000 calls a month. MiGaffer uses a few dozen.

## 2. GitHub (repo Mihde9/migaffer → Settings → Secrets and variables → Actions)

| Secret | Value |
|---|---|
| `SUPABASE_URL` | MiPred's project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | MiPred's secret key (`sb_secret_…` or the legacy service_role key) |
| `CRON_SECRET` | the same random string as in step 1.4 |

Then go to **Actions → daily → Run workflow** to load FPL data for the first time.

## 3. Netlify

1. **Add new site → Import from Git → Mihde9/migaffer.**
   - Base directory: `web`
   - Production branch: `main`
   - Leave the build settings as `netlify.toml` sets them.
2. **Site configuration → Build & deploy → Branches and deploy contexts**:
   - Branch deploys: `dev`
   - Deploy previews: on

   Only production deploys (merges to `main`) use credits.
3. **Environment variables**:
   - `VITE_SUPABASE_URL` = MiPred's project URL
   - `VITE_SUPABASE_ANON_KEY` = MiPred's publishable key (`sb_publishable_…`)

## 4. In the app

Settings → FPL Team ID → Save → **Sync from FPL**.

## Local preview without Supabase

```bash
py pipeline/scripts/make_demo.py
```

```bash
cd web && set VITE_DEMO=1&& npm run dev
```

## Free-plan budget (so far)

| Job | Runs | Minutes |
|---|---|---|
| daily 07:47 Lagos (FPL data, team sync, 8-GW projections, plan, chips) | 30 a month × ~2 min | ~60 a month |
| evening 22:47 Lagos (prices, price alerts, matchday update, notifications) | 30 a month × ~1 min | ~30 a month |
| checkin 10:30, 11:30, 17:30 Lagos (team news + deadline reminders) | 90 a month × ~0.5 min (billed as 1) | ~90 a month |
| team-sync (on demand) | a few a week × ~0.5 min | ~5 a month |
| tests | only when run by hand | – |

Phases 3 to 6 add projections, the plan, alerts and the matchday update. The target is to stay under
300 minutes a month in total, and the figures will be updated here as each phase lands.
