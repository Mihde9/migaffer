-- MiGaffer: Supabase scheduler for phone notifications (every 15 minutes). Run after 0004.
-- Before running: replace PASTE_SECRET_KEY_HERE below with MiPred's secret key (sb_secret_...,
-- Project Settings -> API Keys). It is stored encrypted in Supabase Vault, not in this file.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('PASTE_SECRET_KEY_HERE', 'migaffer_fn_key', 'MiGaffer scheduler -> fpl Edge Function')
where not exists (select 1 from vault.secrets where name = 'migaffer_fn_key');

select cron.unschedule('migaffer-notify') where exists (select 1 from cron.job where jobname = 'migaffer-notify');
select cron.schedule('migaffer-notify', '*/15 * * * *', $$
  select net.http_post(
    url     := 'https://fgzccgsbfkwcooluxvup.supabase.co/functions/v1/fpl',
    headers := jsonb_build_object('Content-Type', 'application/json',
               'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'migaffer_fn_key')),
    body    := '{"action":"notify-tick"}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);
